import { CONSERVATIVE as C, type ConsParams } from "./profiles";
import { buyFee, halfShares, navOf, sellFee, sharesForBudget, SIM_ETF_SELL_TAX_RATE, type SimOrder, type SimPlanExplain } from "./rules";
import type { SimState } from "./types";

/**
 * 保守派 AI 模擬組合的規則（純邏輯、無 I/O，有測試 src/__tests__/simConservative.test.ts）。常數唯一來源：profiles.ts CONSERVATIVE。
 *
 * 2026-12-28 使用者要「積極派／保守派」兩條路線；保守派取自對方〈建議卡與 AI 模擬組合：完整運作規則〉整套近似
 * （回測 scripts/backtest/simRules.ts 的 ALL、docs/backtest/2026-12-sim-rules-diff.md）。跟積極派（rules.ts planSimOrders）的差別：
 *  - 10 檔×10%、候選＝不套用大盤暫停的 AI 建議清單前 20；否決「離一年高點跌 >30%」「近 10 日法人買股價跌 ≥5%」；
 *    大盤 60 日報酬 < 0 時只買把握程度「高」；排序改成接近一年高點優先。
 *  - 停損＝買價 − 2×ATR14（買進後固定）；評等轉弱**不賣**；停利紀律（賺 8% 又跌回成本賣一半）保留（每次執行都檢查）；
 *    20 交易日期限＋每週延長（最多 60）；獲利保護線；停損後冷卻 20 日。
 *  - 買價：掛前一日低點（開盤跌 ≥2% 用當時價；最後一個盤中時點仍沒碰到就用當時價）。
 *  - 大盤：前一日收盤 < MA20 不買新股、不加碼；60 日報酬 < 5% 且 < MA250 新部位只買 1/4；
 *    急跌（20 日跌 >5%）持股壓到 3 檔、賣出的錢買 00632R；急漲買 00631L。
 * 成交判斷（decideFill）、費用、績效跟積極派共用 rules.ts。
 *
 * 「每日」規則（期限、急跌減到 3 檔、避險進出）只在當天第一次執行的盤中時點（2026-12-29 起通常是 09:00 那次連續檢查）用前一個交易日的收盤判斷
 * （跟回測「t 日收盤決策、t+1 執行」一致；不等 09:30，否則 09:00～09:29 的連續檢查可能先買進、09:30 才發現急跌要壓到 3 檔）；
 * 停損、保護線每次執行都用當下價格檢查；停利紀律（價格觸發）2026-12-29 起也每次檢查（原本只在每日規則）。
 */

// ── 指標 ──

type Bar = { high: number; low: number; close: number };

/** ATR（Wilder 前的簡單平均版，跟回測 simRules.ts 一致）：近 n 根真實波幅平均；不足回 null。 */
export function atr(candles: Bar[], n: number = C.atrDays): number | null {
  if (candles.length < n + 1) return null;
  let s = 0;
  for (let k = candles.length - n; k < candles.length; k++) {
    const c = candles[k];
    const pc = candles[k - 1].close;
    s += Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
  }
  return s / n;
}

/** 停損價＝買價 − 2×ATR（四捨五入到 0.01；ATR 算不出來回 null＝不設停損，靠期限出場）。 */
export function consStopPrice(entry: number, atrValue: number | null, p: ConsParams = C): number | null {
  if (atrValue == null || !(atrValue > 0) || !(entry > 0)) return null;
  const v = entry - p.atrMultiple * atrValue;
  return v > 0 ? Math.round(v * 100) / 100 : null;
}

export interface MarketState {
  close: number;
  ma5: number | null;
  ma10: number | null;
  ma20: number | null;
  ma60: number | null;
  ma250: number | null;
  r3: number | null;
  r20: number | null;
  r60: number | null;
}

