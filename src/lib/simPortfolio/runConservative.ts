import { getChart, getIndices, getQuote, getQuotesBatch } from "@/lib/data";
import { liveQuoteOnly } from "@/lib/data/quote";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import type { Candle, Quote } from "@/lib/data/types";
import { getTwChipsHistory } from "@/lib/data/chipsHistory";
import { ensureTwUniverseWarm } from "@/lib/data/universe";
import { resolveTwExchange } from "@/lib/data/symbols";
import { getUncappedActionList } from "@/lib/ai/actionBrief";
import { getStockRating } from "@/lib/ai/stockRating";
import { ratingConfidence } from "@/lib/ai/siteRating";
import { getTaiexCandlesLong } from "@/lib/ai/learning/regimeData";
import { getSimDepth } from "./depth";
import { SIM_PROFILES, type ConsParams, type ConsProfileId } from "./profiles";
import { consParamsOf } from "./proposal";
import {
  canDecideHoliday,
  computePerformance,
  dropRepeatRejected,
  ensureLevBase,
  executeSimOrders,
  markSlotDone,
  newSimState,
  nextTickSummary,
  rejectedKeys,
  SIM_BENCHMARK_ETF,
  SIM_LEVERAGED_ETF,
  upsertNavPoint,
  type SimDepth,
  type SimPlanExplain,
  type SimSlotDef,
} from "./rules";
import {
  atr,
  drop52wVeto,
  emptyConsState,
  instDivergenceVeto,
  isHedgeSymbol,
  marketGate,
  marketState,
  planConservative,
  rankByNearHigh,
  type ConsCandidate,
  type ConsHeld,
  type ConsState,
} from "./rulesConservative";
import { dailyCandles, pickSimRun, simMemoKey, simSlotIsDone, todayDepth, type SimRunResult } from "./run";
import { acquireSimLock, readSimState, readSimTick, releaseSimLock, simStoreEnabled, writeSimState, writeSimTick } from "./store";
import type { SimPremarketPlan, SimState } from "./types";

/**
 * 保守派 AI 模擬組合的執行（有 I/O）。跟積極派（run.ts）同一個排程（/api/cron/warm-cache 每 5 分鐘）、同樣的時點（rules.ts SIM_SLOTS／simTickAt）：
 * 08:30 盤前名單（不成交）；09:00～13:25 每 10 分鐘連續檢查（停損、保護線、停利紀律、掛價買進；當天第一次執行時跑每日規則）；
 * 09:30、11:00、12:30 重點時點完整執行（含加碼、決策紀錄；12:30 掛價沒碰到用現價買）；14:35 起只記收盤淨值（保守派沒有盤後委託、不寫 AI 檢討）。
 * 規則全在 rulesConservative.ts（純函式）；成交判斷、費用、績效用 rules.ts 同一套。
 *
 * 省 Redis（Upstash 免費額度已超標）：狀態一個 key；決策只留最近一次（state.lastDecision），不寫積極派那套逐月封存；
 * 評等讀 10 分鐘快取、不記評等紀錄；法人歷史（否決條件 R4）只查「這個時點可能真的會買」的前幾檔。
 */

const doneMemo = new Set<string>();
const TAIEX_SYMBOL = "TAIEX";
/** 最後一個重點時點（掛價沒碰到就用現價買） */
const LAST_BUY_SLOT = "1230";
/** R4 法人歷史查詢的時間上限（冷快取時證交所一天 1～3 秒；逾時＝不否決） */
const INST_HISTORY_DEADLINE_MS = 4000;

function raceBudget<T>(p: Promise<T>, fallback: T, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p.catch(() => fallback), new Promise<T>((r) => (t = setTimeout(() => r(fallback), ms)))]).finally(() => clearTimeout(t));
}

function isoWeek(date: string): string {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
  const y = t.getUTCFullYear();
  return `${y}-${Math.floor((t.getTime() - Date.UTC(y, 0, 4)) / 86_400_000 / 7)}`;
}

const dayOf = (c: Candle) => c.time.slice(0, 10);

