import { getChart, getIndices, getQuote, getQuotesBatch } from "@/lib/data";
import { liveQuoteOnly } from "@/lib/data/quote";
import type { Candle } from "@/lib/data/types";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { getActionBrief } from "@/lib/ai/actionBrief";
import { getStockRating, type StockRatingResult } from "@/lib/ai/stockRating";
import { describeRatingForHolding } from "@/lib/ai/holdingRating";
import { checkTakeProfit, TAKE_PROFIT_GIVEBACK_FLOOR_PCT, type SiteRating } from "@/lib/ai/siteRating";
import { computeHoldingStop } from "@/lib/ai/holdingStop";
import { getSimDepth } from "./depth";
import { appendSimArchive, ratingSnapshot, type SimArchivedTrade, type SimDecisionItem, type SimRatingSnapshot } from "./archive";
import {
  canDecideHoliday,
  computePerformance,
  dropRepeatRejected,
  executeSimOrders,
  nextTickSummary,
  rejectedKeys,
  simSlotCandidates,
  SIM_MAX_POSITIONS,
  SIM_MIN_TRADE_AMOUNT,
  SIM_TICK_EXTRA_CANDIDATES,
  tickDone,
  fixedFillAt,
  markSlotDone,
  newSimState,
  pendingToOrder,
  keepEntryStop,
  planSimOrders,
  recordRejected,
  sellFee,
  SIM_BENCHMARK_ETF,
  SIM_LEVERAGED_ETF,
  ensureLevBase,
  SIM_FIXED_FILL_TIME,
  SIM_MAX_REVIEWS,
  slotDoneKey,
  toPendingOrders,
  upsertNavPoint,
  type BuyCandidate,
  type HeldReview,
  type SimDepth,
  type SimPlanExplain,
  type SimSlotDef,
} from "./rules";
import { acquireSimLock, readSimState, readSimTick, releaseSimLock, simStoreEnabled, writeSimState, writeSimTick } from "./store";
import { writeSimReview } from "./review";
import type { SimProfileId } from "./profiles";
import type { SimPremarketPlan, SimSlotId, SimState, SimTickSummary, SimTrade } from "./types";

/**
 * AI 模擬投資組合的執行（有 I/O）。由 /api/cron/warm-cache（cron-job.org 每 5 分鐘）順帶呼叫，
 * 不在執行時點時零 Redis 指令直接略過；也可手動打 /api/cron/sim-portfolio。
 * 買賣規則、成交判斷全在 rules.ts（純函式）；這裡只負責抓評等／報價／盤口、套用、存檔。
 * 時點（rules.ts SIM_SLOTS／simTickAt，三條路線共用）：08:30 盤前名單（不成交）；09:00～13:25 每 10 分鐘連續檢查（停損、停利紀律、新買進）；
 * 09:30、11:00、12:30 重點時點完整執行（評等轉弱減碼／出場、加碼、決策封存）；14:35 起結算（舊版 13:35 盤後定價委託若有留單，
 * 以收盤價成交、時間記 14:30）並寫 AI 檢討。
 */

export interface SimRunResult {
  status: "done" | "skipped" | "disabled" | "failed";
  reason?: string;
  slot?: SimSlotId;
  nav?: number;
}

/** 本執行個體已確認做完的時點（避免同一時點窗口內每 5 分鐘都讀一次資料庫）。 */
const doneMemo = new Set<string>();

export const SIM_OFF_HOURS = "不在執行時段（盤前 08:30、盤中 09:00～13:25 連續檢查、重點 09:30／11:00／12:30、14:35 結算）";

/** 執行個體記憶的 key（tick 跟同代號的重點時點分開）。 */
export function simMemoKey(profile: SimProfileId, day: string, slot: SimSlotDef): string {
  return `${profile}:${day}:${slot.kind === "tick" ? "t" : ""}${slot.id}`;
}

/** 這個時點今天做過了沒：固定時點看 state.doneSlots，連續檢查看摘要（tickDone）。 */
export function simSlotIsDone(slot: SimSlotDef, day: string, state: SimState | null, tick: SimTickSummary | null): boolean {
  return slot.kind === "tick" ? tickDone(tick, day, slot.id) : !!state?.doneSlots.includes(slotDoneKey(day, slot.id));
}

/**
 * 挑這次要跑的時點（三條路線共用）：固定時點（盤前／重點／結算）沒做過就跑它，否則跑連續檢查 tick；都做過回 skip。
 * 只有在時段內、本執行個體還沒確認做完時才讀資料庫（state 一次＋需要時摘要一次）。
 */
