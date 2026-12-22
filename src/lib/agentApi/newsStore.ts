import { createHash } from "node:crypto";
import { taipeiNow } from "@/lib/auth/accounts";
import { getStore, type Row } from "@/lib/auth/store";
import { detectMarket, getQuotesBatch, normalizeSymbol } from "@/lib/data";
import { NEWS_SENTIMENTS, checkNews, type NewsCheck, type NewsQuoteSnap, type NewsSentiment } from "./newsCheck";

/**
 * AI 代理寫入的新聞（AgentNews 表）。Muse 排程查新聞 → POST /api/agent/news → 這裡去重、比對當下報價
 * （newsCheck.ts）→ 存進帳號資料庫。GET 可依代號、日期、是否有異常查回來。
 */

export { NEWS_MAX_PER_POST } from "./newsCheck";
export const NEWS_KEEP = 5000;
export const NEWS_MAX_SYMBOLS_PER_ITEM = 5;

export class NewsInputError extends Error {}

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
}

export interface NewsView extends NewsInput {
  id: string;
  /** 寫入時間（台北） */
  at: string;
  account: string;
  name: string;
  check: NewsCheck | null;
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
  return { title, url, source: clip(o.source, 60), publishedAt, summary: clip(o.summary, 1000), symbols, sentiment, importance, tags };
}

/** 去重用的編號：有網址用網址，沒有用「來源＋標題」。 */
export function newsId(n: Pick<NewsInput, "url" | "title" | "source">): string {
  const basis = n.url ? n.url.replace(/[#?].*$/, "").toLowerCase() : `${n.source}|${n.title}`;
  return "N" + createHash("sha256").update(basis).digest("hex").slice(0, 16);
}

async function quoteSnaps(symbols: string[]): Promise<Map<string, NewsQuoteSnap | null>> {
  const uniq = [...new Set(symbols)];
  const out = new Map<string, NewsQuoteSnap | null>();
  if (!uniq.length) return out;
  const res = await getQuotesBatch(uniq.map((symbol) => ({ symbol, market: detectMarket(symbol) }))).catch(() => uniq.map(() => null));
  uniq.forEach((sym, i) => {
    const q = res[i];
    out.set(sym, q && Number.isFinite(q.price) && q.price > 0 ? { symbol: sym, name: q.name, price: q.price, changePercent: q.changePercent } : null);
  });
  return out;
}

function toView(r: Row): NewsView {
  let check: NewsCheck | null = null;
  try {
    check = r.Check ? (JSON.parse(r.Check) as NewsCheck) : null;
  } catch {
    check = null;
  }
  return {
    id: r.ID,
    at: r.At ?? "",
    title: r.Title ?? "",
    url: r.Url ?? "",
    source: r.Source ?? "",
    publishedAt: r.PublishedAt ?? "",
    summary: r.Summary ?? "",
    symbols: (r.Symbols ?? "").split(",").filter(Boolean),
    sentiment: ((NEWS_SENTIMENTS as readonly string[]).includes(r.Sentiment ?? "") ? r.Sentiment : "neutral") as NewsSentiment,
    importance: Number(r.Importance) || 3,
    tags: (r.Tags ?? "").split(",").filter(Boolean),
    account: r.Account ?? "",
    name: r.Name ?? "",
    check,
  };
}

export interface NewsWriteResult {
  added: NewsView[];
  duplicates: Array<{ index: number; id: string; title: string }>;
}

/** 寫入一批新聞：已存在（同網址）的略過；每筆附上寫入當下的資料比對結果。 */
export async function addNews(inputs: NewsInput[], who: { uid: string; account: string; name: string }): Promise<NewsWriteResult> {
  const [rows] = (await getStore().batch([{ op: "read", table: "AgentNews" }])) as Row[][];
  const existing = new Set(rows.map((r) => r.ID));
  const duplicates: NewsWriteResult["duplicates"] = [];
  const fresh: Array<{ id: string; n: NewsInput }> = [];
  inputs.forEach((n, index) => {
    const id = newsId(n);
    if (existing.has(id) || fresh.some((f) => f.id === id)) duplicates.push({ index, id, title: n.title });
    else fresh.push({ id, n });
  });
  if (!fresh.length) return { added: [], duplicates };
  const quotes = await quoteSnaps(fresh.flatMap((f) => f.n.symbols));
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
    Check: JSON.stringify(checkNews(n, quotes, now)),
  }));
  await getStore().batch([{ op: "upsert", table: "AgentNews", rows: newRows }, { op: "trim", table: "AgentNews", keep: NEWS_KEEP }]);
  return { added: newRows.map(toView), duplicates };
}

export interface NewsQuery {
  symbol?: string;
  /** 寫入日期（台北）從哪天開始，YYYY-MM-DD */
  since?: string;
  /** 只要有異常（flags 不是空的）的 */
  flagged?: boolean;
  sentiment?: NewsSentiment;
  limit: number;
}

export interface NewsSummary {
  count: number;
  bySentiment: Record<NewsSentiment, number>;
  diverged: number;
  flagged: number;
}

/** 新到舊。 */
export async function listNews(q: NewsQuery): Promise<{ items: NewsView[]; summary: NewsSummary }> {
  const [rows] = (await getStore().batch([{ op: "read", table: "AgentNews" }])) as Row[][];
  const sym = q.symbol ? normalizeSymbol(q.symbol) : "";
  const all = rows
    .map(toView)
    .filter((n) => (!sym || n.symbols.includes(sym)) && (!q.since || n.at.slice(0, 10) >= q.since) && (!q.sentiment || n.sentiment === q.sentiment))
    .filter((n) => !q.flagged || (n.check?.flags.length ?? 0) > 0)
    .reverse();
  const summary: NewsSummary = {
    count: all.length,
    bySentiment: { positive: 0, negative: 0, neutral: 0 },
    diverged: all.filter((n) => n.check?.verdict === "背離").length,
    flagged: all.filter((n) => (n.check?.flags.length ?? 0) > 0).length,
  };
  for (const n of all) summary.bySentiment[n.sentiment]++;
  return { items: all.slice(0, q.limit), summary };
}