/** 加權指數已完成日K的收盤（舊到新，最後一根＝前一個交易日）→ 大盤狀態；少於 21 根回 null。 */
export function marketState(closes: number[]): MarketState | null {
  const k = closes.length - 1;
  if (k < 20) return null;
  const ma = (n: number) => (closes.length >= n ? closes.slice(-n).reduce((a, b) => a + b, 0) / n : null);
  const ret = (n: number) => (k >= n ? (closes[k] / closes[k - n] - 1) * 100 : null);
  return { close: closes[k], ma5: ma(5), ma10: ma(10), ma20: ma(20), ma60: ma(60), ma250: ma(250), r3: ret(3), r20: ret(20), r60: ret(60) };
}

/** 大盤閘門：前一日收盤 < MA20 不買新股不加碼；60 日報酬 < 5% 且 < MA250 新部位 1/4。讀不到均線＝不限制。 */
export function marketGate(m: MarketState | null, p: ConsParams = C): { noBuy: boolean; sizeFactor: number; note: string | null } {
  if (!m) return { noBuy: false, sizeFactor: 1, note: null };
  if (m.ma20 != null && m.close < m.ma20) return { noBuy: true, sizeFactor: 1, note: `加權指數前一日收盤 ${fmt(m.close)} 低於 20 日均線 ${fmt(m.ma20)}，暫停新買進與加碼` };
  if (m.r60 != null && m.r60 < p.weakRet60Pct && m.ma250 != null && m.close < m.ma250)
    return { noBuy: false, sizeFactor: p.quarterFactor, note: `加權指數 60 日報酬 ${m.r60.toFixed(1)}%（< ${p.weakRet60Pct}%）且低於 250 日均線，新部位只買四分之一` };
  return { noBuy: false, sizeFactor: 1, note: null };
}

/** 急跌避險狀態：啟動＝20 日報酬 < −5%；結束＝3 日反彈 ≥ 2% 或 20 日報酬回到 ≥ −5%。 */
export function crashStep(prev: boolean, m: MarketState | null, p: ConsParams = C): boolean {
  if (!m || m.r20 == null) return prev;
  if (!prev) return m.r20 < p.crashRet20Pct;
  return !((m.r3 != null && m.r3 >= p.reboundPct) || m.r20 >= p.crashRet20Pct);
}

/** 急漲加碼條件：20 日報酬 > 5%、收盤 > MA20、MA20 ≥ MA60，且沒有跌破 MA10。 */
export function surgeOn(m: MarketState | null, p: ConsParams = C): boolean {
  if (!m || m.r20 == null || m.ma20 == null || m.ma60 == null) return false;
  return m.r20 > p.surgeRet20Pct && m.close > m.ma20 && m.ma20 >= m.ma60 && !(m.ma10 != null && m.close < m.ma10);
}

// ── 個股規則 ──

/** 獲利保護線：最高價對成本 ≥ +15% 後，線＝成本＋(最高−成本)×30%；沒觸發回 null。 */
export function protectLine(cost: number, peak: number, p: ConsParams = C): number | null {
  if (!(cost > 0) || (peak / cost - 1) * 100 < p.protectTriggerPct) return null;
  return Math.round((cost + p.protectKeep * (peak - cost)) * 100) / 100;
}

/** 停利紀律：最高價對成本 ≥ +8%，現價又跌回成本以下。 */
export function takeProfitHit(cost: number, peak: number, price: number, p: ConsParams = C): boolean {
  return cost > 0 && (peak / cost - 1) * 100 >= p.takeProfitPeakPct && price <= cost;
}

/** 否決：現價比一年高點低超過 30%（一年高點拿不到＝不否決）。 */
export function drop52wVeto(price: number, high52: number | null, p: ConsParams = C): boolean {
  return high52 != null && high52 > 0 && price < high52 * (1 - p.drop52wPct / 100);
}

/** 否決：近 10 個交易日法人 ≥7 天買超且合計為正，股價 10 日卻跌 ≥5%（資料不足 10 天＝不否決）。 */
export function instDivergenceVeto(instNet: number[], ret10Pct: number | null, p: ConsParams = C): boolean {
  const last = instNet.slice(-p.instLookback);
  if (last.length < p.instLookback || ret10Pct == null) return false;
  const buyDays = last.filter((x) => x > 0).length;
  const sum = last.reduce((a, b) => a + b, 0);
  return buyDays >= p.instBuyDays && sum > 0 && ret10Pct <= -p.instDivergeDropPct;
}