export async function pickSimRun(
  profile: SimProfileId,
  now: Date,
  memo: Set<string>,
  forced?: SimSlotDef | null
): Promise<{ slot: SimSlotDef; first: SimState | null; tick: SimTickSummary | null } | { skip: SimRunResult }> {
  const day = taipeiDayKey(now);
  const cands = forced ? [forced] : simSlotCandidates(now);
  if (cands.length === 0) return { skip: { status: "skipped", reason: SIM_OFF_HOURS } };
  const open = cands.filter((s) => !memo.has(simMemoKey(profile, day, s)));
  if (open.length === 0) return { skip: { status: "skipped", reason: "這個時點已執行過", slot: cands[0].id } };
  const [first, tick] = await Promise.all([readSimState(profile), open.some((s) => s.kind === "tick") ? readSimTick(profile) : Promise.resolve(null)]);
  for (const s of open) {
    if (!simSlotIsDone(s, day, first, tick)) return { slot: s, first, tick };
    memo.add(simMemoKey(profile, day, s));
  }
  return { skip: { status: "skipped", reason: "這個時點已執行過", slot: open[0].id } };
}

const TAIEX_SYMBOL = "TAIEX";

export async function dailyCandles(symbol: string): Promise<Candle[]> {
  const chart = await getChart(symbol, "3m", "TW").catch(() => null);
  return chart?.candles ?? [];
}

/** 持有中一檔：評等（source＝sim-portfolio 記進評等紀錄）→ 套成本（停利）→ 持有中出場價。 */
async function reviewHolding(
  h: SimState["holdings"][number],
  price: number,
  changePercent: number
): Promise<{ review: HeldReview & { rating: SiteRating }; rated: StockRatingResult } | null> {
  const rated = await getStockRating(h.symbol, "TW", "sim-portfolio").catch(() => null);
  if (!rated) return null;
  const p = price > 0 ? price : rated.price;
  const candles = await dailyCandles(h.symbol);
  // 停利檢查只看買進日之後的日K（買進日已知，比關注清單的近似更準）；出場價用完整 3 個月日K（MA20 等支撐）。
  const sinceBuy = candles.filter((c) => c.time.slice(0, 10) >= h.buyDay);
  const held = describeRatingForHolding({ name: rated.name, symbol: h.symbol, price: p, rating: rated.rating }, { costBasis: h.avgCost, buyDate: h.buyDay, market: "TW" }, sinceBuy);
  const stop = computeHoldingStop({ candles, price: p, costBasis: h.avgCost, market: "TW" });
  return { review: { symbol: h.symbol, price: p, changePercent, rating: held.rating, newStop: stop?.price ?? null }, rated };
}

/** 存這次的持有中出場價（下一個時點比對）與最後價格；這次沒有檢視結果的持股（新買進）用日K另算一次。 */
async function refreshStops(
  state: SimState,
  prices: Map<string, number>,
  stopBySymbol: Map<string, number | null>,
  candidates: BuyCandidate[] = []
): Promise<void> {
  for (const h of state.holdings) {
    const p = prices.get(h.symbol);
    if (p && p > 0) h.lastPrice = p;
    // 出場價買進後固定（keepEntryStop）：2026-12-22 推薦品質研究——原本每次都用新價格重算，股價慢慢跌時停損價跟著往下，永遠不會觸發。
    if (stopBySymbol.has(h.symbol)) {
      h.stopPrice = keepEntryStop(h.stopPrice, stopBySymbol.get(h.symbol) ?? null);
      continue;
    }
    const candles = await dailyCandles(h.symbol);
    h.stopPrice = keepEntryStop(h.stopPrice, computeHoldingStop({ candles, price: p ?? h.avgCost, costBasis: h.avgCost, market: "TW" })?.price ?? null);
    h.lastLabel = candidates.find((c) => c.symbol === h.symbol)?.rating.holdingLabel ?? h.lastLabel;
  }
}

/** 盤口只用今天的（MIS 資料日期不是今天＝重置／測試狀態，視同讀不到）。 */
export function todayDepth(depth: Map<string, SimDepth>, day: string) {
  return (sym: string): SimDepth | null => {
    const d = depth.get(sym);
    return d && d.tradeDate === day ? d : null;
  };
}

