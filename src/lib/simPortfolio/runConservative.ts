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
  computePerformance,
  currentSimSlot,
  ensureLevBase,
  executeSimOrders,
  markSlotDone,
  newSimState,
  slotDoneKey,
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
  marketState,
  planConservative,
  rankByNearHigh,
  type ConsCandidate,
  type ConsHeld,
} from "./rulesConservative";
import { dailyCandles, todayDepth, type SimRunResult } from "./run";
import { acquireSimLock, readSimState, releaseSimLock, simStoreEnabled, writeSimState } from "./store";
import type { SimState } from "./types";

/**
 * 保守派 AI 模擬組合的執行（有 I/O）。跟積極派（run.ts）同一個排程（/api/cron/warm-cache 每 5 分鐘）、同樣的時點：
 * 盤中 09:30、11:00、12:30 判斷並立即撮合；14:35 起只記收盤淨值（保守派沒有盤後委託、不寫 AI 檢討）。
 * 規則全在 rulesConservative.ts（純函式）；成交判斷、費用、績效用 rules.ts 同一套。
 *
 * 省 Redis（Upstash 免費額度已超標）：狀態一個 key；決策只留最近一次（state.lastDecision），不寫積極派那套逐月封存；
 * 評等讀 10 分鐘快取、不記評等紀錄；法人歷史（否決條件 R4）只查「這個時點可能真的會買」的前幾檔。
 */

const doneMemo = new Set<string>();
const TAIEX_SYMBOL = "TAIEX";
/** 盤中最後一個下單時點（掛價沒碰到就用現價買） */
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
  const slot = opts.slot ?? currentSimSlot(now);
  if (!slot) return { status: "skipped", reason: "不在執行時點" };
  const day = taipeiDayKey(now);
  const doneKey = slotDoneKey(day, slot.id);
  const memoKey = `${profile}:${doneKey}`;
  if (doneMemo.has(memoKey)) return { status: "skipped", reason: "這個時點已執行過", slot: slot.id };
  const first = await readSimState(profile);
  if (first?.doneSlots.includes(doneKey)) {
    doneMemo.add(memoKey);
    return { status: "skipped", reason: "這個時點已執行過", slot: slot.id };
  }
  // Muse 提案：要先有提案（提案 API 會建立狀態）才跑
  if (profile === "muse" && !first?.proposal) {
    // 同一個執行個體這個時點不再重讀（提案送出後由下一個時點或其他執行個體接手；省資料庫指令）
    doneMemo.add(memoKey);
    return { status: "skipped", reason: "還沒有 Muse 提案", slot: slot.id };
  }
  // 還沒建倉時，結算時點不建倉（從第一個盤中時點開始）
  if ((!first || (profile === "muse" && first.nav.length === 0 && first.trades.length === 0)) && slot.kind !== "continuous") return { status: "skipped", reason: `${label}尚未建倉（從下一個盤中時點開始）`, slot: slot.id };
  if (!(await acquireSimLock(profile))) return { status: "skipped", reason: "另一個執行中", slot: slot.id };
  try {
    let state = await readSimState(profile);
    if (state?.doneSlots.includes(doneKey)) {
      doneMemo.add(memoKey);
      return { status: "skipped", reason: "這個時點已執行過", slot: slot.id };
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
      if (state) {
        markSlotDone(state, day, slot.id);
        state.lastRun = { at: now.toISOString(), slot: slot.id, day, note: `今日非交易日（報價日期 ${etfQuote.tradeDate}），不交易` };
        await writeSimState(state, profile);
      }
      doneMemo.add(memoKey);
      return { status: "skipped", reason: `今日非交易日（報價日期 ${etfQuote.tradeDate}）`, slot: slot.id };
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
      const res = await runContinuous(state, cons, { day, at, slot, index, params });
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
    return { status: "done", slot: slot.id, nav: perf.nav, reason: note };
  } catch (err) {
    console.error(`[sim-portfolio:${profile}] 執行失敗：`, err);
    return { status: "failed", reason: err instanceof Error ? err.message : String(err), slot: slot.id };
  } finally {
    await releaseSimLock(profile);
  }
}