/**
 * 掛價買（前一日低點）：現價 ≤ 掛價 → 用現價買；開盤跌 ≥2%（開盤 ≤ 前收×0.98）→ 用現價買；
 * 最後一個盤中時點仍沒碰到 → 用現價買；其餘等下一個時點。
 */
export function limitBuyDecision(input: { price: number; prevLow: number | null; prevClose: number | null; open: number | null; lastSlot: boolean }, p: ConsParams = C): { buy: boolean; why: string } {
  const { price, prevLow, prevClose, open, lastSlot } = input;
  if (prevLow != null && price <= prevLow) return { buy: true, why: `現價 ${fmt(price)} 已碰到掛價（前一日低點 ${fmt(prevLow)}）` };
  if (open != null && prevClose != null && open <= prevClose * (1 - p.openDropPct / 100))
    return { buy: true, why: `開盤 ${fmt(open)} 比前一日收盤 ${fmt(prevClose)} 跌 ${p.openDropPct}% 以上，直接買` };
  if (lastSlot) return { buy: true, why: `今天最後一個盤中時點仍沒碰到掛價${prevLow != null ? ` ${fmt(prevLow)}` : ""}，用現價買` };
  return { buy: false, why: `等價格回到掛價（前一日低點 ${prevLow != null ? fmt(prevLow) : "—"}）` };
}

/** 接近一年高點優先排序（同分維持原本排名）。拿不到一年高點的排最後。 */
export function rankByNearHigh<T extends { symbol: string }>(items: T[], ratio: (x: T) => number | null): T[] {
  return items
    .map((x, i) => ({ x, i, r: ratio(x) ?? -1 }))
    .sort((a, b) => b.r - a.r || a.i - b.i)
    .map((y) => y.x);
}

// ── 期限 ──

export interface ConsHoldingMeta {
  /** 買進後最高價（停利紀律、保護線） */
  peak: number;
  /** 這一段期限的起點（台北日期） */
  segStart: string;
  /** 這一段允許持有的交易日數（20，每週延長，最多 60） */
  expiryLen: number;
  /** 到期不在名單、大盤強而延長持有的起點；null＝不在延長期 */
  graceFrom: string | null;
}

export interface ConsState {
  meta: Record<string, ConsHoldingMeta>;
  /** 停損賣出的日期（冷卻 20 個交易日） */
  stopOut: Record<string, string>;
  /** 急跌避險中 */
  crash: boolean;
  /** 已跑過「每日規則」的日期 */
  dailyDay?: string;
}

export function emptyConsState(): ConsState {
  return { meta: {}, stopOut: {}, crash: false };
}

/** dates（舊到新）中，嚴格晚於 from、且不晚於 to 的交易日數。 */
export function tradingDaysBetween(dates: string[], from: string, to: string): number {
  let n = 0;
  for (const d of dates) if (d > from && d <= to) n++;
  return n;
}

/**
 * 期限判斷（每天第一個時點，用前一個交易日收盤）：
 * - 前一個交易日是那週最後一個交易日、仍在名單 → 期限改成「從現在起再 20 天」，一段最多 60 天。
 * - 到期：在名單 → 重新起算一段；不在名單 → 加權 > MA20 再抱最多 20 天（期間跌破 MA20 就賣），否則賣。
 * segDays＝segStart 之後已過的交易日數；graceDays＝graceFrom 之後已過的交易日數。
 */