export async function runConservativePortfolio(opts: { now?: Date; slot?: SimSlotDef | null; profile?: ConsProfileId } = {}): Promise<SimRunResult> {
  if (!simStoreEnabled) return { status: "disabled", reason: "沒有 Redis" };
  const profile: ConsProfileId = opts.profile ?? "conservative";
  const label = SIM_PROFILES[profile].label;
  const now = opts.now ?? new Date();
  const pick = await pickSimRun(profile, now, doneMemo, opts.slot);
  if ("skip" in pick) return pick.skip;
  const { slot, first } = pick;
  const day = taipeiDayKey(now);
  const memoKey = simMemoKey(profile, day, slot);
  // Muse 提案：要先有提案（提案 API 會建立狀態）才跑
  if (profile === "muse" && !first?.proposal) {
    // 同一個執行個體這個時點不再重讀（提案送出後由下一個時點或其他執行個體接手；省資料庫指令）
    doneMemo.add(memoKey);
    return { status: "skipped", reason: "還沒有 Muse 提案", slot: slot.id };
  }
  // 還沒建倉時只有重點時點建倉（盤前、連續檢查、結算都不建倉；對照組起點＝第一次重點時點的盤中價格）
  if ((!first || (profile === "muse" && first.nav.length === 0 && first.trades.length === 0)) && slot.kind !== "continuous") return { status: "skipped", reason: `${label}尚未建倉（從下一個重點時點開始）`, slot: slot.id };
  if (!(await acquireSimLock(profile))) return { status: "skipped", reason: "另一個執行中", slot: slot.id };
  try {
    let state = await readSimState(profile);
    const tickPrev = slot.kind === "tick" || slot.kind === "continuous" ? await readSimTick(profile) : null;
    if (simSlotIsDone(slot, day, state, tickPrev)) {
      doneMemo.add(memoKey);
      return { status: "skipped", reason: "這個時點已執行過", slot: slot.id };
    }
    if (slot.kind === "premarket") {
      if (!state) return { status: "skipped", reason: `${label}尚未建倉`, slot: slot.id };
      const note = await runConsPremarket(state, { day, at: now.toISOString(), slot, params: consParamsOf(state, profile) });
      markSlotDone(state, day, slot.id);
      state.lastRun = { at: now.toISOString(), slot: slot.id, day, note };
      await writeSimState(state, profile);
      doneMemo.add(memoKey);
      return { status: "done", slot: slot.id, reason: note };
    }
    const [etfQuote, levQuote, indices] = await Promise.all([
      getQuote(SIM_BENCHMARK_ETF, "TW").then(liveQuoteOnly).catch(() => null),
      getQuote(SIM_LEVERAGED_ETF, "TW").then(liveQuoteOnly).catch(() => null),
      getIndices().catch(() => []),
    ]);
    const levPrice = levQuote && levQuote.price > 0 ? levQuote.price : null;
    if (!etfQuote) return { status: "failed", reason: "抓不到 0050 報價（下一次預熱再試）", slot: slot.id };
    const index = indices.find((i) => i.symbol === TAIEX_SYMBOL)?.price ?? null;
    if (etfQuote.tradeDate && etfQuote.tradeDate !== day) {
      const note = `今日非交易日（報價日期 ${etfQuote.tradeDate}），不交易`;
      if (slot.kind === "tick") {
        if (!canDecideHoliday(now)) return { status: "skipped", reason: `報價日期 ${etfQuote.tradeDate} 還不是今天（剛開盤），這一格略過`, slot: slot.id };
        await writeSimTick(nextTickSummary(tickPrev, { day, now, slot, note, tradeCount: 0, holiday: true }), profile);
      } else if (state) {
        markSlotDone(state, day, slot.id);
        state.lastRun = { at: now.toISOString(), slot: slot.id, day, note };
        await writeSimState(state, profile);
      }
      doneMemo.add(memoKey);
      return { status: "skipped", reason: note, slot: slot.id };
    }
    if (!state) state = { ...newSimState(now, { etf: etfQuote.price, index, lev: levPrice, ...(levPrice != null ? { levFromDay: day } : {}) }), cons: emptyConsState() };
    else if (state.nav.length === 0 && state.trades.length === 0) {
      // 提案剛建立、還沒跑過：對照組起點與起跑日改成第一次實際執行的這一刻
      const fresh = newSimState(now, { etf: etfQuote.price, index, lev: levPrice, ...(levPrice != null ? { levFromDay: day } : {}) });
      state = { ...state, startDay: fresh.startDay, startAt: fresh.startAt, base: fresh.base };
    } else ensureLevBase(state, levPrice, day);
    const cons = state.cons ?? emptyConsState();
    const params = consParamsOf(state, profile);
    const at = now.toISOString();
    let note: string;
    const prices = new Map<string, number>();

    if (slot.kind === "tick") {
      // 連續檢查：沒有成交、也沒跑到每日規則時只寫連續檢查摘要，不寫 state
      const res = await runContinuous(state, cons, { day, at, slot, index, params, mode: "tick" });
      if (res.changed) {
        state.lastRun = { at, slot: slot.id, day, note: res.note };
        await writeSimState(state, profile);
      }
      await writeSimTick(nextTickSummary(tickPrev, { day, now, slot, note: res.note, tradeCount: res.tradeCount }), profile);
      doneMemo.add(memoKey);
      return { status: "done", slot: slot.id, reason: res.note };
    }
    if (slot.kind !== "continuous") {
      // 14:35 起：只記收盤淨值
      const syms = state.holdings.map((h) => h.symbol);
      const qs = await getQuotesBatch(syms.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => syms.map(() => null));
      syms.forEach((s, i) => {
        const q = liveQuoteOnly(qs[i]);
        if (q && q.price > 0) prices.set(s, q.price);
      });
      for (const h of state.holdings) if (prices.has(h.symbol)) h.lastPrice = prices.get(h.symbol);
      note = `${slot.label}：記收盤淨值（${label}沒有盤後委託）`;
    } else {
      const res = await runContinuous(state, cons, { day, at, slot, index, params, mode: "focus" });
      note = res.note;
      for (const [k, v] of res.prices) prices.set(k, v);
    }

    for (const h of state.holdings) if (!prices.has(h.symbol) && h.lastPrice) prices.set(h.symbol, h.lastPrice);
    const perf = computePerformance(state, { prices, etf: etfQuote.price, index, lev: levPrice }, day);
    upsertNavPoint(state, { day, nav: perf.nav, cash: state.cash, etf: etfQuote.price, lev: levPrice, index });
    markSlotDone(state, day, slot.id);
    state.lastRun = { at, slot: slot.id, day, note };
    await writeSimState(state, profile);
    doneMemo.add(memoKey);
    if (slot.kind === "continuous") await writeSimTick(nextTickSummary(tickPrev, { day, now, slot, note, tradeCount: 0 }), profile).catch(() => undefined);
    return { status: "done", slot: slot.id, nav: perf.nav, reason: note };
  } catch (err) {
    console.error(`[sim-portfolio:${profile}] 執行失敗：`, err);
    return { status: "failed", reason: err instanceof Error ? err.message : String(err), slot: slot.id };
  } finally {
    await releaseSimLock(profile);
  }
}

