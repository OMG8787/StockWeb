import { createHash } from "node:crypto";
import { taipeiNow } from "@/lib/auth/accounts";
import { getStore, type Row } from "@/lib/auth/store";
import { detectMarket, getQuotesBatch, normalizeSymbol } from "@/lib/data";
import { normalizeHkSymbol } from "@/lib/data/symbols";
import { findInUniverse } from "@/lib/data/universe";
import { NEWS_SENTIMENTS, NEWS_TIMELINE_DAYS, NEWS_TIMELINE_MAX_DAYS, checkNews, isNoQuoteFlag, type NewsCheck, type NewsQuoteSnap, type NewsSentiment } from "./newsCheck";
import { corroborate, type Corroboration, type CorroborationCandidate } from "./newsCorroborate";
import { fetchStockNewsSources } from "@/lib/data/newsSources";
import { cached } from "@/lib/data/cache";

/**
 * AI 代理寫入的新聞（AgentNews 表）。Muse 排程查新聞 → POST /api/agent/news → 這裡去重、比對當下報價
 * （newsCheck.ts）→ 存進帳號資料庫。GET 可依代號、日期、是否有異常查回來。
 */

export { NEWS_MAX_PER_POST } from "./newsCheck";
export const NEWS_KEEP = 5000;
export const NEWS_MAX_SYMBOLS_PER_ITEM = 5;

export class NewsInputError extends Error {}

/** 頻道：news＝新聞（預設）、social＝社群貼文（Meta／PTT／X／LINE 社群等，Muse 比我們先看到）。 */
export const NEWS_CHANNELS = ["news", "social"] as const;
export type NewsChannel = (typeof NEWS_CHANNELS)[number];
export const NEWS_PLATFORMS = ["meta", "facebook", "instagram", "threads", "ptt", "x", "line", "other"] as const;
export type NewsPlatform = (typeof NEWS_PLATFORMS)[number];
export const NEWS_PLATFORM_LABEL: Record<NewsPlatform, string> = {
  meta: "Meta",
  facebook: "Facebook",
  instagram: "Instagram",
  threads: "Threads",
  ptt: "PTT",
  x: "X",
  line: "LINE 社群",
  other: "其他社群",
};

export interface NewsInput {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  summary: string;
  symbols: string[];
  sentiment: NewsSentiment;
  /** 重要性 1～5（5 最重要） */
  importance: number;
  tags: string[];
  /** 頻道（舊資料沒有＝news）。 */
  channel: NewsChannel;
  /** 社群平台（channel＝social 時必填；news 可省略）。 */
  platform?: NewsPlatform;
  /** 社群貼文作者（帳號或暱稱；可省略）。 */
  author?: string;
  /** 互動數（按讚＋留言＋分享的總數；可省略）。 */
  engagement?: number;
  /** 逐檔消息方向（例如 {"INTC":"positive","NVDA":"negative"}）；沒填的代號用整則的 sentiment。 */
  symbolSentiments?: Partial<Record<string, NewsSentiment>>;
}

export interface NewsView extends NewsInput {
  id: string;
  /** 寫入時間（台北） */
  at: string;
  account: string;
  name: string;
  /** 寫入批次（同一次 POST 共用；POST 可帶 runId 自訂，否則系統產生）。舊資料沒有。 */
  batchId?: string;
  /** 排程時點（RESEARCH_SLOTS，例如 "08:30"；POST 頂層 slot 帶入）。 */
  slot?: string;
  check: NewsCheck | null;
  /** 社群貼文是否有官方或媒體佐證（newsCorroborate.ts；新聞與舊資料為 null）。 */
  corroboration: Corroboration | null;
}

const clip = (v: unknown, max: number) => String(v ?? "").replace(/[\r\t]+/g, " ").trim().slice(0, max);