export function expiryStep(
  meta: ConsHoldingMeta,
  ctx: { today: string; segDays: number; graceDays: number | null; inList: boolean; weekEnded: boolean; aboveMa20: boolean | null },
  p: ConsParams = C
): { sell: boolean; why: string; meta: ConsHoldingMeta } {
  const m = { ...meta };
  if (m.graceFrom != null) {
    if (ctx.aboveMa20 === false) return { sell: true, why: "延長持有期間加權指數跌破 20 日均線", meta: m };
    if ((ctx.graceDays ?? 0) >= p.graceDays) return { sell: true, why: `到期後延長持有已滿 ${p.graceDays} 個交易日`, meta: m };
    return { sell: false, why: `到期後延長持有第 ${ctx.graceDays ?? 0} 天（加權在 20 日均線之上）`, meta: m };
  }
  if (ctx.weekEnded && ctx.inList) m.expiryLen = Math.min(ctx.segDays + p.expiryDays, p.maxSegmentDays);
  if (ctx.segDays >= m.expiryLen) {
    if (ctx.inList) return { sell: false, why: `持有滿 ${m.expiryLen} 個交易日仍在名單，重新起算 ${p.expiryDays} 天`, meta: { ...m, segStart: ctx.today, expiryLen: p.expiryDays } };
    if (ctx.aboveMa20) return { sell: false, why: `持有滿 ${m.expiryLen} 個交易日、已不在名單，但加權在 20 日均線之上，最多再抱 ${p.graceDays} 天`, meta: { ...m, graceFrom: ctx.today } };
    return { sell: true, why: `持有滿 ${m.expiryLen} 個交易日、已不在名單，加權也不在 20 日均線之上`, meta: m };
  }
  return { sell: false, why: `期限第 ${ctx.segDays}／${m.expiryLen} 個交易日`, meta: m };
}

// ── 決策 ──

export function isHedgeSymbol(sym: string): boolean {
  return sym === C.inverseEtf || sym === C.leverEtf;
}

export interface ConsHeld {
  symbol: string;
  price: number;
  /** 買進後到前一個交易日的最高價（含今天到目前的最高）；拿不到就用 peak 原值 */
  high: number | null;
  /** 持有中評等是「可分批加碼」 */
  canAdd: boolean;
  inList: boolean;
}

export interface ConsCandidate {
  symbol: string;
  name: string;
  price: number;
  ratingLabel: string;
  reason: string;
  /** 把握程度高（連續 3 天以上建議買進） */
  confHigh: boolean;
  /** 已經過濾過的否決原因（一年高點、法人背離、讀不到資料…）；null＝可買 */
  veto: string | null;
  prevLow: number | null;
  prevClose: number | null;
  open: number | null;
  /** 停損用 ATR14（日K算） */
  atr: number | null;
}

export interface ConsPlanInput {
  state: SimState;
  cons: ConsState;
  day: string;
  /** 當天最後一個盤中時點（掛價沒碰到就用現價） */
  lastSlot: boolean;
  held: ConsHeld[];
  /** 已依名單順序（接近一年高點優先）排好、已套 R2 */
  candidates: ConsCandidate[];
  prices: Map<string, number>;
  market: MarketState | null;
  /** 加權已完成日K日期（舊到新，最後一根＝前一個交易日），期限與冷卻計數用 */
  tradingDates: string[];
  /** 前一個交易日是那週最後一個交易日 */
  weekEnded: boolean;
  explain?: SimPlanExplain;
  /** 參數（Muse 提案、採用調整後的保守派）；沒給＝profiles.ts CONSERVATIVE */
  params?: ConsParams;
  /**
   * false＝連續檢查（tick）：不加碼（加碼看評等，只在重點時點）；其餘規則照跑——停損、保護線、停利紀律每次都用當下價格，
   * 每日規則（期限、急跌、避險）當天第一次執行時跑一次。預設 true（重點時點）。
   */
  focus?: boolean;
}

export interface ConsPlan {
  orders: SimOrder[];
  cons: ConsState;
  /** 新買進的停損（成交後寫進 holding.stopPrice） */
  stopFor: Map<string, number | null>;
  notes: string[];
}

/**
 * 保守派這個時點要下的單（純函式；成交由 rules.executeSimOrders 判斷）。順序：先賣（避險 ETF 出場 → 停損／保護線 → 每日規則：
 * 停利紀律、期限、急跌減到 3 檔），再買（避險 ETF → 新股 → 加碼 → 槓桿 ETF）。
 */
