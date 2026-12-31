import type { ActionAiPeek, ActionListPeek } from "@/lib/ai/actionBrief";
import { NOT_CHASE_TITLE, notChaseSentence, wouldPickOf } from "@/lib/ai/actionPicks";
import type { MuseNote } from "./note";
import { ratingConfidence } from "@/lib/ai/siteRating";
import { twHolidayNameOn } from "@/lib/marketStatus";
import { getTwTradingPhase, taipeiDayKey } from "@/lib/pollingSchedule";
import type { SimProfileId } from "@/lib/simPortfolio/profiles";
import type { SimPortfolioView } from "@/lib/simPortfolio/view";
import { valueSim } from "@/lib/strategy/simValue";
import type { SimPosition } from "@/lib/strategy/engine";
import type { StockRiskFlag } from "@/lib/data/events/types";
import type { NewsView } from "@/lib/agentApi/newsStore";
import { NEWS_SENTIMENT_LABEL } from "@/lib/agentApi/newsCheck";
import type { PredictionRow } from "@/lib/predictions/ledger";
import { summarize, stockVsRating } from "@/lib/predictions/ledger";
import { PREDICTION_KIND_LABEL, predictionActualText, predictionClaimText } from "@/lib/predictions/labels";

/**
 * 每日布告欄清單（純函式）：把三種來源（AI 模擬組合三派、今日建議、小奧模擬倉）組成結構化資料，再轉成可直接貼 LINE 的純文字。
 * 這裡只整理呼叫端讀到的資料，價格、損益、評等、名單一律沿用既有來源，不另算一套。
 * 2026-12-29 起另有兩段（使用者：「整理每日清單、整理需要注意、整理大事件」）：
 * - 需要注意（alerts）：清單上出現的股票（AI 三派持股／委託／今日買賣、今日建議、小奧模擬倉）裡，處置股、注意股（證交所／櫃買公告，
 *   events/getStockRiskFlags），以及今天寫入的新聞裡標利空、或程式比對為「消息與股價背離」的。
 * - 大事件（events）：今天寫入（POST /api/agent/news）的新聞，重要性 ≥ BOARD_EVENT_MIN_IMPORTANCE，重要性高、時間新的在前。
 */

/** 清單上的路線名稱（使用者指定：Muse 提案路線一律寫「AI提議」）。 */
export const BOARD_PROFILE_LABEL: Record<SimProfileId, string> = { aggressive: "積極派", conservative: "保守派", muse: "AI提議" };

export interface BoardTrade {
  side: "buy" | "sell";
  symbol: string;
  name: string;
  shares: number;
  price: number;
}

export interface BoardHolding {
  symbol: string;
  name: string;
  shares: number;
  avgCost: number;
  price: number;
  pnlPct: number | null;
  /** true＝抓不到現價，以成本估 */
  atCost?: boolean;
  /** 佔九倉合計總淨值的比例（%，市值＝股數×現價，抓不到用成本） */
  weightPct?: number;
  /** 現價的報價時間（台北 HH:MM:SS）；以成本估時沒有 */
  priceAt?: string;
  /** true＝現價是延遲報價（證交所與即時備援都抓不到，Yahoo 延遲約 20 分鐘） */
  priceDelayed?: boolean;
}

export interface BoardAiSection {
  profile: SimProfileId;
  label: string;
  /** 沒起跑、停用、讀取失敗時的一句說明（有這欄就沒有下面的清單） */
  note?: string;
  dayReturnPct: number | null;
  trades: BoardTrade[];
  /** 盤後定價委託中（還沒成交） */
  pending: BoardTrade[];
  holdings: BoardHolding[];
}

export interface BoardPick {
  symbol: string;
  name: string;
  rating: string;
  confidence: string | null;
  zone: { low: number; high: number } | null;
  addAt: number | null;
  price: number | null;
  exit: number | null;
}

export interface BoardPickSection {
  title: string;
  listAt: string | null;
  pause: string | null;
  note?: string;
  picks: BoardPick[];
  /** 程式算的大盤摘要（各指數漲跌）；舊快照沒有 */
  market?: string | null;
  /** 大盤暫停時原本會列出的名單（同今日建議存檔的反事實 wouldPick） */
  wouldPick?: Array<{ symbol: string; name: string }>;
  /** 「先不要買／不建議追」那一句（同今日建議卡；結論與理由程式選定，AI 句子只在同一檔時接上） */
  notChase?: string;
  notChaseSymbol?: string | null;
  /** AI 寫的「留意」一句（AI 解說還沒產生是 null） */
  watch?: string | null;
  /** AI 解說撰寫時間（ISO）與模型；沒有 AI 解說是 null */
  aiAt?: string | null;
  model?: string | null;
  fellBackToLite?: boolean;
}