interface ConsGathered {
  market: ReturnType<typeof marketState>;
  tradingDates: string[];
  weekEnded: boolean;
  listOk: boolean;
  held: ConsHeld[];
  ranked: Array<ConsCandidate & { near: number | null; candles: Candle[] }>;
  prices: Map<string, number>;
  quoteOf: Map<string, Quote | null>;
}

/**
 * 組持股與候選資料（重點時點、連續檢查、盤前共用）。會修改 state（持股的 lastLabel）。
 * mode "tick"：持股不讀評等與日K（加碼只在重點時點；最高價用 meta.peak＋今天盤中最高，下一個重點時點再用日K校正），
 * 沒空位、大盤閘門不買或現金不足時不抓候選（省評等與一年日K）。
 */
async function gatherCons(state: SimState, ctx: { day: string; params: ConsParams; mode: "focus" | "tick" | "premarket" }): Promise<ConsGathered> {
  const { day, params: P, mode } = ctx;
  const taiex = (await getTaiexCandlesLong().catch(() => [] as Candle[])).filter((c) => dayOf(c) < day);
  const market = marketState(taiex.map((c) => c.close));
  const tradingDates = taiex.map(dayOf);
  const lastDate = tradingDates[tradingDates.length - 1];
  const weekEnded = !!lastDate && isoWeek(lastDate) !== isoWeek(day);

  const stockHeld = state.holdings.filter((h) => !isHedgeSymbol(h.symbol)).length;
  const wantCandidates = mode !== "tick" || (stockHeld < P.maxPositions && state.cash >= P.minTradeAmount && !marketGate(market, P).noBuy);
  const listRes = await getUncappedActionList();
  const list = (listRes?.list ?? []).slice(0, P.candidateCount);
  const inList = new Set(list.map((x) => x.symbol.toUpperCase()));
  const heldSyms = state.holdings.map((h) => h.symbol);
  const candList = wantCandidates ? list : [];
  const symbols = [...new Set([...heldSyms, ...candList.map((x) => x.symbol.toUpperCase()), P.inverseEtf, P.leverEtf])];
  const quotes = await getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => symbols.map(() => null));
  // 盤前不成交，報價只當參考價（前一日收盤），不用過濾延遲備援
  const quoteOf = new Map<string, Quote | null>(symbols.map((s, i) => [s, mode === "premarket" ? (quotes[i] ?? null) : liveQuoteOnly(quotes[i])]));
  const prices = new Map<string, number>();
  for (const [s, q] of quoteOf) if (q && q.price > 0) prices.set(s, q.price);

  // 持股
  const held: ConsHeld[] = [];
  for (const h of state.holdings) {
    if (isHedgeSymbol(h.symbol)) continue;
    const q = quoteOf.get(h.symbol);
    if (mode === "tick") {
      held.push({ symbol: h.symbol, price: q?.price ?? 0, high: q?.high && q.high > 0 ? q.high : null, canAdd: false, inList: inList.has(h.symbol) });
      continue;
    }
    const candles = await dailyCandles(h.symbol);
    const since = candles.filter((c) => dayOf(c) >= h.buyDay);
    const high = Math.max(q?.high ?? 0, ...since.map((c) => c.high), 0) || null;
    const rated = await getStockRating(h.symbol, "TW").catch(() => null);
    if (rated) h.lastLabel = rated.rating.holdingLabel;
    held.push({ symbol: h.symbol, price: q?.price || (mode === "premarket" ? (h.lastPrice ?? 0) : 0), high, canAdd: rated?.rating.holdingCode === "add", inList: inList.has(h.symbol) });
  }

  // 候選（不含已持有）：評等、日K（一年高點、ATR、前一日高低）
  const weakR2 = market?.r60 != null && market.r60 < 0;
  const raw: ConsGathered["ranked"] = [];
  for (const item of candList) {
    const sym = item.symbol.toUpperCase();
    if (heldSyms.includes(sym)) continue;
    const rated = await getStockRating(sym, "TW").catch(() => null);
    if (!rated || rated.market !== "TW" || rated.rating.code !== "buy") continue;
    const chart = await getChart(sym, "1y", "TW").catch(() => null);
    const done = (chart?.candles ?? []).filter((c) => dayOf(c) < day);
    const prev = done[done.length - 1];
    const q = quoteOf.get(sym);
    const price = q?.price && q.price > 0 ? q.price : rated.price;
    const high52 = done.length ? Math.max(...done.slice(-250).map((c) => c.high), q?.high ?? 0) : null;
    let veto: string | null = null;
    if (weakR2 && ratingConfidence(rated.rating)?.level !== "高") veto = `加權指數 60 日報酬 ${market!.r60!.toFixed(1)}% 為負，只買把握程度高（連續 3 天建議買進）的`;
    else if (drop52wVeto(price, high52, P)) veto = `現價比一年高點 ${high52} 低超過 ${P.drop52wPct}%`;
    raw.push({
      symbol: sym,
      name: rated.name,
      price,
      ratingLabel: rated.rating.label,
      reason: rated.rating.reason,
      confHigh: ratingConfidence(rated.rating)?.level === "高",
      veto,
      prevLow: prev?.low ?? null,
      prevClose: prev?.close ?? q?.prevClose ?? null,
      open: mode === "premarket" ? null : (q?.open ?? null),
      atr: atr(done),
      near: high52 ? price / high52 : null,
      candles: done,
    });
    if (!prices.has(sym) && price > 0) prices.set(sym, price);
  }
  const ranked = rankByNearHigh(raw, (x) => x.near);

  // R4（法人買、股價跌）：只查排在前面、這個時點可能真的會買的幾檔（省證交所請求）
  const room = P.maxPositions - stockHeld;
  const toCheck = ranked.filter((c) => !c.veto).slice(0, Math.max(0, room) + 2);
  if (toCheck.length > 0) {
    await raceBudget(ensureTwUniverseWarm(), undefined, 3000);
    await Promise.all(
      toCheck.map(async (c) => {
        const ex = resolveTwExchange(c.symbol);
        const exchange = ex === "TWSE" ? "TWSE" : ex === "TPEx" ? "TPEX" : undefined;
        if (!exchange || c.candles.length < P.instLookback + 1) return;
        const dates = c.candles.slice(-P.instLookback).map(dayOf);
        const days = await raceBudget(getTwChipsHistory(c.symbol, exchange, dates, INST_HISTORY_DEADLINE_MS), [], INST_HISTORY_DEADLINE_MS + 500);
        if (days.length < P.instLookback || days.some((d) => d.foreignNet == null)) return;
        const net = days.map((d) => (d.foreignNet ?? 0) + (d.trustNet ?? 0) + (d.dealerNet ?? 0));
        const cs = c.candles;
        const ret10 = (cs[cs.length - 1].close / cs[cs.length - 1 - P.instLookback].close - 1) * 100;
        if (instDivergenceVeto(net, ret10, P)) c.veto = `近 ${P.instLookback} 日法人多數買超、股價卻跌 ${Math.abs(ret10).toFixed(1)}%（法人買股價跌，暫不買）`;
      })
    );
  }
  return { market, tradingDates, weekEnded, listOk: !!listRes, held, ranked, prices, quoteOf };
}