/** 驗證並整理一筆輸入；格式不對丟 NewsInputError（訊息給 AI 看得懂）。 */
export function parseNewsInput(raw: unknown, index: number): NewsInput {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const at = `第 ${index + 1} 筆`;
  const title = clip(o.title, 200);
  if (!title) throw new NewsInputError(`${at}：缺少 title`);
  const url = clip(o.url, 500);
  if (url && !/^https?:\/\//i.test(url)) throw new NewsInputError(`${at}：url 必須是 http(s) 網址`);
  const publishedAt = clip(o.publishedAt, 40);
  if (!publishedAt || !Number.isFinite(Date.parse(publishedAt))) {
    throw new NewsInputError(`${at}：publishedAt 必須是時間（ISO 8601 含時區，例如 2026-12-22T09:30:00+08:00）`);
  }
  const sentiment = String(o.sentiment ?? "neutral") as NewsSentiment;
  if (!(NEWS_SENTIMENTS as readonly string[]).includes(sentiment)) throw new NewsInputError(`${at}：sentiment 必須是 positive、negative 或 neutral`);
  const symList = Array.isArray(o.symbols) ? o.symbols : typeof o.symbols === "string" ? o.symbols.split(/[,\s]+/) : [];
  const symbols = [...new Set(symList.map((s) => normalizeSymbol(String(s ?? "").trim())).filter(Boolean))];
  if (symbols.length > NEWS_MAX_SYMBOLS_PER_ITEM) throw new NewsInputError(`${at}：symbols 最多 ${NEWS_MAX_SYMBOLS_PER_ITEM} 個`);
  const importance = Math.min(5, Math.max(1, Math.round(Number(o.importance ?? 3)) || 3));
  const tags = (Array.isArray(o.tags) ? o.tags : []).map((t) => clip(t, 20)).filter(Boolean).slice(0, 8);
  const channel = String(o.channel ?? "news") as NewsChannel;
  if (!(NEWS_CHANNELS as readonly string[]).includes(channel)) throw new NewsInputError(`${at}：channel 必須是 news 或 social`);
  const platformRaw = o.platform === undefined || o.platform === null || o.platform === "" ? undefined : String(o.platform).toLowerCase();
  if (platformRaw !== undefined && !(NEWS_PLATFORMS as readonly string[]).includes(platformRaw)) {
    throw new NewsInputError(`${at}：platform 必須是 ${NEWS_PLATFORMS.join("、")} 其中之一`);
  }
  if (channel === "social" && !platformRaw) throw new NewsInputError(`${at}：社群貼文（channel=social）要填 platform`);
  const author = clip(o.author, 60) || undefined;
  let symbolSentiments: Partial<Record<string, NewsSentiment>> | undefined;
  if (o.symbolSentiments != null && o.symbolSentiments !== "") {
    if (typeof o.symbolSentiments !== "object" || Array.isArray(o.symbolSentiments)) throw new NewsInputError(`${at}：symbolSentiments 要是物件，例如 {"INTC":"positive","NVDA":"negative"}`);
    symbolSentiments = {};
    for (const [k, v] of Object.entries(o.symbolSentiments as Record<string, unknown>)) {
      const sym = normalizeSymbol(String(k).trim());
      if (!symbols.includes(sym)) throw new NewsInputError(`${at}：symbolSentiments 的 ${k} 不在 symbols 裡`);
      if (!(NEWS_SENTIMENTS as readonly string[]).includes(String(v))) throw new NewsInputError(`${at}：symbolSentiments.${k} 必須是 positive、negative 或 neutral`);
      symbolSentiments[sym] = v as NewsSentiment;
    }
    if (!Object.keys(symbolSentiments).length) symbolSentiments = undefined;
  }
  const eng = Number(o.engagement);
  const engagement = o.engagement !== undefined && Number.isFinite(eng) && eng >= 0 ? Math.round(eng) : undefined;
  return {
    title,
    url,
    source: clip(o.source, 60),
    publishedAt,
    summary: clip(o.summary, 1000),
    symbols,
    sentiment,
    importance,
    tags,
    channel,
    ...(platformRaw ? { platform: platformRaw as NewsPlatform } : {}),
    ...(author ? { author } : {}),
    ...(engagement !== undefined ? { engagement } : {}),
    ...(symbolSentiments ? { symbolSentiments } : {}),
  };
}

/**
 * 去重用的編號：有網址用網址；沒有網址的新聞用「來源＋標題」（跟原本相同，舊資料編號不變）；
 * 沒有網址的社群貼文用「平台＋作者＋標題」（同一則不會被重複寫入）。
 */
export function newsId(n: Pick<NewsInput, "url" | "title" | "source"> & Partial<Pick<NewsInput, "channel" | "platform" | "author">>): string {
  const basis = n.url
    ? n.url.replace(/[#?].*$/, "").toLowerCase()
    : n.channel === "social"
      ? `social|${n.platform ?? ""}|${(n.author ?? "").toLowerCase()}|${n.title.replace(/\s+/g, "")}`
      : `${n.source}|${n.title}`;
  return "N" + createHash("sha256").update(basis).digest("hex").slice(0, 16);
}

async function quoteSnaps(symbols: string[]): Promise<Map<string, NewsQuoteSnap | null>> {
  const uniq = [...new Set(symbols)];
  const out = new Map<string, NewsQuoteSnap | null>();
  if (!uniq.length) return out;
  const res = await getQuotesBatch(uniq.map((symbol) => ({ symbol, market: detectMarket(symbol) }))).catch(() => uniq.map(() => null));
  uniq.forEach((sym, i) => {
    const q = res[i];
    out.set(sym, q && Number.isFinite(q.price) && q.price > 0 ? { symbol: sym, name: q.name, price: q.price, changePercent: q.changePercent, ...(q.tradeTime ? { tradeTime: q.tradeTime } : {}), ...(q.tradeDate ? { tradeDate: q.tradeDate } : {}) } : null);
  });
  return out;
}

function parseJson<T>(v: string | undefined): T | null {
  try {
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

const hkKeys = <T>(o: Record<string, T> | null): Record<string, T> | undefined =>
  o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [normalizeHkSymbol(k), v])) : undefined;

/** 台股清單查得到嗎（checkNews 分辨「格式不支援」用；清單沒載入時 quoteSnaps 查台股前已 warm，查美股時不判斷）。 */
const knownTw = (s: string): boolean | undefined => (findInUniverse("2330", "TW") ? !!findInUniverse(s, "TW") : undefined);

/** 一列 → 畫面格式；舊資料沒有 Channel／Platform 等欄位時給預設值（相容）。 */
export function toView(r: Row): NewsView {
  const check = parseJson<NewsCheck>(r.Check);
  const channel: NewsChannel = r.Channel === "social" ? "social" : "news";
  const platform = (NEWS_PLATFORMS as readonly string[]).includes(r.Platform ?? "") ? (r.Platform as NewsPlatform) : undefined;
  const eng = Number(r.Engagement);
  return {
    id: r.ID,
    at: r.At ?? "",
    title: r.Title ?? "",
    url: r.Url ?? "",
    source: r.Source ?? "",
    publishedAt: r.PublishedAt ?? "",
    summary: r.Summary ?? "",
    // 舊資料可能存著 5 位寫法的港股代號，讀出來時一併正規化（查詢、篩選才對得起來）
    symbols: (r.Symbols ?? "").split(",").filter(Boolean).map(normalizeHkSymbol),
    sentiment: ((NEWS_SENTIMENTS as readonly string[]).includes(r.Sentiment ?? "") ? r.Sentiment : "neutral") as NewsSentiment,
    importance: Number(r.Importance) || 3,
    tags: (r.Tags ?? "").split(",").filter(Boolean),
    channel,
    ...(platform ? { platform } : {}),
    ...(r.Author ? { author: r.Author } : {}),
    ...(r.Engagement !== undefined && r.Engagement !== "" && Number.isFinite(eng) ? { engagement: eng } : {}),
    account: r.Account ?? "",
    name: r.Name ?? "",
    ...(r.SymbolSentiments ? { symbolSentiments: hkKeys(parseJson<Partial<Record<string, NewsSentiment>>>(r.SymbolSentiments)) } : {}),
    ...(r.Batch ? { batchId: r.Batch } : {}),
    ...(r.Slot ? { slot: r.Slot } : {}),
    check,
    corroboration: parseJson<Corroboration>(r.Corroboration),
  };
}

/** 一則貼文的佐證候選：同代號的官方重大訊息＋媒體新聞（多來源）＋已寫入的新聞頻道項目。 */
async function corroborationCandidates(symbols: string[], rows: Row[]): Promise<Map<string, CorroborationCandidate[]>> {
  const out = new Map<string, CorroborationCandidate[]>();
  for (const sym of symbols.slice(0, NEWS_MAX_SYMBOLS_PER_ITEM)) {
    const market = detectMarket(sym);
    const fetched = await fetchStockNewsSources(sym, market, sym, 20).catch(() => ({ items: [] }));
    const fromStore: CorroborationCandidate[] = rows
      .filter((r) => r.Channel !== "social" && (r.Symbols ?? "").split(",").includes(sym))
      .map((r) => ({ title: r.Title ?? "", summary: r.Summary ?? "", source: r.Source ?? "", pubDate: r.PublishedAt ?? "", authority: "media" as const, link: r.Url || undefined }));
    out.set(sym, [
      ...fetched.items.map((i) => ({ title: i.title, source: i.source, pubDate: i.pubDate, authority: i.authority, link: i.link })),
      ...fromStore,
    ]);
  }
  return out;
}

/**
 * 寫入批次與排程時點（2026-12-23 Muse 回報 FB10b6a5…：每日八個時段寫入後只能用寫入時間推測分組，
 * 補寫或重跑會混在一起）。runId 由寫入方自訂（同一次執行重送可沿用），沒給就系統產生。
 */
export interface NewsBatchMeta {
  batchId: string;
  slot?: string;
}

export const NEWS_RUN_ID_MAX = 40;

/** 驗證 POST 頂層的 runId／slot；格式不對丟 NewsInputError。 */
export function parseNewsBatch(raw: { runId?: unknown; slot?: unknown }, slots: readonly string[], now = new Date()): NewsBatchMeta {
  const runId = raw.runId == null || raw.runId === "" ? "" : String(raw.runId).trim();
  if (runId && !/^[A-Za-z0-9_.:\-]{1,40}$/.test(runId)) throw new NewsInputError(`runId 只能用英數與 _ . : -，最長 ${NEWS_RUN_ID_MAX} 字`);
  const slot = raw.slot == null || raw.slot === "" ? undefined : String(raw.slot).trim();
  if (slot && !slots.includes(slot)) throw new NewsInputError(`slot 必須是 ${slots.join("、")} 其中之一`);
  return { batchId: runId || `NB${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...(slot ? { slot } : {}) };
}

export interface NewsWriteResult {
  batchId: string;
  slot?: string;
  added: NewsView[];
  duplicates: Array<{ index: number; id: string; title: string }>;
}

/** 寫入一批新聞：已存在（同網址）的略過；每筆附上寫入當下的資料比對結果。 */
export async function addNews(
  inputs: NewsInput[],
  who: { uid: string; account: string; name: string },
  batch: NewsBatchMeta = { batchId: `NB${Date.now().toString(36)}` },
): Promise<NewsWriteResult> {
  const meta = { batchId: batch.batchId, ...(batch.slot ? { slot: batch.slot } : {}) };
  const [rows] = (await getStore().batch([{ op: "read", table: "AgentNews" }])) as Row[][];
  const existing = new Set(rows.map((r) => r.ID));
  const duplicates: NewsWriteResult["duplicates"] = [];
  const fresh: Array<{ id: string; n: NewsInput }> = [];
  inputs.forEach((n, index) => {
    const id = newsId(n);
    if (existing.has(id) || fresh.some((f) => f.id === id)) duplicates.push({ index, id, title: n.title });
    else fresh.push({ id, n });
  });
  if (!fresh.length) return { ...meta, added: [], duplicates };
  const quotes = await quoteSnaps(fresh.flatMap((f) => f.n.symbols));
  const socialSymbols = [...new Set(fresh.filter((f) => f.n.channel === "social").flatMap((f) => f.n.symbols))];
  const candidates = socialSymbols.length ? await corroborationCandidates(socialSymbols, rows) : new Map<string, CorroborationCandidate[]>();
  const now = new Date();
  const at = taipeiNow(now);
  const newRows: Row[] = fresh.map(({ id, n }) => ({
    ID: id,
    At: at,
    AtUtc: now.toISOString(),
    PublishedAt: n.publishedAt,
    Source: n.source,
    Title: n.title,
    Url: n.url,
    Summary: n.summary,
    Symbols: n.symbols.join(","),
    Sentiment: n.sentiment,
    Importance: String(n.importance),
    Tags: n.tags.join(","),
    Account: who.account,
    Name: who.name,
    UserId: who.uid,
    Check: JSON.stringify(checkNews(n, quotes, now, knownTw)),
    Channel: n.channel,
    Platform: n.platform ?? "",
    Author: n.author ?? "",
    Engagement: n.engagement === undefined ? "" : String(n.engagement),
    SymbolSentiments: n.symbolSentiments ? JSON.stringify(n.symbolSentiments) : "",
    Batch: batch.batchId,
    Slot: batch.slot ?? "",
    Corroboration:
      n.channel === "social"
        ? JSON.stringify(
            corroborate(n, n.symbols.flatMap((sym) => candidates.get(sym) ?? []), {
              exclude: [...n.symbols, ...n.symbols.map((sym) => quotes.get(sym)?.name ?? "")],
              now,
            })
          )
        : "",
  }));
  await getStore().batch([{ op: "upsert", table: "AgentNews", rows: newRows }, { op: "trim", table: "AgentNews", keep: NEWS_KEEP }]);
  return { ...meta, added: newRows.map(toView), duplicates };
}

export interface NewsQuery {
  symbol?: string;
  /** 寫入日期（台北）從哪天開始，YYYY-MM-DD */
  since?: string;
  /** 只要有異常（flags 不是空的）的 */
  flagged?: boolean;
  sentiment?: NewsSentiment;
  /** 只要某個頻道（news／social）。 */
  channel?: NewsChannel;
  /** 只要某個寫入批次。 */
  batch?: string;
  /** 只要某個排程時點（例如 "08:30"）。 */
  slot?: string;
  limit: number;
}

export interface NewsSummary {
  count: number;
  bySentiment: Record<NewsSentiment, number>;
  diverged: number;
  flagged: number;
  social: number;
  unverified: number;
}

/** 新到舊。 */
export async function listNews(q: NewsQuery): Promise<{ items: NewsView[]; summary: NewsSummary }> {
  const [rows] = (await getStore().batch([{ op: "read", table: "AgentNews" }])) as Row[][];
  const sym = q.symbol ? normalizeSymbol(q.symbol) : "";
  const all = rows
    .map(toView)
    .filter((n) => (!sym || n.symbols.includes(sym)) && (!q.since || n.at.slice(0, 10) >= q.since) && (!q.sentiment || n.sentiment === q.sentiment) && (!q.channel || n.channel === q.channel) && (!q.batch || n.batchId === q.batch) && (!q.slot || n.slot === q.slot))
    .filter((n) => !q.flagged || (n.check?.flags.length ?? 0) > 0)
    .reverse();
  const summary: NewsSummary = {
    count: all.length,
    bySentiment: { positive: 0, negative: 0, neutral: 0 },
    diverged: all.filter((n) => n.check?.verdict === "背離").length,
    flagged: all.filter((n) => (n.check?.flags.length ?? 0) > 0).length,
    social: all.filter((n) => n.channel === "social").length,
    unverified: all.filter((n) => n.corroboration?.status === "未經證實").length,
  };
  for (const n of all) summary.bySentiment[n.sentiment]++;
  return { items: all.slice(0, q.limit), summary };
}

/**
 * 網站與 AI 參考用的 Muse 寫入項目（唯一入口）：排除沒有報價（格式不支援／抓不到）與舊聞（超過 72 小時）的項目，新到舊。
 * 新聞牆、AI 參考資料都呼叫這一個，判斷不會各自漂移。
 */
/**
 * 僅供跨模型評測（scripts/eval）：設定後 listUsableAgentNews 直接回這份（依代號篩），並視同 museNewsInAi 已打開。
 * 正式流程從不呼叫。
 */
let evalAgentNews: NewsView[] | undefined;
export function setEvalAgentNews(items: NewsView[] | undefined): void {
  evalAgentNews = items;
}
export function evalAgentNewsActive(): boolean {
  return evalAgentNews !== undefined;
}

export function listUsableAgentNews(q: { symbol?: string; limit?: number } = {}): Promise<NewsView[]> {
  if (evalAgentNews) {
    const sym = q.symbol ? normalizeSymbol(q.symbol) : "";
    return Promise.resolve(evalAgentNews.filter((n) => !sym || n.symbols.includes(sym)).slice(0, q.limit ?? 50));
  }
  // 讀整張 AgentNews 表：每個代號／全部各快取 60 秒（AI 參考資料與新聞牆共用，不必每個請求都讀資料庫）。
  return cached(`agent-news-usable:v1:${q.symbol ? normalizeSymbol(q.symbol) : "all"}:${q.limit ?? 50}`, 60_000, () => loadUsableAgentNews(q));
}

async function loadUsableAgentNews(q: { symbol?: string; limit?: number }): Promise<NewsView[]> {
  const { items } = await listNews({ symbol: q.symbol, limit: 500 });
  return items
    .filter((n) => !(n.check?.flags ?? []).some((f) => isNoQuoteFlag(f) || f.startsWith("舊聞")))
    .filter((n) => {
      const t = Date.parse(n.publishedAt);
      return Number.isFinite(t) && Date.now() - t <= 72 * 3_600_000;
    })
    .slice(0, q.limit ?? 50);
}

/** 公告時間軸的一筆（GET /api/agent/news?symbol=…&timeline=天數）。 */
export interface NewsTimelineEntry {
  /** 發布時間（ISO 或來源原文） */
  date: string;
  title: string;
  /** agent＝Muse 寫入的新聞；official＝官方重大訊息（台股公開資訊觀測站）；media＝媒體新聞 */
  kind: "agent" | "official" | "media";
  source?: string;
  url?: string;
  /** agent 寫入的才有：消息方向與程式比對結果 */
  sentiment?: NewsSentiment;
  verdict?: string;
}

/** 時間軸天數：沒給或不合法用預設，超過上限截到上限。 */
export function parseTimelineDays(raw: string | null): number | null {
  if (raw == null) return null;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n > 0 ? Math.min(n, NEWS_TIMELINE_MAX_DAYS) : NEWS_TIMELINE_DAYS;
}

/**
 * 外部媒體新聞跟這檔有沒有關係：台股來源本來就依代號抓（全部算）；其他市場用公司名搜尋會混進 ETF 持股頁、
 * 同名不同公司（0631.HK 三一重裝 vs 6031.HK 三一重工），只留標題提到代號或公司名前三個字的。
 */
export function timelineRelevance(symbol: string, name: string | undefined, market: string): (title: string) => boolean {
  if (market === "TW") return () => true;
  const code = symbol.replace(/\.[A-Z]+$/i, "");
  const keys = [symbol, code.length >= 4 ? code : "", code.replace(/^0+/, "") + (symbol.includes(".") ? symbol.slice(symbol.indexOf(".")) : ""),
    (name ?? "").split(/\s+/).slice(0, symbol.includes(".") ? 3 : 1).join(" ")]
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length >= 3);
  return (title) => keys.some((k) => title.toLowerCase().includes(k));
}

/** 把已寫入的新聞與外部來源合成一條時間軸（純函式，新到舊、同標題去重）；relevant 只套用在外部來源。 */
export function mergeTimeline(
  agent: NewsView[],
  external: Array<{ title: string; pubDate: string; source?: string; link?: string; authority?: string }>,
  sinceMs: number,
  relevant: (title: string) => boolean = () => true,
): NewsTimelineEntry[] {
  const out: NewsTimelineEntry[] = [];
  const seen = new Set<string>();
  const key = (t: string) => t.replace(/\s+/g, "").toLowerCase();
  const push = (e: NewsTimelineEntry) => {
    const t = Date.parse(e.date);
    if (!Number.isFinite(t) || t < sinceMs || seen.has(key(e.title))) return;
    seen.add(key(e.title));
    out.push(e);
  };
  for (const n of agent) push({ date: n.publishedAt, title: n.title, kind: "agent", source: n.source, ...(n.url ? { url: n.url } : {}), sentiment: n.sentiment, ...(n.check ? { verdict: n.check.verdict } : {}) });
  for (const x of external) if (x.authority === "official" || relevant(x.title)) push({ date: x.pubDate, title: x.title, kind: x.authority === "official" ? "official" : "media", ...(x.source ? { source: x.source } : {}), ...(x.link ? { url: x.link } : {}) });
  return out.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/**
 * 某檔近 N 日公告時間軸（2026-12-29 FB901fe1ed：獲利警告卻大漲時，用來看利空是不是先前已公告、提前反映）。
 * 合併：Muse 寫入的新聞＋台股官方重大訊息與媒體新聞（港美股只有媒體新聞，沒有免費官方公告來源）。快取 10 分鐘。
 */
export function newsTimeline(symbolInput: string, days = NEWS_TIMELINE_DAYS): Promise<{ symbol: string; days: number; since: string; items: NewsTimelineEntry[]; note: string }> {
  const symbol = normalizeSymbol(symbolInput);
  return cached(`agent-news-timeline:v2:${symbol}:${days}`, 10 * 60_000, async () => {
    const sinceMs = Date.now() - days * 86_400_000;
    const market = detectMarket(symbol);
    const [{ items: agent }, quote] = await Promise.all([listNews({ symbol, limit: 500 }), quoteSnaps([symbol]).then((m) => m.get(symbol) ?? null)]);
    const query = quote?.name || agent.find((n) => n.symbols.includes(symbol))?.title.slice(0, 20) || symbol;
    const ext = await fetchStockNewsSources(symbol, market === "TW" ? "TW" : "US", market === "TW" ? symbol : query, 40).catch(() => ({ items: [] as Array<{ title: string; pubDate: string; source?: string; link?: string; authority?: string }> }));
    return {
      symbol,
      days,
      since: new Date(sinceMs).toISOString().slice(0, 10),
      items: mergeTimeline(agent, ext.items, sinceMs, timelineRelevance(symbol, quote?.name, market)),
      note: market === "TW" ? "含公開資訊觀測站重大訊息（official）、媒體新聞（media）與寫入的新聞（agent）" : "港股、美股等沒有免費的官方公告來源，只有媒體新聞（media）與寫入的新聞（agent）；官方公告請另查交易所網站",
    };
  });
}