/** 盤中時點：組候選與持股資料 → planConservative → 撮合 → 更新停損與期限資料。會修改 state。 */
async function runContinuous(
  state: SimState,
  cons: NonNullable<SimState["cons"]>,
  ctx: { day: string; at: string; slot: SimSlotDef; index: number | null; params: ConsParams }
): Promise<{ note: string; prices: Map<string, number> }> {
  const { day, params: P } = ctx;
  const taiex = (await getTaiexCandlesLong().catch(() => [] as Candle[])).filter((c) => dayOf(c) < day);
  const market = marketState(taiex.map((c) => c.close));
  const tradingDates = taiex.map(dayOf);
  const lastDate = tradingDates[tradingDates.length - 1];
  const weekEnded = !!lastDate && isoWeek(lastDate) !== isoWeek(day);

  const listRes = await getUncappedActionList();
  const list = (listRes?.list ?? []).slice(0, P.candidateCount);
  const inList = new Set(list.map((x) => x.symbol.toUpperCase()));
  const heldSyms = state.holdings.map((h) => h.symbol);
  const symbols = [...new Set([...heldSyms, ...list.map((x) => x.symbol.toUpperCase()), P.inverseEtf, P.leverEtf])];
  const quotes = await getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => symbols.map(() => null));
  const quoteOf = new Map<string, Quote | null>(symbols.map((s, i) => [s, liveQuoteOnly(quotes[i])]));
  const prices = new Map<string, number>();
  for (const [s, q] of quoteOf) if (q && q.price > 0) prices.set(s, q.price);

  // 持股
  const held: ConsHeld[] = [];
  for (const h of state.holdings) {
    if (isHedgeSymbol(h.symbol)) continue;
    const q = quoteOf.get(h.symbol);
    const candles = await dailyCandles(h.symbol);
    const since = candles.filter((c) => dayOf(c) >= h.buyDay);
    const high = Math.max(q?.high ?? 0, ...since.map((c) => c.high), 0) || null;
    const rated = await getStockRating(h.symbol, "TW").catch(() => null);
    if (rated) h.lastLabel = rated.rating.holdingLabel;
    held.push({ symbol: h.symbol, price: q?.price ?? 0, high, canAdd: rated?.rating.holdingCode === "add", inList: inList.has(h.symbol) });
  }

  // 候選（不含已持有）：評等、日K（一年高點、ATR、前一日高低）
  const weakR2 = market?.r60 != null && market.r60 < 0;
  const raw: Array<ConsCandidate & { near: number | null; candles: Candle[] }> = [];
  for (const item of list) {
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
      open: q?.open ?? null,
      atr: atr(done),
      near: high52 ? price / high52 : null,
      candles: done,
    });
    if (!prices.has(sym) && price > 0) prices.set(sym, price);
  }
  const ranked = rankByNearHigh(raw, (x) => x.near);

  // R4（法人買、股價跌）：只查排在前面、這個時點可能真的會買的幾檔（省證交所請求）
  const room = P.maxPositions - state.holdings.filter((h) => !isHedgeSymbol(h.symbol)).length;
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

  const explain: SimPlanExplain = new Map();
  const plan = planConservative({
    state,
    cons,
    day,
    lastSlot: ctx.slot.id === LAST_BUY_SLOT,
    held,
    candidates: ranked.map((c) => ({
      symbol: c.symbol, name: c.name, price: c.price, ratingLabel: c.ratingLabel, reason: c.reason, confHigh: c.confHigh,
      veto: c.veto, prevLow: c.prevLow, prevClose: c.prevClose, open: c.open, atr: c.atr,
    })),
    prices,
    market,
    tradingDates,
    weekEnded,
    explain,
    params: P,
  });
  state.cons = plan.cons;

  let fillNote = "";
  if (plan.orders.length > 0) {
    const depth = await getSimDepth([...new Set(plan.orders.map((o) => o.symbol))]).catch(() => new Map<string, SimDepth>());
    const depthOf = todayDepth(depth, day);
    const res = executeSimOrders(state, plan.orders, {
      mode: "continuous",
      depthOf,
      fallbackOf: (sym) => ({ price: prices.get(sym) ?? 0, changePercent: quoteOf.get(sym)?.changePercent ?? 0 }),
      ctx: { at: ctx.at, day, slot: ctx.slot.id, index: ctx.index },
    });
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
    fillNote = `，成交 ${res.filled.length} 筆、未成交 ${res.rejected.length} 筆`;
    for (const t of res.rejected) explain.set(`${t.side === "buy" ? "c" : "h"}:${t.symbol}`, t.rejectReason ?? "未成交");
  }
  for (const h of state.holdings) {
    const p = prices.get(h.symbol);
    if (p && p > 0) h.lastPrice = p;
  }
  state.lastDecision = {
    at: ctx.at,
    slot: ctx.slot.id,
    notes: plan.notes,
    candidates: ranked.map((c) => ({ symbol: c.symbol, name: c.name, why: explain.get(`c:${c.symbol}`) ?? "—" })),
    holdings: state.holdings.map((h) => ({ symbol: h.symbol, name: h.name, why: explain.get(`h:${h.symbol}`) ?? "續抱" })),
  };
  const tail = listRes ? "" : "（AI 建議清單暫時抓不到，只檢視持股）";
  return { note: `${ctx.slot.label}：檢視持股 ${held.length} 檔、候選 ${ranked.length} 檔，下單 ${plan.orders.length} 筆${fillNote}${tail}`, prices };
}