const toPlanCandidate = (c: ConsGathered["ranked"][number]): ConsCandidate => ({
  symbol: c.symbol, name: c.name, price: c.price, ratingLabel: c.ratingLabel, reason: c.reason, confHigh: c.confHigh,
  veto: c.veto, prevLow: c.prevLow, prevClose: c.prevClose, open: c.open, atr: c.atr,
});

/**
 * 盤前名單（08:30）：用前一日收盤試算，候選的價格當成「掛價（前一日低點）碰到」來算會買幾檔、多少錢；每日規則（期限、急跌）也預跑一次給預覽，
 * 但 cons 不存（09:00 那次連續檢查才真的跑）。會寫 state.premarket，不成交。回傳摘要。
 */
async function runConsPremarket(state: SimState, ctx: { day: string; at: string; slot: SimSlotDef; params: ConsParams }): Promise<string> {
  const { day, params: P } = ctx;
  const cons = state.cons ?? emptyConsState();
  const g = await gatherCons(state, { day, params: P, mode: "premarket" });
  const explain: SimPlanExplain = new Map();
  const plan = planConservative({
    state,
    cons,
    day,
    lastSlot: false,
    held: g.held,
    candidates: g.ranked.map((c) => ({ ...toPlanCandidate(c), price: c.prevLow ?? c.price })),
    prices: new Map([...g.prices, ...g.ranked.map((c) => [c.symbol, c.prevLow ?? c.price] as const)]),
    market: g.market,
    tradingDates: g.tradingDates,
    weekEnded: g.weekEnded,
    explain,
    params: P,
  });
  const premarket: SimPremarketPlan = {
    day,
    at: ctx.at,
    note: "",
    buys: plan.orders
      .filter((o) => o.side === "buy")
      .map((o) => {
        const c = g.ranked.find((x) => x.symbol === o.symbol);
        const why = c?.prevLow != null ? `掛前一日低點 ${c.prevLow} 買（開盤比前一日收盤跌 ${P.openDropPct}% 以上直接買；12:30 仍沒碰到用當時價格買）` : o.reason;
        return { symbol: o.symbol, name: o.name, shares: o.shares, price: o.price, amount: Math.round(o.price * o.shares), why };
      }),
    sells: plan.orders.filter((o) => o.side === "sell").map((o) => ({ symbol: o.symbol, name: o.name, shares: o.shares, price: o.price, why: `${o.reason}（以前一日收盤價試算，開盤後即時確認）` })),
    candidates: g.ranked.filter((c) => !plan.orders.some((o) => o.symbol === c.symbol)).map((c) => ({ symbol: c.symbol, name: c.name, why: explain.get(`c:${c.symbol}`) ?? "—" })),
    holdings: state.holdings.map((h) => ({ symbol: h.symbol, name: h.name, shares: h.shares, stopPrice: h.stopPrice, why: h.stopPrice != null ? `盤中跌破停損 ${h.stopPrice} 就賣（連續檢查即時執行）` : isHedgeSymbol(h.symbol) ? "避險／槓桿 ETF，大盤條件消失就賣" : "沒有停損價" })),
  };
  premarket.note = `${ctx.slot.label}：預計掛單買進 ${premarket.buys.length} 檔、預計賣出 ${premarket.sells.length} 檔（參考前一日收盤，09:00 開盤後才成交）${plan.notes.length ? `；${plan.notes.join("；")}` : ""}${g.listOk ? "" : "（AI 建議清單暫時抓不到）"}`;
  state.premarket = premarket;
  return premarket.note;
}