export interface BoardSimSection {
  note?: string;
  trades: BoardTrade[];
  holdings: BoardHolding[];
  /** 持倉比例（BP81a6）：九倉合計總淨值＝現金＋Σ股數×現價（現價抓不到用成本）、現金與股票佔比（%）；沒有現金資料時不帶 */
  totalEquity?: number;
  cash?: number;
  cashPct?: number;
  stockPct?: number;
}

/** 雙榜前 10（BP81a6「■ AI推薦」）：小奧分數＋系統評等並列、分歧重點 */
export interface BoardDualSection {
  date: string;
  complete: boolean;
  top: Array<{ symbol: string; name: string; museScore: number | null; museBuy: boolean; system: string | null; systemStatus: string | null }>;
  museOnly: string[];
  systemOnly: string[];
  pendingConfirm: string[];
  /** 股票池組成（來源→檔數）與還沒納入的來源；舊快照沒有 */
  pool?: { total: number; bySource: Record<string, number>; missing: string[] };
}

/** 預測重點（BP81a6「■ 預測重點」）：預測帳本（系統與小奧各自寫、不可改）最新一批、近期計分結果、雙方方向正確率 */
export interface BoardPredictionItem {
  source: string;
  kind: string;
  target: string;
  claim: string;
  date: string;
  /** 計分結果（沒計分是 null） */
  correct: boolean | null;
  actual: string | null;
  endDate: string | null;
}
export interface BoardPredictionSection {
  /** 讀取失敗時的說明（有這欄就沒有下面的內容） */
  note?: string;
  /** 最新一批預測的帳本日期（近 BOARD_PREDICTION_RECENT_DAYS 天都沒有是 null） */
  latestDate: string | null;
  latest: BoardPredictionItem[];
  /** 最新一批的總筆數（latest 最多列 BOARD_PREDICTION_MAX 筆） */
  latestTotal?: number;
  /** 近 BOARD_PREDICTION_SCORED_DAYS 天到期計分的 */
  scored: BoardPredictionItem[];
  /** 近 BOARD_PREDICTION_SUMMARY_DAYS 天的方向正確率（依來源） */
  accuracy: Array<{ source: string; scored: number; directionAccuracy: number | null; smallSample: boolean }>;
  /** 個股預測：小奧 vs 寫入當下的本站評等方向 */
  stockVsRating: { scored: number; museCorrect: number; systemCorrect: number; smallSample: boolean } | null;
}
export const BOARD_PREDICTION_RECENT_DAYS = 3;
export const BOARD_PREDICTION_SCORED_DAYS = 7;
export const BOARD_PREDICTION_SUMMARY_DAYS = 30;
export const BOARD_PREDICTION_MAX = 8;
const PRED_SOURCE_LABEL: Record<string, string> = { system: "系統", muse: "小奧" };

/** 需要注意的一檔（同一檔多個原因各一筆）。where＝在哪些清單上出現。 */
export interface BoardAlert {
  symbol: string;
  name: string;
  kind: "處置" | "注意" | "利空新聞" | "消息背離";
  text: string;
  where: string[];
}

export interface BoardEvent {
  title: string;
  source: string;
  /** 寫入時間（台北） */
  at: string;
  importance: number;
  sentiment: string;
  symbols: string[];
  /** 程式比對股價的結果（一致／背離／無法比對／中性）；還沒比對是 null */
  verdict: string | null;
  url: string;
}

/** 大事件只列重要性 ≥ 這個值的新聞（新聞寫入規格的重要性 1～5，5 最重要） */
export const BOARD_EVENT_MIN_IMPORTANCE = 4;
/** 大事件最多列幾則（LINE 一則訊息不要太長） */
export const BOARD_EVENT_MAX = 10;

export interface DailyBoard {
  date: string;
  time: string;
  /** 盤中模擬倉段現抓、其他段沿用排程快照時，快照的時間（台北 HH:MM）；整份都是同一時間算的就沒有 */
  snapshotTime?: string;
  phase: "pre-open" | "intraday" | "closed" | "holiday";
  phaseLabel: string;
  ai: BoardAiSection[];
  recommend: BoardPickSection;
  sim: BoardSimSection;
  /** 雙榜前 10；還沒有雙榜紀錄是 null */
  dual?: BoardDualSection | null;
  /** 需要注意（處置／注意股、利空或背離新聞） */
  alerts: BoardAlert[];
  /** 處置／注意股資料抓不到或不完整時的說明 */
  alertsNote?: string;
  /** 今日大事件（重要新聞） */
  events: BoardEvent[];
  /** 小奧自己寫入的最新名單段落（POST /api/agent/daily-board/note）；沒寫過＝null */
  museNote: MuseNote | null;
  /** 預測重點；舊快照沒有這欄 */
  predictions?: BoardPredictionSection;
}