export function planConservative(input: ConsPlanInput): ConsPlan {
  const P = input.params ?? C;
  const { state, day, held, prices, market } = input;
  const why = (k: string, v: string) => input.explain?.set(k, v);
  const cons: ConsState = { meta: { ...input.cons.meta }, stopOut: { ...input.cons.stopOut }, crash: input.cons.crash, dailyDay: input.cons.dailyDay };
  const orders: SimOrder[] = [];
  const notes: string[] = [];
  const stopFor = new Map<string, number | null>();
  const nav = navOf(state, prices);
  let cash = state.cash;
  const byHolding = new Map(state.holdings.map((h) => [h.symbol, h]));
  const selling = new Map<string, number>(); // sym → 賣出股數
  const sell = (sym: string, shares: number, reason: string, opts: { reduce?: boolean; stop?: boolean } = {}) => {
    const h = byHolding.get(sym);
    const p = prices.get(sym) ?? 0;
    if (!h || !(p > 0) || selling.has(sym)) return;
    const etf = isHedgeSymbol(sym);
    orders.push({ symbol: sym, name: h.name, side: "sell", shares, price: p, ratingLabel: h.lastLabel ?? "—", reason, ...(opts.reduce ? { reduce: true } : {}), ...(etf ? { taxRate: SIM_ETF_SELL_TAX_RATE } : {}) });
    selling.set(sym, shares);
    cash += Math.round(p * shares) - sellFee(p, shares, etf ? SIM_ETF_SELL_TAX_RATE : undefined);
    if (opts.stop) cons.stopOut[sym] = day;
    why(`h:${sym}`, `${opts.reduce ? "減碼賣一半" : "全部賣出"}：${reason}`);
  };

  // 每日規則：當天第一次實際執行的盤中時點跑一次（09:30 沒跑到就由 11:00 補）
  const daily = cons.dailyDay !== day;
  if (daily) {
    cons.crash = crashStep(cons.crash, market, P);
    cons.dailyDay = day;
  }
  const surge = surgeOn(market, P);
  const gate = marketGate(market, P);
  if (gate.note) notes.push(gate.note);
  if (cons.crash) notes.push(`急跌避險中（加權 20 日報酬 ${market?.r20?.toFixed(1) ?? "—"}%）：持股壓在 ${P.crashKeepPositions} 檔內`);

  // 1. 避險／槓桿 ETF 出場
  for (const h of state.holdings) {
    if (h.symbol === P.inverseEtf && !cons.crash) sell(h.symbol, h.shares, "急跌結束（3 日反彈 ≥2% 或 20 日報酬回到 −5% 以上），賣出反向 ETF");
    if (h.symbol === P.leverEtf && !surge) sell(h.symbol, h.shares, "急漲條件消失或跌破 10 日均線，賣出槓桿 ETF");
  }

  // 2. 個股：停損、保護線（每個時點）
  const heldBy = new Map(held.map((r) => [r.symbol, r]));
  for (const h of state.holdings) {
    if (isHedgeSymbol(h.symbol)) continue;
    const r = heldBy.get(h.symbol);
    const meta = cons.meta[h.symbol] ?? { peak: h.avgCost, segStart: h.buyDay, expiryLen: P.expiryDays, graceFrom: null };
    if (!r || !(r.price > 0)) {
      why(`h:${h.symbol}`, "讀不到價格，這個時點不動作");
      cons.meta[h.symbol] = meta;
      continue;
    }
    meta.peak = Math.max(meta.peak, r.high ?? 0, r.price);
    cons.meta[h.symbol] = meta;
    if (h.stopPrice != null && r.price <= h.stopPrice) {
      sell(h.symbol, h.shares, `現價 ${fmt(r.price)} 跌破停損 ${fmt(h.stopPrice)}（買價−${P.atrMultiple}倍ATR），全部賣出、${P.cooldownDays} 個交易日內不買回`, { stop: true });
      continue;
    }
    const line = protectLine(h.avgCost, meta.peak, P);
    if (line != null && r.price <= line) {
      sell(h.symbol, h.shares, `買進後最高 ${fmt(meta.peak)}（賺 ${(((meta.peak / h.avgCost) - 1) * 100).toFixed(1)}%），現價跌破獲利保護線 ${fmt(line)}，全部賣出`);
      continue;
    }
    // 停利紀律：價格觸發，每次執行都檢查（一次）
    if (!h.reduced && takeProfitHit(h.avgCost, meta.peak, r.price, P)) {
      sell(h.symbol, halfShares(h.shares), `買進後最高賺 ${(((meta.peak / h.avgCost) - 1) * 100).toFixed(1)}%、現價跌回成本以下，停利紀律先賣一半`, { reduce: true });
      continue;
    }
    if (!daily) {
      why(`h:${h.symbol}`, `續抱（停損 ${h.stopPrice != null ? fmt(h.stopPrice) : "—"}${line != null ? `、保護線 ${fmt(line)}` : ""}）`);
      continue;
    }
    // 3. 每日規則：期限
    if (h.buyDay === day) continue;
    const segDays = tradingDaysBetween(input.tradingDates, meta.segStart, day);
    const graceDays = meta.graceFrom != null ? tradingDaysBetween(input.tradingDates, meta.graceFrom, day) : null;
    const aboveMa20 = market?.ma20 != null ? market.close > market.ma20 : null;
    const ex = expiryStep(meta, { today: day, segDays, graceDays, inList: r.inList, weekEnded: input.weekEnded, aboveMa20 }, P);
    cons.meta[h.symbol] = ex.meta;
    if (ex.sell) sell(h.symbol, h.shares, ex.why);
    else why(`h:${h.symbol}`, `續抱：${ex.why}`);
  }

  // 4. 急跌：持股壓到 3 檔（先賣報酬最差），賣出的錢買反向 ETF
  const stockCount = () => state.holdings.filter((h) => !isHedgeSymbol(h.symbol) && !(selling.get(h.symbol)! >= h.shares)).length;
  if (daily && cons.crash) {
    const keep = state.holdings
      .filter((h) => !isHedgeSymbol(h.symbol) && !selling.has(h.symbol))
      .map((h) => ({ h, ret: (prices.get(h.symbol) ?? h.avgCost) / h.avgCost }))
      .sort((a, b) => a.ret - b.ret);
    const extra = keep.slice(0, Math.max(0, keep.length - P.crashKeepPositions));
    let freed = 0;
    for (const { h } of extra) {
      const p = prices.get(h.symbol) ?? 0;
      if (!(p > 0)) continue;
      sell(h.symbol, h.shares, `大盤急跌（加權 20 日報酬 ${market?.r20?.toFixed(1)}%），持股壓到 ${P.crashKeepPositions} 檔、先賣報酬最差的`);
      freed += Math.round(p * h.shares);
    }
    if (freed >= P.minTradeAmount) {
      const p = prices.get(P.inverseEtf) ?? 0;
      const budget = Math.min(freed * 0.99, cash);
      const shares = p > 0 ? sharesForBudget(budget, p) : 0;
      if (shares > 0) {
        orders.push({ symbol: P.inverseEtf, name: P.inverseEtfName, side: "buy", shares, price: p, ratingLabel: "急跌避險", reason: `大盤急跌，賣出個股的資金買進反向 ETF ${P.inverseEtf}` });
        cash -= Math.round(p * shares) + buyFee(p, shares);
        notes.push(`買進 ${P.inverseEtf} ${shares} 股避險`);
      }
    }
  }

  // 5. 新買進
  const cap = cons.crash ? P.crashKeepPositions : P.maxPositions;
  let count = stockCount();
  const soldToday = new Set(state.trades.filter((t) => t.day === day && t.side === "sell" && t.status !== "rejected").map((t) => t.symbol));
  for (const c of input.candidates) {
    const k = `c:${c.symbol}`;
    if (byHolding.has(c.symbol)) { why(k, "已持有"); continue; }
    if (soldToday.has(c.symbol) || selling.has(c.symbol)) { why(k, "今天剛賣出，當天不買回"); continue; }
    const out = cons.stopOut[c.symbol];
    if (out && tradingDaysBetween([...input.tradingDates, day], out, day) < P.cooldownDays) { why(k, `${out} 停損賣出，${P.cooldownDays} 個交易日內不買回`); continue; }
    if (c.veto) { why(k, c.veto); continue; }
    if (gate.noBuy) { why(k, gate.note ?? "大盤條件不允許新買進"); continue; }
    if (count >= cap) { why(k, `持股已滿 ${cap} 檔${cons.crash ? "（急跌期間）" : ""}`); continue; }
    if (!(c.price > 0)) { why(k, "讀不到價格"); continue; }
    const lb = limitBuyDecision({ price: c.price, prevLow: c.prevLow, prevClose: c.prevClose, open: c.open, lastSlot: input.lastSlot }, P);
    if (!lb.buy) { why(k, lb.why); continue; }
    const budget = Math.min(P.newPositionPct * nav * gate.sizeFactor, cash);
    if (budget < P.minTradeAmount) { why(k, `可用現金 ${Math.round(cash)} 元或部位預算不足單筆下限 ${P.minTradeAmount} 元`); continue; }
    const shares = sharesForBudget(budget, c.price);
    if (shares <= 0 || Math.round(c.price * shares) < P.minTradeAmount) { why(k, `預算 ${Math.round(budget)} 元買不到足額`); continue; }
    const stop = consStopPrice(c.price, c.atr, P);
    stopFor.set(c.symbol, stop);
    orders.push({ symbol: c.symbol, name: c.name, side: "buy", shares, price: c.price, ratingLabel: c.ratingLabel, reason: `${c.reason}；${lb.why}` });
    why(k, `買進 ${shares} 股（約淨值 ${Math.round(P.newPositionPct * gate.sizeFactor * 100)}%）：${lb.why}；停損 ${stop != null ? fmt(stop) : "—"}`);
    cash -= Math.round(c.price * shares) + buyFee(c.price, shares);
    count++;
  }

  // 6. 加碼（評等可分批加碼、大盤不在 MA20 之下；只在重點時點）
  if (!gate.noBuy && input.focus !== false) {
    for (const r of held) {
      const h = byHolding.get(r.symbol);
      if (!h || !r.canAdd || selling.has(r.symbol) || !(r.price > 0)) continue;
      if (h.buyDay === day || h.lastAddDay === day) continue;
      const room = P.maxPositionPct * nav - h.shares * r.price;
      const budget = Math.min(room, P.addPositionPct * nav, cash);
      if (budget < P.minTradeAmount) continue;
      const shares = sharesForBudget(budget, r.price);
      if (shares <= 0 || Math.round(r.price * shares) < P.minTradeAmount) continue;
      orders.push({ symbol: h.symbol, name: h.name, side: "buy", shares, price: r.price, ratingLabel: h.lastLabel ?? "可分批加碼", reason: `持有中評等可分批加碼，加碼（單檔上限 ${P.maxPositionPct * 100}%）`, add: true });
      why(`h:${h.symbol}`, `加碼 ${shares} 股`);
      cash -= Math.round(r.price * shares) + buyFee(r.price, shares);
    }
  }

  // 7. 急漲：閒置現金扣一檔新部位的錢，其餘買槓桿 ETF（每天第一個時點一次）
  if (daily && surge && !cons.crash && !byHolding.has(P.leverEtf)) {
    const p = prices.get(P.leverEtf) ?? 0;
    const spare = cash - P.newPositionPct * nav;
    const shares = p > 0 && spare >= P.minTradeAmount ? sharesForBudget(spare, p) : 0;
    if (shares > 0) {
      orders.push({ symbol: P.leverEtf, name: P.leverEtfName, side: "buy", shares, price: p, ratingLabel: "急漲加碼", reason: `大盤急漲（20 日報酬 ${market?.r20?.toFixed(1)}%、站上 20 日均線），閒置現金買進槓桿 ETF ${P.leverEtf}` });
      cash -= Math.round(p * shares) + buyFee(p, shares);
      notes.push(`買進 ${P.leverEtf} ${shares} 股`);
    }
  }

  // 已不持有的 meta 清掉（下一次重新起算）
  for (const sym of Object.keys(cons.meta)) if (!byHolding.has(sym)) delete cons.meta[sym];
  return { orders, cons, stopFor, notes };
}

function fmt(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}