/**
 * 盤中執行（重點時點 mode "focus"、連續檢查 mode "tick"）：組資料 → planConservative → 撮合 → 更新停損與期限資料。會修改 state。
 * `changed`＝需要寫回 state（有成交、新的未成交，或今天第一次跑每日規則）；連續檢查沒有變動時不寫。
 */
async function runContinuous(
  state: SimState,
  cons: ConsState,
  ctx: { day: string; at: string; slot: SimSlotDef; index: number | null; params: ConsParams; mode: "focus" | "tick" }
): Promise<{ note: string; prices: Map<string, number>; changed: boolean; tradeCount: number }> {
  const { day, params: P, mode } = ctx;
  const g = await gatherCons(state, { day, params: P, mode });
  const { prices, quoteOf, ranked } = g;
  const dailyRan = cons.dailyDay !== day;

  const explain: SimPlanExplain = new Map();
  const plan = planConservative({
    state,
    cons,
    day,
    lastSlot: ctx.slot.kind === "continuous" && ctx.slot.id === LAST_BUY_SLOT,
    held: g.held,
    candidates: ranked.map(toPlanCandidate),
    prices,
    market: g.market,
    tradingDates: g.tradingDates,
    weekEnded: g.weekEnded,
    explain,
    params: P,
    focus: mode === "focus",
  });
  state.cons = plan.cons;

  let fillNote = "";
  let tradeCount = 0;
  if (plan.orders.length > 0) {
    const seen = rejectedKeys(state, day);
    const depth = await getSimDepth([...new Set(plan.orders.map((o) => o.symbol))]).catch(() => new Map<string, SimDepth>());
    const depthOf = todayDepth(depth, day);
    const res = executeSimOrders(state, plan.orders, {
      mode: "continuous",
      depthOf,
      fallbackOf: (sym) => ({ price: prices.get(sym) ?? 0, changePercent: quoteOf.get(sym)?.changePercent ?? 0 }),
      ctx: { at: ctx.at, day, slot: ctx.slot.id, index: ctx.index },
    });
    // 連續檢查每 10 分鐘重試：同一檔同方向未成交一天只記第一次
    const rejected = mode === "tick" ? dropRepeatRejected(state, res.rejected, seen) : res.rejected;
    tradeCount = res.filled.length + rejected.length;
    for (const t of res.filled) {
      if (t.side !== "buy") continue;
      const h = state.holdings.find((x) => x.symbol === t.symbol);
      if (!h) continue;
      if (isHedgeSymbol(t.symbol)) {
        h.stopPrice = null;
        continue;
      }
      if (h.buyDay === day && !state.cons.meta[t.symbol]) {
        // 停損以成交價重算（plan 用的是下單時參考價）
        const a = ranked.find((c) => c.symbol === t.symbol)?.atr ?? null;
        h.stopPrice = a != null ? Math.round((t.price - P.atrMultiple * a) * 100) / 100 : (plan.stopFor.get(t.symbol) ?? null);
        state.cons.meta[t.symbol] = { peak: t.price, segStart: day, expiryLen: P.expiryDays, graceFrom: null };
      }
    }
    for (const t of res.filled) if (t.price > 0) prices.set(t.symbol, t.price);
    fillNote = `，成交 ${res.filled.length} 筆、未成交 ${rejected.length} 筆`;
    for (const t of rejected) explain.set(`${t.side === "buy" ? "c" : "h"}:${t.symbol}`, t.rejectReason ?? "未成交");
  }
  for (const h of state.holdings) {
    const p = prices.get(h.symbol);
    if (p && p > 0) h.lastPrice = p;
  }
  if (mode === "focus")
    state.lastDecision = {
      at: ctx.at,
      slot: ctx.slot.id,
      notes: plan.notes,
      candidates: ranked.map((c) => ({ symbol: c.symbol, name: c.name, why: explain.get(`c:${c.symbol}`) ?? "—" })),
      holdings: state.holdings.map((h) => ({ symbol: h.symbol, name: h.name, why: explain.get(`h:${h.symbol}`) ?? "續抱" })),
    };
  const tail = g.listOk ? "" : "（AI 建議清單暫時抓不到，只檢視持股）";
  const changed = mode === "focus" || tradeCount > 0 || dailyRan;
  const note =
    mode === "tick" && plan.orders.length === 0
      ? `${ctx.slot.label}：檢查持股 ${g.held.length} 檔、候選 ${ranked.length} 檔，沒有觸發交易${dailyRan ? "（今天第一次執行，已跑每日規則）" : ""}${tail}`
      : `${ctx.slot.label}：檢視持股 ${g.held.length} 檔、候選 ${ranked.length} 檔，下單 ${plan.orders.length} 筆${fillNote}${tail}`;
  return { note, prices, changed, tradeCount };
}