export type AiInput = { profile: SimProfileId; view: SimPortfolioView | null };

/** 小奧模擬倉的原料：所有倉的持股、有效交易（作廢的不在裡面）與現價表 */
export interface SimInput {
  positions: SimPosition[];
  trades: Array<BoardTrade & { day: string; void?: string }>;
  prices: Map<string, number>;
  /** 現價的報價時間（key 同 prices，值＝tradeTime ISO） */
  priceAt?: Map<string, string>;
  /** 現價是延遲報價的 key */
  delayed?: Set<string>;
  /** 所有倉的現金合計（算持倉比例用） */
  cash?: number;
}

export interface BoardInput {
  now: Date;
  ai: AiInput[];
  /** null＝今天的名單還沒算出來；aiText＝同一時段的 AI 解說層（沒有＝null／省略） */
  action: (ActionListPeek & { title: string; aiText?: ActionAiPeek | null }) | null;
  /** 名單股票的現價（代號→價） */
  pickPrices: Map<string, number>;
  /** null＝讀取失敗 */
  sim: SimInput | null;
  dual?: BoardDualSection | null;
  /** 小奧寫入的段落（沒有或讀取失敗＝null／省略） */
  museNote?: MuseNote | null;
  /** 清單股票的處置／注意旗標（只有被列的才在 Map 裡）；null＝抓不到；省略＝沒查 */
  riskFlags?: Map<string, StockRiskFlag> | null;
  /** 處置／注意股資料不完整（上市或上櫃有一邊抓不到） */
  riskPartial?: boolean;
  /** 今天寫入的新聞（listNews，新到舊）；null＝讀取失敗 */
  news?: NewsView[] | null;
  /** 近 BOARD_PREDICTION_SUMMARY_DAYS 天的預測帳本（listPredictions）；null＝讀取失敗；省略＝沒讀 */
  predictions?: PredictionRow[] | null;
}

const PHASE_LABEL: Record<DailyBoard["phase"], string> = {
  "pre-open": "開盤前（價格是前一交易日收盤）",
  intraday: "盤中即時、數字會變",
  closed: "收盤",
  holiday: "休市（最近一個交易日收盤）",
};

export function boardPhase(now: Date): DailyBoard["phase"] {
  const p = getTwTradingPhase(now);
  if (p === "weekend") return "holiday";
  if (p === "pre-open") return "pre-open";
  return p === "intraday" ? "intraday" : "closed";
}

const toTrade = (t: BoardTrade): BoardTrade => ({ side: t.side, symbol: t.symbol, name: t.name, shares: t.shares, price: t.price });

/**
 * 起跑後空手（沒有持股、今天沒成交、沒有委託）時的一句原因（BP81a6／2026-12-30 董峻宏：「積極派／保守派連日 0 持股 0 交易，請查明」）：
 * 規則本身沒壞，只是條件沒觸發——積極派候選＝今日建議（大盤閘門暫停就沒有候選）；保守派列最近一次逐檔決策的大盤規則與候選被擋的原因。
 */
export function idleReasonOf(profile: SimProfileId, view: NonNullable<AiInput["view"]>, actionPause: string | null): string {
  const parts: string[] = [];
  if (profile === "aggressive" && actionPause) parts.push("候選來自今日建議，今日建議因大盤跌破 60 日線暫停，所以沒有可買的候選");
  const ld = view.lastDecision;
  if (ld?.notes?.length) parts.push(...ld.notes);
  const whys = [...new Set((ld?.candidates ?? []).map((c) => c.why).filter(Boolean))];
  if (whys.length) parts.push(`候選 ${ld!.candidates.length} 檔都沒買：${whys.slice(0, 2).join("；")}`);
  if (!parts.length && (view.tick?.note || view.lastRun?.note)) parts.push((view.tick?.note || view.lastRun?.note)!);
  return `目前空手（${view.startDay ?? "—"} 起跑）${parts.length ? `：${parts.join("；")}` : ""}`;
}