/** 名單中的建議買進台股代號（今日建議 picks；依名單順序）。 */
async function briefBuySymbols(): Promise<{ symbols: string[]; ok: boolean }> {
  const brief = await getActionBrief().catch(() => null);
  return { symbols: (brief?.picks ?? []).filter((x) => x.code === "buy").map((x) => x.symbol.toUpperCase()), ok: !!brief };
}

/** 候選評等（不記評等紀錄：連續檢查與盤前一天會讀很多次；重點時點才記，同一天同結論只記一次）。 */
async function rateCandidates(symbols: string[], quoteOf: Map<string, { price: number; changePercent: number } | null>, snaps?: Map<string, SimRatingSnapshot>): Promise<BuyCandidate[]> {
  const out: BuyCandidate[] = [];
  for (const sym of symbols) {
    const rated = await getStockRating(sym, "TW").catch(() => null);
    if (!rated || rated.market !== "TW") continue;
    snaps?.set(sym, ratingSnapshot(rated));
    const q = quoteOf.get(sym);
    out.push({ symbol: sym, name: rated.name, price: q?.price && q.price > 0 ? q.price : rated.price, changePercent: q?.changePercent ?? 0, rating: rated.rating });
  }
  return out;
}

/**
 * 08:30 盤前名單：今日建議名單＋持股，用前一日收盤價試算 planSimOrders（連續檢查模式），寫進 state.premarket，不成交。
 * 一天寫一次 state。
 */
async function runAggressivePremarket(state: SimState, ctx: { now: Date; day: string; slot: SimSlotDef }): Promise<SimRunResult> {
  const { now, day, slot } = ctx;
  const at = now.toISOString();
  const { symbols: picks, ok } = await briefBuySymbols();
  const heldSymbols = state.holdings.map((h) => h.symbol);
  const candSyms = picks.filter((s) => !heldSymbols.includes(s));
  const symbols = [...new Set([...heldSymbols, ...candSyms])];
  const quotes = symbols.length ? await getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => symbols.map(() => null)) : [];
  const quoteOf = new Map(symbols.map((sym, i) => [sym, quotes[i] ?? null]));
  const held: HeldReview[] = state.holdings.map((h) => ({ symbol: h.symbol, price: quoteOf.get(h.symbol)?.price || h.lastPrice || 0, changePercent: 0, newStop: null, takeProfit: null }));
  const candidates = await rateCandidates(candSyms, quoteOf);
  const prices = new Map<string, number>([...held.map((r) => [r.symbol, r.price] as const), ...candidates.map((c) => [c.symbol, c.price] as const)]);
  const explain: SimPlanExplain = new Map();
  const orders = planSimOrders({ state, day, held, candidates, prices, explain, mode: "tick" });
  const plan: SimPremarketPlan = {
    day,
    at,
    note: "",
    buys: orders.filter((o) => o.side === "buy").map((o) => ({ symbol: o.symbol, name: o.name, shares: o.shares, price: o.price, amount: Math.round(o.price * o.shares), why: o.reason })),
    sells: orders.filter((o) => o.side === "sell").map((o) => ({ symbol: o.symbol, name: o.name, shares: o.shares, price: o.price, why: `${o.reason}（以前一日收盤價試算，開盤後即時確認）` })),
    candidates: candidates.filter((c) => !orders.some((o) => o.symbol === c.symbol)).map((c) => ({ symbol: c.symbol, name: c.name, why: explain.get(`c:${c.symbol}`) ?? "—" })),
    holdings: state.holdings.map((h) => ({ symbol: h.symbol, name: h.name, shares: h.shares, stopPrice: h.stopPrice, why: h.stopPrice != null ? `盤中跌破 ${h.stopPrice} 就賣（連續檢查即時執行）` : "還沒有出場價（下一個重點時點計算）" })),
  };
  plan.note = `${slot.label}：預計買進 ${plan.buys.length} 檔、預計賣出 ${plan.sells.length} 檔（參考前一日收盤價，09:00 開盤後才成交）${ok ? "" : "（今日建議名單暫時抓不到）"}`;
  state.premarket = plan;
  markSlotDone(state, day, slot.id);
  state.lastRun = { at, slot: slot.id, day, note: plan.note };
  await writeSimState(state);
  return { status: "done", slot: slot.id, reason: plan.note };
}

