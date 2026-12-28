import { describe, expect, it } from "vitest";
import { applySimOrder, newSimState, sellFee, SIM_ETF_SELL_TAX_RATE } from "@/lib/simPortfolio/rules";
import { CONSERVATIVE as C, parseSimProfile } from "@/lib/simPortfolio/profiles";
import {
  atr,
  consStopPrice,
  crashStep,
  drop52wVeto,
  emptyConsState,
  expiryStep,
  instDivergenceVeto,
  limitBuyDecision,
  marketGate,
  marketState,
  planConservative,
  protectLine,
  rankByNearHigh,
  surgeOn,
  takeProfitHit,
  tradingDaysBetween,
  type ConsCandidate,
  type ConsPlanInput,
  type MarketState,
} from "@/lib/simPortfolio/rulesConservative";
import type { SimState } from "@/lib/simPortfolio/types";

const mkt = (o: Partial<MarketState> = {}): MarketState => ({ close: 100, ma5: 99, ma10: 98, ma20: 97, ma60: 95, ma250: 90, r3: 0, r20: 1, r60: 6, ...o });

describe("保守派指標", () => {
  it("ATR：近 14 根真實波幅平均；不足 15 根回 null", () => {
    const bars = Array.from({ length: 15 }, () => ({ high: 11, low: 9, close: 10 }));
    expect(atr(bars)).toBeCloseTo(2);
    expect(atr(bars.slice(0, 14))).toBeNull();
  });
  it("停損＝買價−2×ATR；ATR 算不出來不設停損", () => {
    expect(consStopPrice(100, 3)).toBe(94);
    expect(consStopPrice(100, null)).toBeNull();
  });
  it("marketState：MA 與報酬由收盤序列算", () => {
    const closes = Array.from({ length: 61 }, (_, i) => 100 + i);
    const m = marketState(closes)!;
    expect(m.close).toBe(160);
    expect(m.r20).toBeCloseTo((160 / 140 - 1) * 100);
    expect(m.ma250).toBeNull();
    expect(marketState(closes.slice(0, 20))).toBeNull();
  });
});

describe("大盤規則", () => {
  it("前一日收盤 < MA20 → 不買新股；60 日報酬 < 5% 且 < MA250 → 1/4；讀不到 → 不限制", () => {
    expect(marketGate(mkt({ close: 96, ma20: 97 })).noBuy).toBe(true);
    const q = marketGate(mkt({ close: 100, ma20: 97, r60: 3, ma250: 101 }));
    expect(q.noBuy).toBe(false);
    expect(q.sizeFactor).toBe(C.quarterFactor);
    expect(marketGate(mkt({ r60: 3, ma250: 90 })).sizeFactor).toBe(1);
    expect(marketGate(null)).toEqual({ noBuy: false, sizeFactor: 1, note: null });
  });
  it("急跌：20 日跌 >5% 啟動；3 日反彈 ≥2% 或 20 日回到 −5% 以上結束", () => {
    expect(crashStep(false, mkt({ r20: -6 }))).toBe(true);
    expect(crashStep(false, mkt({ r20: -4 }))).toBe(false);
    expect(crashStep(true, mkt({ r20: -7, r3: 1 }))).toBe(true);
    expect(crashStep(true, mkt({ r20: -7, r3: 2.5 }))).toBe(false);
    expect(crashStep(true, mkt({ r20: -4, r3: 0 }))).toBe(false);
    expect(crashStep(true, null)).toBe(true);
  });
  it("急漲：20 日漲 >5%、站上 MA20、MA20≥MA60、沒跌破 MA10", () => {
    expect(surgeOn(mkt({ r20: 6 }))).toBe(true);
    expect(surgeOn(mkt({ r20: 6, ma20: 94, ma60: 95 }))).toBe(false);
    expect(surgeOn(mkt({ r20: 6, close: 97.5, ma10: 98 }))).toBe(false);
    expect(surgeOn(mkt({ r20: 4 }))).toBe(false);
  });
});