export function buildAiSection({ profile, view }: AiInput, day: string, actionPause: string | null = null): BoardAiSection {
  const base: BoardAiSection = { profile, label: BOARD_PROFILE_LABEL[profile], dayReturnPct: null, trades: [], pending: [], holdings: [] };
  if (!view) return { ...base, note: "資料讀取失敗，稍後再試" };
  if (!view.enabled) return { ...base, note: "模擬組合目前未啟用" };
  if (!view.started) {
    return { ...base, note: profile === "muse" ? (view.proposal ? "提案已送出，下一個盤中時點起跑" : "目前沒有提案") : "尚未起跑" };
  }
  const idle = !(view.holdings ?? []).length && !(view.pending ?? []).length && !(view.trades ?? []).some((t) => t.day === day && t.status !== "rejected");
  return {
    ...base,
    ...(idle ? { note: idleReasonOf(profile, view, actionPause) } : {}),
    dayReturnPct: view.perf?.dayReturnPct ?? null,
    trades: (view.trades ?? []).filter((t) => t.day === day && t.status !== "rejected").map(toTrade).reverse(),
    pending: (view.pending ?? []).map((p) => ({ side: p.side, symbol: p.symbol, name: p.name, shares: p.shares, price: 0 })),
    holdings: (view.holdings ?? []).map((h) => ({ symbol: h.symbol, name: h.name, shares: h.shares, avgCost: h.avgCost, price: h.price, pnlPct: h.pnlPct })),
  };
}

/** 同一檔在多個模擬倉持有時合併：股數加總、均價按股數加權。 */
export function mergePositions(positions: SimPosition[]): SimPosition[] {
  const out = new Map<string, SimPosition>();
  for (const p of positions) {
    if (!(p.shares > 0)) continue;
    const key = `${p.market}:${p.symbol}`;
    const cur = out.get(key);
    if (!cur) out.set(key, { ...p });
    else {
      const shares = cur.shares + p.shares;
      cur.avgCost = (cur.avgCost * cur.shares + p.avgCost * p.shares) / shares;
      cur.shares = shares;
    }
  }
  return [...out.values()];
}

/** 報價時間 ISO → { priceAt: 台北 HH:MM:SS }；沒有或格式不對回空物件 */
function priceAtOf(iso: string | undefined): { priceAt?: string } {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? { priceAt: new Date(t + 8 * 3600_000).toISOString().slice(11, 19) } : {};
}

export function buildSimSection(sim: SimInput | null, day: string): BoardSimSection {
  if (!sim) return { note: "資料讀取失敗，稍後再試", trades: [], holdings: [] };
  const rows = valueSim({ cash: 0, initialCash: 0, positions: mergePositions(sim.positions) }, (k) => sim.prices.get(k)).rows;
  rows.sort((a, b) => b.value - a.value);
  const stockValue = rows.reduce((a, r) => a + r.value, 0);
  const total = sim.cash != null ? sim.cash + stockValue : null;
  const pctOf = (v: number) => (total && total > 0 ? Math.round((v / total) * 1000) / 10 : undefined);
  return {
    ...(total != null && total > 0
      ? { totalEquity: Math.round(total), cash: Math.round(sim.cash!), cashPct: pctOf(sim.cash!), stockPct: pctOf(stockValue) }
      : {}),
    trades: sim.trades.filter((t) => t.day === day && !t.void).map(toTrade),
    holdings: rows.map((r) => ({
      symbol: r.symbol,
      name: r.name,
      shares: r.shares,
      avgCost: Math.round(r.avgCost * 100) / 100,
      price: r.price ?? Math.round(r.avgCost * 100) / 100,
      pnlPct: r.pnlPct == null ? null : Math.round(r.pnlPct * 100) / 100,
      ...(pctOf(r.value) != null ? { weightPct: pctOf(r.value) } : {}),
      ...(r.price == null ? { atCost: true } : priceAtOf(sim.priceAt?.get(`${r.market}:${r.symbol}`))),
      ...(r.price != null && sim.delayed?.has(`${r.market}:${r.symbol}`) ? { priceDelayed: true } : {}),
    })),
  };
}

export function buildPickSection(action: BoardInput["action"], prices: Map<string, number>): BoardPickSection {
  if (!action) return { title: "今日建議", listAt: null, pause: null, note: "名單尚未產生", picks: [] };
  const ratingOf = new Map(action.ratings.map((r) => [r.symbol.toUpperCase(), r]));
  const ai = action.aiText ?? null;
  const nc = action.notChase ?? null;
  const sameNc = !!nc && !!ai?.notChaseSymbol && ai.notChaseSymbol.toUpperCase() === nc.symbol.toUpperCase();
  return {
    title: action.title,
    listAt: action.listAt,
    pause: action.marketPause,
    market: action.indexSummary ?? null,
    wouldPick: wouldPickOf(action.marketPause, action.picks, action.uncapped ?? []),
    notChase: notChaseSentence(nc, sameNc ? { notChase: ai?.notChase ?? undefined } : null, action.gainersAvailable ?? true),
    notChaseSymbol: nc?.symbol ?? null,
    watch: ai?.watch ?? null,
    aiAt: ai?.generatedAt ?? null,
    model: ai?.model ?? null,
    fellBackToLite: !!ai?.fellBackToLite,
    picks: action.picks.map((p) => {
      const r = ratingOf.get(p.symbol.toUpperCase());
      return {
        symbol: p.symbol,
        name: p.name,
        rating: p.label.split("（")[0],
        confidence: r ? (ratingConfidence(r.rating)?.level ?? null) : null,
        zone: r?.rating.zone ?? null,
        addAt: r?.rating.pullbackAdd ?? null,
        price: prices.get(p.symbol.toUpperCase()) ?? null,
        exit: r?.rating.exit ?? null,
      };
    }),
  };
}