/**
 * 連續檢查（非重點 tick）：用即時價檢查停損與停利紀律、有空位就買名單前幾檔建議買進（不讀持股評等、不做評等轉弱賣出與加碼）。
 * 沒有成交（含新的未成交）時只寫連續檢查摘要，不寫 state、不寫封存。
 */
async function runAggressiveTick(
  state: SimState,
  ctx: { now: Date; day: string; slot: SimSlotDef; index: number | null; tickPrev: SimTickSummary | null }
): Promise<SimRunResult> {
  const { now, day, slot, index } = ctx;
  const at = now.toISOString();
  const finishQuiet = async (note: string) => {
    await writeSimTick(nextTickSummary(ctx.tickPrev, { day, now, slot, note, tradeCount: 0 }));
    return { status: "done" as const, slot: slot.id, reason: note };
  };
  const heldSymbols = state.holdings.map((h) => h.symbol);
  const room = SIM_MAX_POSITIONS - state.holdings.length;
  const canBuy = room > 0 && state.cash >= SIM_MIN_TRADE_AMOUNT;
  const soldToday = new Set(state.trades.filter((t) => t.day === day && t.side === "sell" && t.status !== "rejected").map((t) => t.symbol));
  const picks = canBuy ? (await briefBuySymbols()).symbols : [];
  const candSyms = picks.filter((s) => !heldSymbols.includes(s) && !soldToday.has(s)).slice(0, Math.max(0, room) + SIM_TICK_EXTRA_CANDIDATES);
  const symbols = [...new Set([...heldSymbols, ...candSyms])];
  if (symbols.length === 0) return finishQuiet(`${slot.label}：空手且沒有可買的候選`);
  const quotes = await getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => symbols.map(() => null));
  const quoteOf = new Map(symbols.map((sym, i) => [sym, liveQuoteOnly(quotes[i])]));

  const held: HeldReview[] = [];
  for (const h of state.holdings) {
    const q = quoteOf.get(h.symbol);
    const price = q?.price ?? 0;
    let takeProfit: string | null = null;
    // 停利紀律的必要條件是現價 ≤ 成本×(1＋門檻)，不符合就不用抓日K
    if (price > 0 && !h.reduced && h.buyDay !== day && price <= h.avgCost * (1 + TAKE_PROFIT_GIVEBACK_FLOOR_PCT / 100))
      takeProfit = checkTakeProfit(h.avgCost, await dailyCandles(h.symbol), price, h.buyDay)?.message ?? null;
    held.push({ symbol: h.symbol, price, changePercent: q?.changePercent ?? 0, newStop: null, takeProfit });
  }
  const snaps = new Map<string, SimRatingSnapshot>();
  const candidates = await rateCandidates(candSyms, quoteOf, snaps);
  const prices = new Map<string, number>();
  for (const r of held) if (r.price > 0) prices.set(r.symbol, r.price);
  for (const c of candidates) prices.set(c.symbol, c.price);
  const changeOf = new Map<string, number>([...held.map((r) => [r.symbol, r.changePercent] as const), ...candidates.map((c) => [c.symbol, c.changePercent] as const)]);
  const explain: SimPlanExplain = new Map();
  const orders = planSimOrders({ state, day, held, candidates, prices, explain, mode: "tick" });
  if (orders.length === 0) return finishQuiet(`${slot.label}：檢查持股 ${held.length} 檔、候選 ${candidates.length} 檔，沒有觸發交易`);

  const seen = rejectedKeys(state, day);
  const depth = await getSimDepth([...new Set(orders.map((o) => o.symbol))]);
  const depthOf = todayDepth(depth, day);
  const res = executeSimOrders(state, orders, {
    mode: "continuous",
    depthOf,
    fallbackOf: (sym) => ({ price: prices.get(sym) ?? 0, changePercent: changeOf.get(sym) ?? 0 }),
    ctx: { at, day, slot: slot.id, index },
  });
  const rejected = dropRepeatRejected(state, res.rejected, seen);
  if (res.filled.length === 0 && rejected.length === 0) return finishQuiet(`${slot.label}：下單 ${orders.length} 筆皆未成交（同樣原因今天已記過，不重複記）`);

  const prevStops = new Map(state.holdings.filter((h) => heldSymbols.includes(h.symbol)).map((h) => [h.symbol, h.stopPrice]));
  await refreshStops(state, prices, prevStops, candidates);
  const note = `${slot.label}：成交 ${res.filled.length} 筆、未成交 ${rejected.length} 筆`;
  state.lastRun = { at, slot: slot.id, day, note };
  await writeSimState(state);
  await writeSimTick(nextTickSummary(ctx.tickPrev, { day, now, slot, note, tradeCount: res.filled.length + rejected.length }));
  const traded = [...res.filled, ...rejected];
  const fill = (t: SimTrade) => (t.status === "rejected" ? (t.rejectReason ?? "未成交") : `成交 ${t.shares} 股 @ ${t.price}（${t.basis ?? ""}）`);
  const verb = (t: SimTrade) => (t.side === "buy" ? "買進" : orders.find((o) => o.symbol === t.symbol)?.reduce ? "減碼" : "賣出");
  const item = (t: SimTrade) => ({ symbol: t.symbol, name: t.name, label: t.ratingLabel, action: verb(t), why: [explain.get(`${t.side === "buy" ? "c" : "h"}:${t.symbol}`), fill(t)].filter(Boolean).join("；") });
  const perfNav = Math.round(state.cash + state.holdings.reduce((s, h) => s + h.shares * (prices.get(h.symbol) ?? h.lastPrice ?? h.avgCost), 0));
  await appendSimArchive({
    trades: traded.map((t) => ({ ...t, rating: snaps.get(t.symbol) ?? null, depth: depthOf(t.symbol) })),
    decision: {
      at,
      day,
      slot: slot.id,
      kind: slot.kind,
      note,
      cash: state.cash,
      nav: perfNav,
      candidates: traded.filter((t) => t.side === "buy").map(item),
      holdings: traded.filter((t) => t.side === "sell").map(item),
      orders: orders.length,
      filled: res.filled.length,
      rejected: rejected.length,
    },
  });
  return { status: "done", slot: slot.id, reason: note };
}

