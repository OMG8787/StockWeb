import type { ActionListPeek } from "@/lib/ai/actionBrief";
import type { MuseNote } from "./note";
import { ratingConfidence } from "@/lib/ai/siteRating";
import { twHolidayNameOn } from "@/lib/marketStatus";
import { getTwTradingPhase, taipeiDayKey } from "@/lib/pollingSchedule";
import type { SimProfileId } from "@/lib/simPortfolio/profiles";
import type { SimPortfolioView } from "@/lib/simPortfolio/view";
import { valueSim } from "@/lib/strategy/simValue";
import type { SimPosition } from "@/lib/strategy/engine";

/**
 * 每日布告欄清單（純函式）：把三種來源（AI 模擬組合三派、今日建議、小奧模擬倉）組成結構化資料，再轉成可直接貼 LINE 的純文字。
 * 這裡只整理呼叫端讀到的資料，價格、損益、評等、名單一律沿用既有來源，不另算一套。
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

export interface DailyBoard {
  date: string;
  time: string;
  phase: "pre-open" | "intraday" | "closed" | "holiday";
  phaseLabel: string;
  ai: BoardAiSection[];
  recommend: BoardPickSection;
  sim: BoardSimSection;
  /** 小奧自己寫入的最新名單段落（POST /api/agent/daily-board/note）；沒寫過＝null */
  museNote: MuseNote | null;
}

export type AiInput = { profile: SimProfileId; view: SimPortfolioView | null };

/** 小奧模擬倉的原料：所有倉的持股、有效交易（作廢的不在裡面）與現價表 */
export interface SimInput {
  positions: SimPosition[];
  trades: Array<BoardTrade & { day: string; void?: string }>;
  prices: Map<string, number>;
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
      ...(r.price == null ? { atCost: true } : {}),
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

export function buildDailyBoard(input: BoardInput): DailyBoard {
  const day = taipeiDayKey(input.now);
  const phase = boardPhase(input.now);
  const holiday = twHolidayNameOn(day);
  return {
    date: day,
    time: new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(input.now),
    phase,
    phaseLabel: holiday ? `休市（${holiday}，最近一個交易日收盤）` : PHASE_LABEL[phase],
    ai: input.ai.map((a) => buildAiSection(a, day)),
    recommend: buildPickSection(input.action, input.pickPrices),
    sim: buildSimSection(input.sim, day),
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
  return [
    `目前持股 ${holdings.length} 檔`,
    ...holdings.flatMap((h) => [
      `・${stock(h)} ${num(h.shares)}股`,
      h.atCost ? `　均 ${num(h.avgCost)}｜現價抓不到，以成本估` : `　均 ${num(h.avgCost)}｜現 ${num(h.price)}｜${pct(h.pnlPct)}`,
    ]),
  ];
}

export function dailyBoardText(b: DailyBoard): string {
  const [y, m, d] = b.date.split("-").map(Number);
  const out: string[] = [`【每日布告欄清單】${m}/${d}（${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`, `截至 ${b.time}｜${b.phaseLabel}`];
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