/** 清單上出現的股票：代號（大寫）→ 名稱與出現在哪些清單（需要注意段落與查處置／注意股都用這支）。 */
export function boardWatchList(b: Pick<DailyBoard, "ai" | "recommend" | "sim">): Map<string, { name: string; where: string[] }> {
  const out = new Map<string, { name: string; where: string[] }>();
  const add = (s: { symbol: string; name: string }, where: string) => {
    const key = s.symbol.toUpperCase();
    const cur = out.get(key) ?? { name: s.name, where: [] };
    if (!cur.where.includes(where)) cur.where.push(where);
    out.set(key, cur);
  };
  for (const a of b.ai) for (const s of [...a.holdings, ...a.pending, ...a.trades]) add(s, a.label);
  for (const p of b.recommend.picks) add(p, b.recommend.title);
  for (const s of [...b.sim.holdings, ...b.sim.trades]) add(s, "小奧模擬倉");
  return out;
}

export function buildAlerts(
  watch: Map<string, { name: string; where: string[] }>,
  riskFlags: Map<string, StockRiskFlag> | null | undefined,
  news: NewsView[] | null | undefined,
  day: string,
): BoardAlert[] {
  const out: BoardAlert[] = [];
  for (const [symbol, w] of watch) {
    const f = riskFlags?.get(symbol);
    if (f?.disposal) {
      const d = f.disposal;
      out.push({ symbol, name: w.name, kind: "處置", text: `${d.upcoming ? "即將處置" : "處置中"} ${d.startDate}～${d.endDate}`, where: w.where });
    }
    if (f?.attention) out.push({ symbol, name: w.name, kind: "注意", text: `${f.attention.date} 列注意股：${f.attention.reason.slice(0, 60)}`, where: w.where });
  }
  for (const n of news ?? []) {
    if (n.at.slice(0, 10) !== day || n.channel === "social") continue;
    for (const raw of n.symbols) {
      const symbol = raw.toUpperCase();
      const w = watch.get(symbol);
      if (!w) continue;
      const c = n.check?.symbols.find((x) => x.symbol.toUpperCase() === symbol);
      if (c?.verdict === "背離") out.push({ symbol, name: w.name, kind: "消息背離", text: `${n.title}（${c.reason ?? "消息與股價方向相反"}${c.pricedIn ? "；獲利警告但大漲，可能利空已提前反映" : c.claimUnverified ? "；宣稱未證實，市場未買單" : c.disposalMixed ? "；處置不必然下跌" : ""}）`, where: w.where });
      else if (n.sentiment === "negative") out.push({ symbol, name: w.name, kind: "利空新聞", text: n.title, where: w.where });
    }
  }
  return out;
}

export function buildEvents(news: NewsView[] | null | undefined, day: string): BoardEvent[] {
  return (news ?? [])
    .filter((n) => n.at.slice(0, 10) === day && n.channel !== "social" && n.importance >= BOARD_EVENT_MIN_IMPORTANCE)
    .sort((a, b) => b.importance - a.importance || b.at.localeCompare(a.at))
    .slice(0, BOARD_EVENT_MAX)
    .map((n) => ({
      title: n.title,
      source: n.source,
      at: n.at,
      importance: n.importance,
      sentiment: NEWS_SENTIMENT_LABEL[n.sentiment] ?? n.sentiment,
      symbols: n.symbols,
      verdict: n.check?.verdict ?? null,
      url: n.url,
    }));
}

const dayMinus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function predictionItem(r: PredictionRow): BoardPredictionItem {
  return {
    source: PRED_SOURCE_LABEL[r.source] ?? r.source,
    kind: PREDICTION_KIND_LABEL[r.kind as keyof typeof PREDICTION_KIND_LABEL] ?? r.kind,
    target: r.kind === "stock" ? `${r.targetName}(${r.target})` : r.targetName,
    claim: predictionClaimText(r),
    date: r.date,
    correct: r.score ? r.score.directionCorrect : null,
    actual: r.score ? predictionActualText(r.score.actual) : null,
    endDate: r.score?.endDate ?? null,
  };
}