export async function runSimPortfolio(opts: { now?: Date; slot?: SimSlotDef | null } = {}): Promise<SimRunResult> {
  if (!simStoreEnabled) return { status: "disabled", reason: "沒有 Redis" };
  const now = opts.now ?? new Date();
  const pick = await pickSimRun("aggressive", now, doneMemo, opts.slot);
  if ("skip" in pick) return pick.skip;
  const { slot } = pick;
  const day = taipeiDayKey(now);
  const memoKey = simMemoKey("aggressive", day, slot);
  // 盤前與連續檢查要先有組合：建倉從重點時點開始（對照組起點才是盤中價格）
  if (!pick.first && (slot.kind === "premarket" || slot.kind === "tick")) return { status: "skipped", reason: "尚未建倉（從下一個重點時點開始）", slot: slot.id };
  if (!(await acquireSimLock())) return { status: "skipped", reason: "另一個執行中", slot: slot.id };
  try {
    let state = await readSimState();
    const tickPrev = slot.kind === "tick" || slot.kind === "continuous" ? await readSimTick() : null;
    if (simSlotIsDone(slot, day, state, tickPrev)) {
      doneMemo.add(memoKey);
      return { status: "skipped", reason: "這個時點已執行過", slot: slot.id };
    }
    if (slot.kind === "premarket") {
      if (!state) return { status: "skipped", reason: "尚未建倉", slot: slot.id };
      const res = await runAggressivePremarket(state, { now, day, slot });
      doneMemo.add(memoKey);
      return res;
    }
    const [etfQuote, levQuote, indices] = await Promise.all([
      getQuote(SIM_BENCHMARK_ETF, "TW").then(liveQuoteOnly).catch(() => null),
      getQuote(SIM_LEVERAGED_ETF, "TW").then(liveQuoteOnly).catch(() => null), // 00631L 只是第二個對照，抓不到不影響交易（那一點 lev 記 null）
      getIndices().catch(() => []),
    ]);
    const levPrice = levQuote && levQuote.price > 0 ? levQuote.price : null;
    if (!etfQuote) return { status: "failed", reason: "抓不到 0050 報價（下一次預熱再試）", slot: slot.id };
    const index = indices.find((i) => i.symbol === TAIEX_SYMBOL)?.price ?? null;
    // 國定假日：報價的交易日不是今天就不交易（只記為已執行）。
    if (etfQuote.tradeDate && etfQuote.tradeDate !== day) {
      const note = `今日非交易日（報價日期 ${etfQuote.tradeDate}），不交易`;
      if (slot.kind === "tick") {
        // 剛開盤幾秒 MIS 可能還是前一日資料：09:15 前只略過這一格，之後才記為休市
        if (!canDecideHoliday(now)) return { status: "skipped", reason: `報價日期 ${etfQuote.tradeDate} 還不是今天（剛開盤），這一格略過`, slot: slot.id };
        await writeSimTick(nextTickSummary(tickPrev, { day, now, slot, note, tradeCount: 0, holiday: true }));
      } else if (state) {
        markSlotDone(state, day, slot.id);
        state.lastRun = { at: now.toISOString(), slot: slot.id, day, note };
        await writeSimState(state);
      }
      doneMemo.add(memoKey);
      return { status: "skipped", reason: note, slot: slot.id };
    }
    if (slot.kind === "tick") {
      if (!state) return { status: "skipped", reason: "尚未建倉", slot: slot.id };
      const res = await runAggressiveTick(state, { now, day, slot, index, tickPrev });
      doneMemo.add(memoKey);
      return res;
    }
    if (!state) state = newSimState(now, { etf: etfQuote.price, index, lev: levPrice, ...(levPrice != null ? { levFromDay: day } : {}) });
    else ensureLevBase(state, levPrice, day); // 舊資料沒有 00631L 基準價：從第一次抓得到那天起算
    const at = now.toISOString();

    // 這一輪要封存的交易（含未成交）、決策說明、評等快照、盤口。
    const archived: SimArchivedTrade[] = [];
    const snaps = new Map<string, SimRatingSnapshot>();
    let depthUsed: (sym: string) => SimDepth | null = () => null;
    const decisionCands: SimDecisionItem[] = [];
    const decisionHolds: SimDecisionItem[] = [];
    let orderCount = 0;
    const archive = (ts: SimTrade[], extra: Partial<SimArchivedTrade> = {}) => {
      for (const t of ts) archived.push({ ...t, rating: snaps.get(t.symbol) ?? null, depth: depthUsed(t.symbol), ...extra });
    };

    // 封存上線前已在 state 裡的交易（2026-10-06 第一天的 6 筆）補進封存一次（沒有決策快照）。
    if (!state.archiveBackfilled) {
      archived.push(...[...state.trades].reverse().map((t) => ({ ...t, rating: null, depth: null })));
      state.archiveBackfilled = true;
    }

    // 前一天沒結算到的盤後委託：不再成交（收盤價已不是當天的），記為未成交後取消。
    for (const p of (state.pending ?? []).filter((x) => x.day !== day)) {
      const t = recordRejected(state, pendingToOrder(p), "未成交：錯過當天 14:30 結算（系統當天沒有執行到結算時點），委託取消", {
        at: fixedFillAt(p.day),
        day: p.day,
        slot: p.slot,
      });
      archived.push({ ...t, rating: p.rating ?? null, depth: null, decidedAt: p.decidedAt });
    }
    state.pending = (state.pending ?? []).filter((x) => x.day === day);

    let note: string;
    let prices = new Map<string, number>();
    let writeReview = false;
    if (slot.kind === "fixed-settle") {
      // 14:35 起：以當日收盤價結算 13:35 那輪的盤後定價委託，成交時間記 14:30。
      const pend = state.pending;
      state.pending = [];
      const symbols = [...new Set([...pend.map((x) => x.symbol), ...state.holdings.map((h) => h.symbol)])];
      const [depth, quotes] = await Promise.all([
        getSimDepth(symbols),
        getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => symbols.map(() => null)),
      ]);
      // 延遲備援報價（Yahoo）不拿來成交（quote.ts liveQuoteOnly）
      const quoteOf = new Map(symbols.map((sym, i) => [sym, liveQuoteOnly(quotes[i])]));
      const depthOf = todayDepth(depth, day);
      depthUsed = depthOf;
      const res = executeSimOrders(state, pend.map(pendingToOrder), {
        mode: "fixed",
        depthOf,
        fallbackOf: (sym) => ({ price: quoteOf.get(sym)?.price ?? 0, changePercent: quoteOf.get(sym)?.changePercent ?? 0 }),
        ctx: { at: fixedFillAt(day), day, slot: slot.id, index },
      });
      for (const sym of symbols) {
        const close = depthOf(sym)?.last ?? quoteOf.get(sym)?.price;
        if (close && close > 0) prices.set(sym, close);
      }
      await refreshStops(state, prices, new Map(state.holdings.filter((h) => !res.filled.some((t) => t.symbol === h.symbol)).map((h) => [h.symbol, h.stopPrice])));
      for (const p of pend) if (p.rating) snaps.set(p.symbol, p.rating);
      const decidedAt = new Map(pend.map((p) => [p.symbol, p.decidedAt]));
      for (const t of [...res.filled, ...res.rejected]) archive([t], { decidedAt: decidedAt.get(t.symbol) });
      for (const t of [...res.filled, ...res.rejected])
        decisionHolds.push({
          symbol: t.symbol,
          name: t.name,
          label: t.ratingLabel,
          action: `盤後定價${t.side === "buy" ? "買進" : "賣出"}結算`,
          why: t.status === "rejected" ? (t.rejectReason ?? "未成交") : `成交 ${t.shares} 股 @ ${t.price}（${t.basis ?? ""}）`,
        });
      orderCount = pend.length;
      note = `${slot.label}：盤後委託 ${pend.length} 筆，成交 ${res.filled.length} 筆、未成交 ${res.rejected.length} 筆（成交時間 ${SIM_FIXED_FILL_TIME}）`;
      writeReview = true;
    } else {
      // 買進候選＝今日建議名單（程式依本站綜合評等選出、已有凍結時段穩定機制），只取台股、評等即時重讀。
      const brief = await getActionBrief().catch(() => null);
      const pickSymbols = (brief?.picks ?? []).filter((x) => x.code === "buy").map((x) => x.symbol.toUpperCase());
      const heldSymbols = state.holdings.map((h) => h.symbol);
      const symbols = [...new Set([...heldSymbols, ...pickSymbols])];
      const quotes = await getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => symbols.map(() => null));
      const quoteOf = new Map(symbols.map((sym, i) => [sym, liveQuoteOnly(quotes[i])]));

      const held: HeldReview[] = [];
      for (const h of state.holdings) {
        const q = quoteOf.get(h.symbol);
        const r = await reviewHolding(h, q?.price ?? 0, q?.changePercent ?? 0);
        if (r) {
          held.push(r.review);
          h.lastLabel = r.review.rating.holdingLabel;
          snaps.set(h.symbol, ratingSnapshot(r.rated, r.review.rating.holdingLabel));
        } else decisionHolds.push({ symbol: h.symbol, name: h.name, label: h.lastLabel ?? "—", action: "—", why: "這個時點讀不到評等，不動作" });
      }
      const candidates: BuyCandidate[] = [];
      for (const sym of pickSymbols) {
        if (heldSymbols.includes(sym)) continue;
        const rated = await getStockRating(sym, undefined, "sim-portfolio").catch(() => null);
        if (!rated || rated.market !== "TW") {
          decisionCands.push({ symbol: sym, name: rated?.name ?? sym, label: "—", action: "—", why: rated ? "不是台股" : "讀不到評等" });
          continue;
        }
        snaps.set(sym, ratingSnapshot(rated));
        const q = quoteOf.get(sym);
        candidates.push({ symbol: sym, name: rated.name, price: q?.price && q.price > 0 ? q.price : rated.price, changePercent: q?.changePercent ?? 0, rating: rated.rating });
      }

      prices = new Map<string, number>();
      for (const r of held) prices.set(r.symbol, r.price);
      for (const c of candidates) prices.set(c.symbol, c.price);
      const changeOf = new Map<string, number>([...held.map((r) => [r.symbol, r.changePercent] as const), ...candidates.map((c) => [c.symbol, c.changePercent] as const)]);
      const explain: SimPlanExplain = new Map();
      const orders = planSimOrders({ state, day, held, candidates, prices, explain, mode: "focus" });
      orderCount = orders.length;
      const fillNote = new Map<string, string>();
      const tail = brief ? "" : "（今日建議名單暫時抓不到，只檢視持股）";
      if (slot.kind === "fixed-decide") {
        // 13:35～14:29：盤後定價／盤後零股委託，14:35 那輪以收盤價結算。
        state.pending = toPendingOrders(orders, { day, at, slot: slot.id }).map((p) => ({ ...p, rating: snaps.get(p.symbol) ?? null }));
        for (const o of orders) fillNote.set(o.symbol, `盤後定價委託 ${o.shares} 股，${SIM_FIXED_FILL_TIME} 以收盤價成交`);
        note = `${slot.label}：檢視持股 ${held.length} 檔、候選 ${candidates.length} 檔，盤後定價委託 ${orders.length} 筆（${SIM_FIXED_FILL_TIME} 以收盤價成交）${tail}`;
      } else {
        const depth = orders.length > 0 ? await getSimDepth([...new Set(orders.map((o) => o.symbol))]) : new Map<string, SimDepth>();
        depthUsed = todayDepth(depth, day);
        const res = executeSimOrders(state, orders, {
          mode: "continuous",
          depthOf: depthUsed,
          fallbackOf: (sym) => ({ price: prices.get(sym) ?? 0, changePercent: changeOf.get(sym) ?? 0 }),
          ctx: { at, day, slot: slot.id, index },
        });
        archive([...res.filled, ...res.rejected]);
        for (const t of [...res.filled, ...res.rejected])
          fillNote.set(t.symbol, t.status === "rejected" ? (t.rejectReason ?? "未成交") : `成交 ${t.shares} 股 @ ${t.price}（${t.basis ?? ""}）`);
        note = `${slot.label}：檢視持股 ${held.length} 檔、候選 ${candidates.length} 檔，成交 ${res.filled.length} 筆、未成交 ${res.rejected.length} 筆${tail}`;
      }
      const actionOf = (sym: string) => {
        const o = orders.find((x) => x.symbol === sym);
        if (!o) return "—";
        const verb = o.side === "sell" ? (o.reduce ? "減碼" : "賣出") : o.add ? "加碼" : "買進";
        return slot.kind === "fixed-decide" ? `盤後委託${verb}` : verb;
      };
      const withFill = (sym: string, base: string | undefined) => [base ?? "—", fillNote.get(sym)].filter(Boolean).join("；");
      for (const r of held) {
        const h = state.holdings.find((x) => x.symbol === r.symbol) ?? { name: r.symbol };
        decisionHolds.push({ symbol: r.symbol, name: h.name, label: r.rating?.holdingLabel ?? "—", action: actionOf(r.symbol), why: withFill(r.symbol, explain.get(`h:${r.symbol}`)) });
      }
      for (const c of candidates)
        decisionCands.push({ symbol: c.symbol, name: c.name, label: c.rating.label, action: actionOf(c.symbol), why: withFill(c.symbol, explain.get(`c:${c.symbol}`)) });
      await refreshStops(state, prices, new Map(held.map((r) => [r.symbol, r.newStop])), candidates);
    }

    const perf = computePerformance(state, { prices, etf: etfQuote.price, index, lev: levPrice }, day);
    upsertNavPoint(state, { day, nav: perf.nav, cash: state.cash, etf: etfQuote.price, lev: levPrice, index });
    markSlotDone(state, day, slot.id);
    state.lastRun = { at, slot: slot.id, day, note };
    if (writeReview) {
      const review = await writeSimReview(state, perf, prices, day, now);
      state.reviews = [review, ...state.reviews.filter((r) => r.day !== day)].slice(0, SIM_MAX_REVIEWS);
    }
    await writeSimState(state);
    doneMemo.add(memoKey);
    // 重點時點也記進連續檢查摘要（同一格不再重跑 tick）
    if (slot.kind === "continuous") await writeSimTick(nextTickSummary(tickPrev, { day, now, slot, note, tradeCount: 0 })).catch(() => undefined);
    await appendSimArchive({
      trades: archived,
      decision: {
        at,
        day,
        slot: slot.id,
        kind: slot.kind,
        note,
        cash: state.cash,
        nav: perf.nav,
        candidates: decisionCands,
        holdings: decisionHolds,
        orders: orderCount,
        filled: archived.filter((t) => t.status !== "rejected").length,
        rejected: archived.filter((t) => t.status === "rejected").length,
      },
      daily: {
        day,
        at,
        nav: perf.nav,
        cash: state.cash,
        etf: etfQuote.price,
        lev: levPrice,
        index,
        holdings: state.holdings.map((h) => {
          const price = prices.get(h.symbol) ?? h.lastPrice ?? h.avgCost;
          const marketValue = Math.round(price * h.shares);
          return { symbol: h.symbol, name: h.name, shares: h.shares, avgCost: h.avgCost, price, marketValue, pnl: marketValue - sellFee(price, h.shares) - h.invested, stopPrice: h.stopPrice, label: h.lastLabel ?? null };
        }),
      },
    });
    return { status: "done", slot: slot.id, nav: perf.nav, reason: note };
  } catch (err) {
    console.error("[sim-portfolio] 執行失敗：", err);
    return { status: "failed", reason: err instanceof Error ? err.message : String(err), slot: slot.id };
  } finally {
    await releaseSimLock();
  }
}
