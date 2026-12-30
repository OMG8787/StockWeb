import type { ActionListPeek } from "@/lib/ai/actionBrief";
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
}

export interface BoardSimSection {
  note?: string;
  trades: BoardTrade[];
  holdings: BoardHolding[];
}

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
  /** 需要注意（處置／注意股、利空或背離新聞） */
  alerts: BoardAlert[];
  /** 處置／注意股資料抓不到或不完整時的說明 */
  alertsNote?: string;
  /** 今日大事件（重要新聞） */
  events: BoardEvent[];
  /** 小奧自己寫入的最新名單段落（POST /api/agent/daily-board/note）；沒寫過＝null */
  museNote: MuseNote | null;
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
}

export interface BoardInput {
  now: Date;
  ai: AiInput[];
  /** null＝今天的名單還沒算出來 */
  action: (ActionListPeek & { title: string }) | null;
  /** 名單股票的現價（代號→價） */
  pickPrices: Map<string, number>;
  /** null＝讀取失敗 */
  sim: SimInput | null;
  /** 小奧寫入的段落（沒有或讀取失敗＝null／省略） */
  museNote?: MuseNote | null;
  /** 清單股票的處置／注意旗標（只有被列的才在 Map 裡）；null＝抓不到；省略＝沒查 */
  riskFlags?: Map<string, StockRiskFlag> | null;
  /** 處置／注意股資料不完整（上市或上櫃有一邊抓不到） */
  riskPartial?: boolean;
  /** 今天寫入的新聞（listNews，新到舊）；null＝讀取失敗 */
  news?: NewsView[] | null;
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

export function buildAiSection({ profile, view }: AiInput, day: string): BoardAiSection {
  const base: BoardAiSection = { profile, label: BOARD_PROFILE_LABEL[profile], dayReturnPct: null, trades: [], pending: [], holdings: [] };
  if (!view) return { ...base, note: "資料讀取失敗，稍後再試" };
  if (!view.enabled) return { ...base, note: "模擬組合目前未啟用" };
  if (!view.started) {
    return { ...base, note: profile === "muse" ? (view.proposal ? "提案已送出，下一個盤中時點起跑" : "目前沒有提案") : "尚未起跑" };
  }
  return {
    ...base,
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
  return {
    trades: sim.trades.filter((t) => t.day === day && !t.void).map(toTrade),
    holdings: rows.map((r) => ({
      symbol: r.symbol,
      name: r.name,
      shares: r.shares,
      avgCost: Math.round(r.avgCost * 100) / 100,
      price: r.price ?? Math.round(r.avgCost * 100) / 100,
      pnlPct: r.pnlPct == null ? null : Math.round(r.pnlPct * 100) / 100,
      ...(r.price == null ? { atCost: true } : priceAtOf(sim.priceAt?.get(`${r.market}:${r.symbol}`))),
      ...(r.price != null && sim.delayed?.has(`${r.market}:${r.symbol}`) ? { priceDelayed: true } : {}),
    })),
  };
}

export function buildPickSection(action: BoardInput["action"], prices: Map<string, number>): BoardPickSection {
  if (!action) return { title: "今日建議", listAt: null, pause: null, note: "名單尚未產生", picks: [] };
  const ratingOf = new Map(action.ratings.map((r) => [r.symbol.toUpperCase(), r]));
  return {
    title: action.title,
    listAt: action.listAt,
    pause: action.marketPause,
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
      if (c?.verdict === "背離") out.push({ symbol, name: w.name, kind: "消息背離", text: `${n.title}（${c.reason ?? "消息與股價方向相反"}${c.pricedIn ? "；獲利警告但大漲，可能利空已提前反映" : c.claimUnverified ? "；宣稱未證實，市場未買單" : ""}）`, where: w.where });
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

export function buildDailyBoard(input: BoardInput): DailyBoard {
  const day = taipeiDayKey(input.now);
  const phase = boardPhase(input.now);
  const holiday = twHolidayNameOn(day);
  const ai = input.ai.map((a) => buildAiSection(a, day));
  const recommend = buildPickSection(input.action, input.pickPrices);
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
  };
}

// ── 純文字（給 LINE 群組直接貼：短行、條列、不用 markdown） ──

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const pct = (n: number | null) => (n == null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`);
const stock = (s: { symbol: string; name: string }) => `${s.name}(${s.symbol})`;
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];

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

export function dailyBoardText(b: DailyBoard): string {
  const [y, m, d] = b.date.split("-").map(Number);
  const out: string[] = [`【每日布告欄清單】${m}/${d}（${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`, `截至 ${b.time}｜${b.phaseLabel}${b.snapshotTime ? `（模擬倉即時，其他段為 ${b.snapshotTime} 排程快照）` : ""}`];

  out.push("", "■ 需要注意");
  if (b.alertsNote) out.push(b.alertsNote);
  if (!b.alerts?.length) out.push("清單上的股票目前沒有處置、注意或利空消息");
  for (const a of b.alerts ?? []) out.push(`・【${a.kind}】${stock(a)}（${a.where.join("、")}）`, `　${a.text}`);

  out.push("", "■ 今日大事件");
  if (!b.events?.length) out.push(`今天還沒有重要性 ${BOARD_EVENT_MIN_IMPORTANCE} 以上的新聞`);
  for (const e of b.events ?? []) {
    const tag = [e.sentiment, e.verdict === "背離" ? "股價背離" : null].filter(Boolean).join("、");
    out.push(`・${e.title}（${tag}${e.symbols.length ? `｜${e.symbols.slice(0, 4).join("、")}` : ""}）`);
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

  const r = b.recommend;
  out.push("", `■ ${r.title}`);
  if (r.note) out.push(r.note);
  else {
    if (r.pause) out.push(r.pause);
    if (!r.picks.length && !r.pause) out.push("目前沒有建議買進的股票");
    for (const p of r.picks) {
      out.push(`・${stock(p)} ${p.rating}${p.confidence ? `（把握${p.confidence}）` : ""}`);
      const zone = p.zone ? `${num(p.zone.low)}～${num(p.zone.high)}` : "—";
      out.push(`　買點 ${zone}｜現 ${p.price == null ? "—" : num(p.price)}｜出場 ${p.exit == null ? "—" : num(p.exit)}`);
    }
  }

  out.push("", "■ 小奧的模擬倉");
  if (b.sim.note) out.push(b.sim.note);
  else out.push(...tradeLines(b.sim.trades), ...holdingLines(b.sim.holdings));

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