/** 預測重點（純函式）：rows＝近 BOARD_PREDICTION_SUMMARY_DAYS 天的帳本；計分、正確率都沿用 ledger.ts 的結果與 summarize，不另算。 */
export function buildPredictionSection(rows: PredictionRow[] | null | undefined, day: string): BoardPredictionSection {
  if (rows === null) return { note: "預測帳本暫時讀不到", latestDate: null, latest: [], scored: [], accuracy: [], stockVsRating: null };
  const all = (rows ?? []).filter((r) => r.date <= day);
  const latestDate = all.map((r) => r.date).filter((d) => d >= dayMinus(day, BOARD_PREDICTION_RECENT_DAYS)).sort().at(-1) ?? null;
  const latestAll = all.filter((r) => r.date === latestDate);
  const latest = latestAll
    .sort((a, b) => a.source.localeCompare(b.source) || a.kind.localeCompare(b.kind) || a.target.localeCompare(b.target))
    .slice(0, BOARD_PREDICTION_MAX)
    .map(predictionItem);
  const scored = all
    .filter((r) => r.score && r.score.endDate >= dayMinus(day, BOARD_PREDICTION_SCORED_DAYS))
    .sort((a, b) => b.score!.endDate.localeCompare(a.score!.endDate) || a.source.localeCompare(b.source))
    .slice(0, BOARD_PREDICTION_MAX)
    .map(predictionItem);
  const accuracy = summarize(all)
    .filter((s) => s.kind === "all" && s.total > 0)
    .map((s) => ({ source: PRED_SOURCE_LABEL[s.source] ?? s.source, scored: s.scored, directionAccuracy: s.directionAccuracy, smallSample: s.smallSample }));
  const vs = stockVsRating(all);
  return { latestDate, latest, latestTotal: latestAll.length, scored, accuracy, stockVsRating: vs.scored > 0 ? vs : null };
}

export function buildDailyBoard(input: BoardInput): DailyBoard {
  const day = taipeiDayKey(input.now);
  const phase = boardPhase(input.now);
  const holiday = twHolidayNameOn(day);
  const recommend = buildPickSection(input.action, input.pickPrices);
  const ai = input.ai.map((a) => buildAiSection(a, day, recommend.pause ?? null));
  const sim = buildSimSection(input.sim, day);
  const alertsNote =
    input.riskFlags === null ? "處置／注意股資料暫時抓不到" : input.riskPartial ? "處置／注意股資料不完整（上市或上櫃有一邊暫時抓不到）" : undefined;
  return {
    date: day,
    time: new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(input.now),
    phase,
    phaseLabel: holiday ? `休市（${holiday}，最近一個交易日收盤）` : PHASE_LABEL[phase],
    ai,
    recommend,
    sim,
    alerts: buildAlerts(boardWatchList({ ai, recommend, sim }), input.riskFlags, input.news, day),
    ...(alertsNote ? { alertsNote } : {}),
    events: buildEvents(input.news, day),
    museNote: input.museNote ?? null,
    dual: input.dual ?? null,
    ...(input.predictions !== undefined ? { predictions: buildPredictionSection(input.predictions, day) } : {}),
  };
}