describe("個股規則", () => {
  it("獲利保護線：最高賺 ≥15% 才有，線＝成本＋30% 最高獲利", () => {
    expect(protectLine(100, 114)).toBeNull();
    expect(protectLine(100, 120)).toBe(106);
  });
  it("停利紀律：最高賺 ≥8% 又跌回成本以下", () => {
    expect(takeProfitHit(100, 109, 99)).toBe(true);
    expect(takeProfitHit(100, 107, 99)).toBe(false);
    expect(takeProfitHit(100, 109, 101)).toBe(false);
  });
  it("否決：離一年高點跌 >30%；法人 7 天以上買超、合計正、股價 10 日跌 ≥5%", () => {
    expect(drop52wVeto(69, 100)).toBe(true);
    expect(drop52wVeto(71, 100)).toBe(false);
    expect(drop52wVeto(50, null)).toBe(false);
    const buy7 = [1, 1, 1, 1, 1, 1, 1, -1, -1, -1];
    expect(instDivergenceVeto(buy7, -5)).toBe(true);
    expect(instDivergenceVeto(buy7, -4)).toBe(false);
    expect(instDivergenceVeto([1, 1, 1, 1, 1, 1, -1, -1, -1, -1], -8)).toBe(false);
    expect(instDivergenceVeto(buy7.slice(0, 9), -8)).toBe(false);
  });
  it("掛價買：碰到前一日低點、開盤跌 2%、最後時點才買，其餘等", () => {
    const base = { prevLow: 95, prevClose: 100, open: 99.5 };
    expect(limitBuyDecision({ ...base, price: 94.9, lastSlot: false }).buy).toBe(true);
    expect(limitBuyDecision({ ...base, price: 97, lastSlot: false }).buy).toBe(false);
    expect(limitBuyDecision({ ...base, open: 98, price: 97, lastSlot: false }).buy).toBe(true);
    expect(limitBuyDecision({ ...base, price: 97, lastSlot: true }).buy).toBe(true);
  });
  it("接近一年高點優先，同分維持原順序，拿不到排最後", () => {
    const r = rankByNearHigh([{ symbol: "A" }, { symbol: "B" }, { symbol: "C" }, { symbol: "D" }], (x) => ({ A: 0.8, B: null, C: 0.95, D: 0.8 })[x.symbol] ?? null);
    expect(r.map((x) => x.symbol)).toEqual(["C", "A", "D", "B"]);
  });
});

describe("期限", () => {
  const dates = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  it("tradingDaysBetween：不含起點、含終點", () => {
    expect(tradingDaysBetween(dates, "2026-12-01", "2026-12-03")).toBe(2);
  });
  const meta = { peak: 100, segStart: "2026-11-01", expiryLen: 20, graceFrom: null };
  const base = { today: "2026-12-05", graceDays: null, weekEnded: false, aboveMa20: true };
  it("每週最後交易日仍在名單 → 從現在起再 20 天，最多 60", () => {
    expect(expiryStep(meta, { ...base, segDays: 10, inList: true, weekEnded: true }).meta.expiryLen).toBe(30);
    expect(expiryStep(meta, { ...base, segDays: 50, inList: true, weekEnded: true }).meta.expiryLen).toBe(60);
    expect(expiryStep(meta, { ...base, segDays: 10, inList: false, weekEnded: true }).meta.expiryLen).toBe(20);
  });
  it("到期：在名單重新起算、不在名單且加權強→延長、否則賣", () => {
    const a = expiryStep(meta, { ...base, segDays: 20, inList: true });
    expect(a.sell).toBe(false);
    expect(a.meta.segStart).toBe("2026-12-05");
    const b = expiryStep(meta, { ...base, segDays: 20, inList: false });
    expect(b.sell).toBe(false);
    expect(b.meta.graceFrom).toBe("2026-12-05");
    expect(expiryStep(meta, { ...base, segDays: 20, inList: false, aboveMa20: false }).sell).toBe(true);
  });
  it("延長期：跌破 MA20 或滿 20 天就賣", () => {
    const g = { ...meta, graceFrom: "2026-11-20" };
    expect(expiryStep(g, { ...base, segDays: 30, inList: false, graceDays: 5, aboveMa20: false }).sell).toBe(true);
    expect(expiryStep(g, { ...base, segDays: 30, inList: false, graceDays: 20 }).sell).toBe(true);
    expect(expiryStep(g, { ...base, segDays: 30, inList: false, graceDays: 5 }).sell).toBe(false);
  });
});