// ── 純文字（給 LINE 群組直接貼：短行、條列、不用 markdown） ──

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const pct = (n: number | null) => (n == null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`);
const stock = (s: { symbol: string; name: string }) => `${s.name}(${s.symbol})`;
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];
/** ISO 時間 → 台北「M/D HH:MM」；格式錯回 null */
function taipeiMdHm(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const s = new Date(t + 8 * 3600_000).toISOString();
  return `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))} ${s.slice(11, 16)}`;
}

function tradeLines(trades: BoardTrade[]): string[] {
  if (!trades.length) return ["今日買賣：無"];
  return ["今日買賣", ...trades.map((t) => `・${t.side === "buy" ? "買" : "賣"} ${stock(t)} ${num(t.shares)}股 @${num(t.price)}`)];
}

function holdingLines(holdings: BoardHolding[]): string[] {
  if (!holdings.length) return ["目前持股：無"];
  const latest = holdings.map((h) => h.priceAt).filter((x): x is string => !!x).sort().at(-1);
  return [
    `目前持股 ${holdings.length} 檔${latest ? `（現價 ${latest.slice(0, 5)}）` : ""}`,
    ...holdings.flatMap((h) => [
      `・${stock(h)} ${num(h.shares)}股`,
      h.atCost ? `　均 ${num(h.avgCost)}｜現價暫缺（即時與延遲報價都抓不到），以成本估` : `　均 ${num(h.avgCost)}｜現 ${num(h.price)}${h.priceDelayed ? `（延遲報價${h.priceAt ? ` ${h.priceAt.slice(0, 5)}` : ""}）` : ""}｜${pct(h.pnlPct)}`,
    ]),
  ];
}

/**
 * 純文字版（LINE 群組直接貼）。區塊順序與標題固定（BP81a6，2026-12-30 董峻宏：供本人、LINE 與其他 AI 依區塊抓取，標題不可任意改名）：
 * 持倉比例 → 持股名稱、均價 → --- → AI推薦（雙榜前 10）→ --- → 買賣建議整理（今日建議＋AI 模擬組合三派）→ 今日九倉買賣 → 預測重點 → 風險提醒（需要注意＋今日大事件）→ 小奧最新名單 → 免責。
 */
export function dailyBoardText(b: DailyBoard): string {
  const [y, m, d] = b.date.split("-").map(Number);
  const out: string[] = [`【每日布告欄清單】${m}/${d}（${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`, `截至 ${b.time}｜${b.phaseLabel}${b.snapshotTime ? `（模擬倉即時，其他段為 ${b.snapshotTime} 排程快照）` : ""}`];

  // 一、持倉比例＋持股
  out.push("", "■ 持倉比例");
  if (b.sim.note) out.push(b.sim.note);
  else if (b.sim.totalEquity == null) out.push("持倉比例暫缺（現金資料讀取失敗）");
  else {
    out.push(`九倉總淨值 ${num(b.sim.totalEquity)}｜現金 ${num(b.sim.cash ?? 0)}（${b.sim.cashPct ?? 0}%）｜股票 ${b.sim.stockPct ?? 0}%`);
    for (const h of b.sim.holdings) out.push(`・${stock(h)} 佔 ${h.weightPct ?? 0}%${h.atCost ? "（以成本估）" : ""}`);
  }
  out.push("", "■ 持股名稱、均價");
  if (b.sim.note) out.push(b.sim.note);
  else out.push(...holdingLines(b.sim.holdings));

  // 二、AI推薦（雙榜前 10）
  out.push("", "---", "", `■ AI推薦${b.dual ? `（雙榜 ${b.dual.date.slice(5).replace("-", "/")}${b.dual.complete ? "" : "，計算中"}，小奧分數＋本站評等）` : ""}`);
  if (!b.dual) out.push("還沒有雙榜紀錄（交易日 16:50 後計算）");
  else {
    for (const t of b.dual.top)
      out.push(`・${stock(t)} 小奧 ${t.museScore ?? "—"}${t.museBuy ? "（買）" : ""}｜本站 ${t.system ?? "—"}${t.systemStatus ? `（${t.systemStatus}）` : ""}`);
    const div = [
      b.dual.museOnly.length ? `小奧買、本站不買：${b.dual.museOnly.join("、")}` : "",
      b.dual.pendingConfirm.length ? `本站待確認（已達門檻，不算分歧）：${b.dual.pendingConfirm.join("、")}` : "",
      b.dual.systemOnly.length ? `本站買、小奧不買：${b.dual.systemOnly.join("、")}` : "",
    ].filter(Boolean);
    out.push(`分歧重點：${div.length ? div.join("；") : "沒有分歧"}`);
    const pool = b.dual.pool;
    if (pool) {
      const parts = Object.entries(pool.bySource).map(([k, v]) => `${k.replace(/^小奧模擬倉：/, "")} ${v}`);
      out.push(`股票池 ${pool.total} 檔（${parts.join("、")}；同一檔可能來自多個來源）`);
      if (pool.missing.length) out.push(`未納入：${pool.missing.join("、")}`);
    }
  }

  // 三、買賣建議整理
  out.push("", "---", "", "■ 買賣建議整理");
  const r = b.recommend;
  out.push(`【${r.title}${r.listAt ? `｜名單 ${taipeiMdHm(r.listAt) ?? r.listAt}` : ""}】`);
  if (r.note) out.push(r.note);
  else {
    if (r.market) out.push(r.market);
    if (r.pause) out.push(r.pause);
    if (r.wouldPick?.length) out.push(`原本符合的前 ${r.wouldPick.length} 檔（暫停未列，照常計分對照）：${r.wouldPick.map(stock).join("、")}`);
    if (!r.picks.length && !r.pause) out.push("目前沒有建議買進的股票");
    for (const p of r.picks) {
      out.push(`・${stock(p)} ${p.rating}${p.confidence ? `（把握${p.confidence}）` : ""}`);
      const zone = p.zone ? `${num(p.zone.low)}～${num(p.zone.high)}` : "—";
      out.push(`　買點 ${zone}｜現 ${p.price == null ? "—" : num(p.price)}｜出場 ${p.exit == null ? "—" : num(p.exit)}`);
    }
    if (r.notChase) out.push(`${NOT_CHASE_TITLE}：${r.notChase}`);
    if (r.watch) out.push(`留意：${r.watch}`);
    if (r.notChase !== undefined) {
      const aiAt = r.aiAt ? taipeiMdHm(r.aiAt) : null;
      out.push(
        aiAt
          ? `結論由程式規則算；文字解說 ${aiAt} 由 ${r.model ?? "AI"}${r.fellBackToLite ? "（較強模型額度用完，改用輕量模型）" : ""} 撰寫`
          : "結論由程式規則算；AI 文字解說尚未產生",
      );
    }
  }
  for (const s of b.ai) {
    out.push("", `■ AI模擬組合｜${s.label}`);
    if (s.note) {
      out.push(s.note);
      continue;
    }
    if (b.phase !== "holiday") out.push(`今日報酬 ${pct(s.dayReturnPct)}`);
    out.push(...tradeLines(s.trades));
    if (s.pending.length) out.push("委託中（尚未成交）", ...s.pending.map((t) => `・${t.side === "buy" ? "買" : "賣"} ${stock(t)} ${num(t.shares)}股`));
    out.push(...holdingLines(s.holdings));
  }

  // 四、今日九倉買賣
  out.push("", "■ 今日九倉買賣");
  if (b.sim.note) out.push(b.sim.note);
  else out.push(...tradeLines(b.sim.trades));

  // 五、預測重點（預測帳本；舊快照沒有這段就不印）
  if (b.predictions) {
    const p = b.predictions;
    out.push("", "■ 預測重點");
    if (p.note) out.push(p.note);
    else {
      const line = (x: BoardPredictionItem) => `・${x.source}｜${x.kind} ${x.target} ${x.claim}`;
      if (!p.latestDate) out.push(`近 ${BOARD_PREDICTION_RECENT_DAYS} 天沒有新的預測`);
      else out.push(`最新預測（${Number(p.latestDate.slice(5, 7))}/${Number(p.latestDate.slice(8, 10))} 寫入，不可修改，到期計分${(p.latestTotal ?? 0) > p.latest.length ? `；共 ${p.latestTotal} 筆，列前 ${p.latest.length} 筆` : ""}）`, ...p.latest.map(line));
      if (p.scored.length)
        out.push(
          `近 ${BOARD_PREDICTION_SCORED_DAYS} 天到期計分`,
          ...p.scored.map((x) => `${line(x)}：${x.correct ? "方向正確" : "方向錯誤"}（實際 ${x.actual}，${x.endDate} 收盤）`),
        );
      if (p.accuracy.length)
        out.push(
          `近 ${BOARD_PREDICTION_SUMMARY_DAYS} 天方向正確率：${p.accuracy
            .map((a) => `${a.source} ${a.directionAccuracy == null ? "尚無計分" : `${a.directionAccuracy}%`}（已計分 ${a.scored} 筆${a.smallSample ? "，樣本少" : ""}）`)
            .join("｜")}`,
        );
      if (p.stockVsRating)
        out.push(`個股預測對照本站評等：小奧對 ${p.stockVsRating.museCorrect}／本站評等對 ${p.stockVsRating.systemCorrect}（共 ${p.stockVsRating.scored} 題${p.stockVsRating.smallSample ? "，樣本少" : ""}）`);
    }
  }

  // 六、風險提醒（需要注意＋今日大事件）
  out.push("", "■ 風險提醒");
  out.push("需要注意");
  if (b.alertsNote) out.push(b.alertsNote);
  if (!b.alerts?.length) out.push("清單上的股票目前沒有處置、注意或利空消息");
  for (const a of b.alerts ?? []) out.push(`・【${a.kind}】${stock(a)}（${a.where.join("、")}）`, `　${a.text}`);
  out.push("今日大事件");
  if (!b.events?.length) out.push(`今天還沒有重要性 ${BOARD_EVENT_MIN_IMPORTANCE} 以上的新聞`);
  for (const e of b.events ?? []) {
    const tag = [e.sentiment, e.verdict === "背離" ? "股價背離" : null].filter(Boolean).join("、");
    out.push(`・${e.title}（${tag}${e.symbols.length ? `｜${e.symbols.slice(0, 4).join("、")}` : ""}）`);
  }

  if (b.museNote) {
    const t = new Date(b.museNote.updatedAt);
    const when = Number.isNaN(t.getTime())
      ? b.museNote.updatedAt
      : new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
          .format(t)
          .replace(", ", " ");
    out.push("", `■ 小奧最新名單（${b.museNote.slot ? `${b.museNote.slot} 班，` : ""}更新 ${when}）`, b.museNote.text);
  }

  out.push("", "模擬交易與程式評等，僅供參考，不是投資建議。");
  return out.join("\n");
}