describe("planConservative", () => {
  const day = "2026-12-28";
  const now = new Date("2026-12-28T01:30:00Z");
  const cand = (symbol: string, o: Partial<ConsCandidate> = {}): ConsCandidate => ({
    symbol, name: symbol, price: 100, ratingLabel: "建議買進", reason: "測試", confHigh: true, veto: null, prevLow: 101, prevClose: 102, open: 101, atr: 3, ...o,
  });
  const fresh = (): SimState => ({ ...newSimState(now, { etf: 100, index: 20000 }), cons: emptyConsState() });
  const input = (state: SimState, o: Partial<ConsPlanInput> = {}): ConsPlanInput => ({
    state, cons: state.cons!, day, lastSlot: false, held: [], candidates: [], prices: new Map(), market: mkt(), tradingDates: ["2026-12-24", "2026-12-26"], weekEnded: false, ...o,
  });

  it("新買進：10% 淨值、停損＝價−2×ATR、最多 10 檔", () => {
    const st = fresh();
    const cands = Array.from({ length: 12 }, (_, i) => cand(`S${i}`));
    const plan = planConservative(input(st, { candidates: cands, prices: new Map(cands.map((c) => [c.symbol, 100])) }));
    const buys = plan.orders.filter((o) => o.side === "buy");
    expect(buys).toHaveLength(C.maxPositions);
    expect(buys[0].shares * 100).toBeLessThanOrEqual(C.newPositionPct * 1_000_000);
    expect(plan.stopFor.get("S0")).toBe(94);
  });
  it("掛價沒碰到就等；最後時點用現價買", () => {
    const st = fresh();
    const c = cand("A", { prevLow: 95, open: 101 });
    const p = new Map([["A", 100]]);
    expect(planConservative(input(st, { candidates: [c], prices: p })).orders).toHaveLength(0);
    expect(planConservative(input(st, { candidates: [c], prices: p, lastSlot: true })).orders).toHaveLength(1);
  });
  it("大盤前一日 < MA20：不買新股", () => {
    const st = fresh();
    const plan = planConservative(input(st, { candidates: [cand("A")], prices: new Map([["A", 100]]), market: mkt({ close: 96, ma20: 97 }) }));
    expect(plan.orders).toHaveLength(0);
  });
  it("停損賣出記冷卻，20 個交易日內不買回", () => {
    const st = fresh();
    applySimOrder(st, { symbol: "A", name: "A", side: "buy", shares: 1000, price: 100, ratingLabel: "", reason: "" }, { at: "", day: "2026-12-20", slot: "0930", index: null });
    st.holdings[0].stopPrice = 94;
    const plan = planConservative(input(st, { held: [{ symbol: "A", price: 93, high: 100, canAdd: false, inList: true }], prices: new Map([["A", 93]]) }));
    expect(plan.orders[0]).toMatchObject({ side: "sell", symbol: "A", shares: 1000 });
    expect(plan.cons.stopOut.A).toBe(day);
    const later = { ...fresh(), cons: { ...emptyConsState(), stopOut: { A: "2026-12-20" } } };
    const p2 = planConservative(input(later, { day: "2026-12-29", candidates: [cand("A")], prices: new Map([["A", 100]]), tradingDates: ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-28"] }));
    expect(p2.orders).toHaveLength(0);
  });
  it("評等轉弱不賣（沒碰停損、沒到期）", () => {
    const st = fresh();
    applySimOrder(st, { symbol: "A", name: "A", side: "buy", shares: 1000, price: 100, ratingLabel: "", reason: "" }, { at: "", day: "2026-12-24", slot: "0930", index: null });
    st.holdings[0].stopPrice = 90;
    st.cons!.meta.A = { peak: 100, segStart: "2026-12-24", expiryLen: 20, graceFrom: null };
    const plan = planConservative(input(st, { held: [{ symbol: "A", price: 98, high: 100, canAdd: false, inList: false }], prices: new Map([["A", 98]]) }));
    expect(plan.orders).toHaveLength(0);
  });
  it("獲利保護線：最高賺 20%、跌破成本＋6 → 全賣", () => {
    const st = fresh();
    applySimOrder(st, { symbol: "A", name: "A", side: "buy", shares: 1000, price: 100, ratingLabel: "", reason: "" }, { at: "", day: "2026-12-01", slot: "0930", index: null });
    st.cons!.meta.A = { peak: 120, segStart: "2026-12-01", expiryLen: 20, graceFrom: null };
    const plan = planConservative(input(st, { held: [{ symbol: "A", price: 105, high: 120, canAdd: false, inList: true }], prices: new Map([["A", 105]]) }));
    expect(plan.orders[0]).toMatchObject({ side: "sell", shares: 1000 });
  });
  it("急跌：持股壓到 3 檔（先賣報酬最差），賣出的錢買反向 ETF；已在急跌時不買新股超過 3 檔", () => {
    const st = fresh();
    const syms = ["A", "B", "C", "D", "E"];
    syms.forEach((s) => applySimOrder(st, { symbol: s, name: s, side: "buy", shares: 1000, price: 100, ratingLabel: "", reason: "" }, { at: "", day: "2026-12-20", slot: "0930", index: null }));
    const px: Record<string, number> = { A: 90, B: 104, C: 95, D: 103, E: 101, [C.inverseEtf]: 10 };
    const prices = new Map(Object.entries(px));
    const held = syms.map((s) => ({ symbol: s, price: px[s], high: 105, canAdd: false, inList: true }));
    const plan = planConservative(input(st, { held, prices, market: mkt({ r20: -6, close: 96, ma20: 97 }) }));
    const sells = plan.orders.filter((o) => o.side === "sell").map((o) => o.symbol);
    expect(sells.sort()).toEqual(["A", "C"]);
    expect(plan.orders.find((o) => o.symbol === C.inverseEtf)?.side).toBe("buy");
    expect(plan.cons.crash).toBe(true);
  });
  it("急跌結束賣反向 ETF（ETF 稅率 0.1%）；急漲買槓桿 ETF", () => {
    const st = fresh();
    applySimOrder(st, { symbol: C.inverseEtf, name: "反", side: "buy", shares: 1000, price: 10, ratingLabel: "", reason: "" }, { at: "", day: "2026-12-20", slot: "0930", index: null });
    st.cons!.crash = true;
    const prices = new Map([[C.inverseEtf, 10], [C.leverEtf, 50]]);
    const plan = planConservative(input(st, { prices, market: mkt({ r20: 6, r3: 3 }) }));
    const s = plan.orders.find((o) => o.symbol === C.inverseEtf)!;
    expect(s.side).toBe("sell");
    expect(s.taxRate).toBe(SIM_ETF_SELL_TAX_RATE);
    expect(plan.orders.find((o) => o.symbol === C.leverEtf)?.side).toBe("buy");
  });
  it("每日規則一天只跑一次（dailyDay）", () => {
    const st = fresh();
    st.cons!.dailyDay = day;
    st.cons!.crash = false;
    const plan = planConservative(input(st, { market: mkt({ r20: -9 }) }));
    expect(plan.cons.crash).toBe(false);
  });
});

describe("路線與費用", () => {
  it("parseSimProfile：只有 conservative 是保守派，其餘（含舊呼叫）都是積極派", () => {
    expect(parseSimProfile("conservative")).toBe("conservative");
    expect(parseSimProfile(null)).toBe("aggressive");
    expect(parseSimProfile("x")).toBe("aggressive");
  });
  it("sellFee 預設稅率不變、ETF 0.1%", () => {
    expect(sellFee(100, 1000)).toBe(142 + 300);
    expect(sellFee(100, 1000, SIM_ETF_SELL_TAX_RATE)).toBe(142 + 100);
  });
});
