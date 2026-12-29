/**
 * AI 模擬組合盤中隨時交易（2026-12-29 使用者：「交易時間改為0830開始就要推薦股票了，然後如果有好的買點就可以做動作，
 * 不用等固定的三個時間點，只是這三的時間點要加強關注。」「積極派也一起改成盤中隨時交易」）。
 * 時點挑選、連續檢查摘要、tick 模式決策（純函式），以及積極派執行流程（外部資料與資料庫全部換成記憶體假資料）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HoldingCode, SiteRating } from "@/lib/ai/siteRating";
import type { SimState, SimTickSummary } from "@/lib/simPortfolio/types";

const store = new Map<string, unknown>();
const ticks = new Map<string, unknown>();
const stateWrites: string[] = [];
const tickWrites: string[] = [];
const archived: Array<{ trades: unknown[]; decision: { kind: string }; daily?: unknown }> = [];
vi.mock("@/lib/simPortfolio/store", () => ({
  simStoreEnabled: true,
  readSimState: async (p = "aggressive") => (store.has(p) ? JSON.parse(JSON.stringify(store.get(p))) : null),
  writeSimState: async (s: unknown, p = "aggressive") => {
    stateWrites.push(p);
    store.set(p, JSON.parse(JSON.stringify(s)));
  },
  readSimTick: async (p = "aggressive") => (ticks.has(p) ? JSON.parse(JSON.stringify(ticks.get(p))) : null),
  writeSimTick: async (t: unknown, p = "aggressive") => {
    tickWrites.push(p);
    ticks.set(p, JSON.parse(JSON.stringify(t)));
  },
  acquireSimLock: async () => true,
  releaseSimLock: async () => {},
  readSimStateCached: async () => null,
}));

const DAY = "2026-12-29"; // 週二
const tpe = (hm: string, day = DAY) => new Date(`${day}T${hm}:00+08:00`);
const px = new Map<string, number>();
let tradeDate = DAY;
let holdingCode: HoldingCode = "hold";
let picks: string[] = [];
const quote = (s: string) => ({ symbol: s, price: px.get(s) ?? 100, prevClose: 100, open: 100, high: 100, low: 100, change: 0, changePercent: 0, tradeDate });
vi.mock("@/lib/data", () => ({
  getChart: async () => ({ candles: [] }),
  getIndices: async () => [{ symbol: "TAIEX", price: 24000 }],
  getQuote: async (s: string) => quote(s),
  getQuotesBatch: async (xs: { symbol: string }[]) => xs.map((x) => quote(x.symbol)),
}));
vi.mock("@/lib/data/quote", () => ({ liveQuoteOnly: (q: unknown) => q }));
vi.mock("@/lib/ai/actionBrief", () => ({ getActionBrief: async () => ({ picks: picks.map((symbol) => ({ symbol, code: "buy" })) }) }));
const rating = (code: SiteRating["code"], hc: HoldingCode): SiteRating => ({
  code,
  label: code === "buy" ? "建議買進" : "建議先不要買",
  holdingCode: hc,
  holdingLabel: { add: "可分批加碼", hold: "續抱", reduce: "建議減碼", exit: "建議出場" }[hc],
  reason: "程式理由",
  supportCount: 3,
  againstCount: 0,
  zone: null,
  noChase: null,
  exit: null,
  chaseHits: [],
  riskNote: null,
});
const ratingCalls: string[] = [];
vi.mock("@/lib/ai/stockRating", () => ({
  getStockRating: async (s: string, _m?: string, source?: string) => {
    ratingCalls.push(`${s}:${source ?? ""}`);
    return { market: "TW", name: `股${s}`, price: px.get(s) ?? 100, rating: rating("buy", holdingCode), facets: [] };
  },
}));
vi.mock("@/lib/ai/holdingRating", () => ({ describeRatingForHolding: (r: { rating: SiteRating }) => ({ rating: r.rating }) }));
vi.mock("@/lib/ai/holdingStop", () => ({ computeHoldingStop: () => ({ price: 80 }) }));
vi.mock("@/lib/simPortfolio/depth", () => ({
  getSimDepth: async (syms: string[]) =>
    new Map(syms.map((s) => { const p = px.get(s) ?? 100; return [s, { last: p, prevClose: 100, limitUp: null, limitDown: null, bestAsk: p, bestAskVol: 999, bestBid: p, bestBidVol: 999, volumeShares: 1e8, tradeDate: DAY }]; })),
}));
vi.mock("@/lib/simPortfolio/archive", () => ({
  appendSimArchive: async (x: { trades: unknown[]; decision: { kind: string }; daily?: unknown }) => {
    archived.push(x);
  },
  ratingSnapshot: () => null,
}));
vi.mock("@/lib/simPortfolio/review", () => ({ writeSimReview: async () => ({ day: DAY, at: "", text: "", model: null, usedAi: false }) }));

import {
  canDecideHoliday,
  currentSimSlot,
  dropRepeatRejected,
  executeSimOrders,
  newSimState,
  nextTickSummary,
  planSimOrders,
  recordRejected,
  rejectedKeys,
  simSlotCandidates,
  simTickAt,
  tickDone,
  type HeldReview,
} from "@/lib/simPortfolio/rules";

function seed(extra: Partial<SimState> = {}): SimState {
  const s = newSimState(tpe("09:30", "2026-12-20"), { etf: 100, index: 24000 });
  s.cash = 800_000;
  s.holdings = [{ symbol: "2330", name: "台積電", shares: 1000, avgCost: 100, invested: 100_142, buyDay: "2026-12-20", buyAt: "", buyIndex: 24000, stopPrice: 90 }];
  // 舊版時點碼（1300／1335）要讀得進來
  s.doneSlots = ["2026-10-08:1335", "2026-10-09:1300", "2026-12-28:1230"];
  return { ...s, ...extra };
}

beforeEach(() => {
  vi.resetModules(); // 每個測試重新載入 run.ts（清掉執行個體記憶 doneMemo）
  store.clear();
  ticks.clear();
  stateWrites.length = 0;
  tickWrites.length = 0;
  archived.length = 0;
  ratingCalls.length = 0;
  px.clear();
  tradeDate = DAY;
  holdingCode = "hold";
  picks = [];
});

describe("時點挑選（rules.ts 唯一來源）", () => {
  it("08:30 盤前、09:00～13:24 每 30 分鐘一格、重點時點優先、13:25 起與週末不檢查", () => {
    expect(currentSimSlot(tpe("08:29"))).toBeNull();
    expect(currentSimSlot(tpe("08:30"))?.kind).toBe("premarket");
    expect(currentSimSlot(tpe("08:59"))?.id).toBe("0830");
    expect(simTickAt(tpe("08:59"))).toBeNull();
    expect(simTickAt(tpe("09:00"))?.id).toBe("0900");
    expect(simTickAt(tpe("09:09"))?.id).toBe("0900");
    expect(simTickAt(tpe("09:29"))?.id).toBe("0900");
    expect(simTickAt(tpe("10:00"))?.id).toBe("1000");
    expect(simTickAt(tpe("13:24"))?.id).toBe("1300");
    expect(simTickAt(tpe("13:25"))).toBeNull();
    expect(simTickAt(tpe("10:00", "2027-01-02"))).toBeNull(); // 週六
    expect(simSlotCandidates(tpe("09:35")).map((s) => `${s.kind}:${s.id}`)).toEqual(["continuous:0930", "tick:0930"]);
    expect(simSlotCandidates(tpe("09:20")).map((s) => `${s.kind}:${s.id}`)).toEqual(["tick:0900"]);
    expect(simSlotCandidates(tpe("14:40")).map((s) => s.id)).toEqual(["1435"]);
    expect(canDecideHoliday(tpe("09:14"))).toBe(false);
    expect(canDecideHoliday(tpe("09:15"))).toBe(true);
  });

  it("連續檢查摘要：同一格只做一次、重點時點也記 last 但不算次數、休市後整天略過", () => {
    const t0900 = simTickAt(tpe("09:00"))!;
    let t: SimTickSummary = nextTickSummary(null, { day: DAY, now: tpe("09:02"), slot: t0900, note: "a", tradeCount: 1 });
    expect(t).toMatchObject({ last: "0900", count: 1, trades: 1 });
    expect(tickDone(t, DAY, "0900")).toBe(true);
    expect(tickDone(t, DAY, "1000")).toBe(false);
    expect(tickDone(t, "2026-12-30", "0900")).toBe(false); // 跨日重來
    t = nextTickSummary(t, { day: DAY, now: tpe("09:31"), slot: currentSimSlot(tpe("09:31"))!, note: "focus", tradeCount: 0 });
    expect(t).toMatchObject({ last: "0930", count: 1 });
    expect(tickDone(t, DAY, "0930")).toBe(true);
    const h = nextTickSummary(null, { day: DAY, now: tpe("09:20"), slot: simTickAt(tpe("09:20"))!, note: "休市", tradeCount: 0, holiday: true });
    expect(tickDone(h, DAY, "1300")).toBe(true);
  });
});

describe("tick 模式決策（planSimOrders）", () => {
  const held = (price: number, extra: Partial<HeldReview> = {}): HeldReview => ({ symbol: "2330", price, changePercent: 0, newStop: null, ...extra });
  it("停損即時出場；評等轉弱（出場）tick 不賣、重點時點會賣；加碼只在重點時點", () => {
    const s = seed();
    expect(planSimOrders({ state: s, day: DAY, held: [held(89)], candidates: [], prices: new Map([["2330", 89]]), mode: "tick" })).toMatchObject([{ side: "sell", shares: 1000 }]);
    const weak = held(95, { rating: rating("avoid" as SiteRating["code"], "exit") });
    expect(planSimOrders({ state: s, day: DAY, held: [weak], candidates: [], prices: new Map([["2330", 95]]), mode: "tick" })).toEqual([]);
    expect(planSimOrders({ state: s, day: DAY, held: [weak], candidates: [], prices: new Map([["2330", 95]]), mode: "focus" })).toMatchObject([{ side: "sell", shares: 1000 }]);
    const add = held(110, { rating: rating("buy", "add") });
    expect(planSimOrders({ state: s, day: DAY, held: [add], candidates: [], prices: new Map([["2330", 110]]), mode: "tick" })).toEqual([]);
    expect(planSimOrders({ state: s, day: DAY, held: [add], candidates: [], prices: new Map([["2330", 110]]), mode: "focus" })).toMatchObject([{ side: "buy", add: true }]);
  });
  it("停利紀律（價格觸發）tick 即時減碼一半、減過不重複", () => {
    const s = seed();
    const tp = held(99, { takeProfit: "買進後曾獲利 10%、跌回成本以下" });
    expect(planSimOrders({ state: s, day: DAY, held: [tp], candidates: [], prices: new Map([["2330", 99]]), mode: "tick" })).toMatchObject([{ side: "sell", shares: 500, reduce: true }]);
    s.holdings[0].reduced = true;
    expect(planSimOrders({ state: s, day: DAY, held: [tp], candidates: [], prices: new Map([["2330", 99]]), mode: "tick" })).toEqual([]);
  });
  it("同一檔同方向未成交一天只記一次", () => {
    const s = seed();
    const order = { symbol: "2454", name: "聯發科", side: "buy" as const, shares: 100, price: 1000, ratingLabel: "建議買進", reason: "x" };
    recordRejected(s, order, "漲停鎖死", { at: "", day: DAY, slot: "0900" });
    const seen = rejectedKeys(s, DAY);
    const res = executeSimOrders(s, [order], {
      mode: "continuous",
      depthOf: () => ({ last: 1000, prevClose: 910, limitUp: 1000, limitDown: 820, bestAsk: null, bestAskVol: 0, bestBid: 1000, bestBidVol: 9, volumeShares: 1e6, tradeDate: DAY }),
      fallbackOf: () => ({ price: 1000, changePercent: 9.9 }),
      ctx: { at: "", day: DAY, slot: "0910", index: null },
    });
    expect(res.rejected).toHaveLength(1);
    expect(dropRepeatRejected(s, res.rejected, seen)).toEqual([]);
    expect(s.trades.filter((t) => t.status === "rejected")).toHaveLength(1);
  });
});

describe("積極派執行流程（記憶體 store）", () => {
  it("08:30 盤前只產名單、不成交；同一天不重跑", async () => {
    const { runSimPortfolio } = await import("@/lib/simPortfolio/run");
    store.set("aggressive", seed());
    picks = ["2454"];
    px.set("2330", 85); // 前一日收盤已跌破出場價 90
    const r = await runSimPortfolio({ now: tpe("08:35") });
    expect(r.status).toBe("done");
    const st = store.get("aggressive") as SimState;
    expect(st.trades).toHaveLength(0);
    expect(st.cash).toBe(800_000);
    expect(st.premarket?.buys.map((b) => b.symbol)).toEqual(["2454"]);
    expect(st.premarket?.sells.map((b) => b.symbol)).toEqual(["2330"]);
    expect(st.premarket?.holdings[0].stopPrice).toBe(90);
    expect(st.doneSlots).toContain(`${DAY}:0830`);
    expect(archived).toHaveLength(0);
    expect(ratingCalls.every((c) => c.endsWith(":"))).toBe(true); // 盤前不記評等紀錄
    const again = await runSimPortfolio({ now: tpe("08:50") });
    expect(again.status).toBe("skipped");
    expect(stateWrites).toHaveLength(1);
  });

  it("tick：停損即時出場並封存（沒有每日快照）；同一格不重跑；沒交易的 tick 只寫摘要", async () => {
    const { runSimPortfolio } = await import("@/lib/simPortfolio/run");
    store.set("aggressive", seed());
    px.set("2330", 89);
    const r = await runSimPortfolio({ now: tpe("09:12") });
    expect(r).toMatchObject({ status: "done", slot: "0900" });
    let st = store.get("aggressive") as SimState;
    expect(st.holdings).toHaveLength(0);
    expect(st.trades[0]).toMatchObject({ side: "sell", slot: "0900", status: "filled" });
    expect(archived).toHaveLength(1);
    expect(archived[0].decision.kind).toBe("tick");
    expect(archived[0].daily).toBeUndefined();
    expect((ticks.get("aggressive") as SimTickSummary).last).toBe("0900");

    stateWrites.length = 0;
    tickWrites.length = 0;
    expect((await runSimPortfolio({ now: tpe("09:17") })).status).toBe("skipped"); // 同一格
    expect(stateWrites).toHaveLength(0);
    expect(tickWrites).toHaveLength(0);

    // 下一格（每 30 分鐘一格；09:30 是重點時點，這裡直接指定 10:00 的 tick）：空手、沒有候選 → 只寫摘要
    const q = await runSimPortfolio({ now: tpe("10:01"), slot: simTickAt(tpe("10:01")) });
    expect(q).toMatchObject({ status: "done", slot: "1000" });
    expect(stateWrites).toHaveLength(0);
    expect(tickWrites).toEqual(["aggressive"]);
    expect(archived).toHaveLength(1);
    st = store.get("aggressive") as SimState;
    expect((ticks.get("aggressive") as SimTickSummary).count).toBe(2);
  });

  it("tick：評等轉弱不賣、價格沒觸發不寫 state；09:30 重點時點依評等出場並寫每日快照", async () => {
    const { runSimPortfolio } = await import("@/lib/simPortfolio/run");
    store.set("aggressive", seed());
    holdingCode = "exit";
    px.set("2330", 101);
    const t = await runSimPortfolio({ now: tpe("09:05") });
    expect(t).toMatchObject({ status: "done", slot: "0900" });
    expect(stateWrites).toHaveLength(0);
    expect(ratingCalls).toHaveLength(0); // tick 不讀持股評等（空位候選也沒有）
    const f = await runSimPortfolio({ now: tpe("09:31") });
    expect(f).toMatchObject({ status: "done", slot: "0930" });
    const st = store.get("aggressive") as SimState;
    expect(st.holdings).toHaveLength(0);
    expect(st.trades[0]).toMatchObject({ side: "sell", slot: "0930" });
    expect(st.doneSlots).toContain(`${DAY}:0930`);
    expect(archived.at(-1)?.daily).toBeDefined();
    // 重點時點做完，同一格的 tick 不再跑；下一格才跑
    expect((await runSimPortfolio({ now: tpe("09:36") })).status).toBe("skipped");
    expect((await runSimPortfolio({ now: tpe("10:01") })).slot).toBe("1000");
  });

  it("tick：有空位就買名單候選（只讀空位＋2 檔的評等）", async () => {
    const { runSimPortfolio } = await import("@/lib/simPortfolio/run");
    const s = seed();
    s.holdings = [];
    s.cash = 1_000_000;
    store.set("aggressive", s);
    picks = ["2454", "2317", "3008", "2603", "2882", "1301", "1303", "2002", "2412"];
    const r = await runSimPortfolio({ now: tpe("09:02") });
    expect(r.status).toBe("done");
    const st = store.get("aggressive") as SimState;
    expect(st.holdings.map((h) => h.symbol)).toEqual(picks.slice(0, 6));
    expect(st.holdings.every((h) => h.stopPrice === 80)).toBe(true);
    expect(ratingCalls).toHaveLength(8);
  });

  it("休市：09:15 前只略過那一格，之後記為非交易日、整天不再檢查", async () => {
    const { runSimPortfolio } = await import("@/lib/simPortfolio/run");
    store.set("aggressive", seed());
    tradeDate = "2026-12-28";
    expect((await runSimPortfolio({ now: tpe("09:01") })).reason).toContain("剛開盤");
    expect(tickWrites).toHaveLength(0);
    expect((await runSimPortfolio({ now: tpe("09:21") })).reason).toContain("非交易日");
    expect((ticks.get("aggressive") as SimTickSummary).holiday).toBe(true);
    expect((await runSimPortfolio({ now: tpe("09:25") })).status).toBe("skipped");
    expect(stateWrites).toHaveLength(0);
    expect(tickWrites).toHaveLength(1);
    // 重點時點照舊：記為已執行（寫一次 state）；之後的 tick 不再讀報價也不再寫
    expect((await runSimPortfolio({ now: tpe("09:31") })).reason).toContain("非交易日");
    expect(stateWrites).toHaveLength(1);
    expect((await runSimPortfolio({ now: tpe("09:41") })).status).toBe("skipped");
    expect(stateWrites).toHaveLength(1);
    expect(tickWrites).toHaveLength(1);
  });

  it("還沒建倉：盤前與 tick 不建倉，重點時點才建倉", async () => {
    const { runSimPortfolio } = await import("@/lib/simPortfolio/run");
    expect((await runSimPortfolio({ now: tpe("08:40") })).reason).toContain("尚未建倉");
    expect((await runSimPortfolio({ now: tpe("09:10") })).reason).toContain("尚未建倉");
    expect(store.has("aggressive")).toBe(false);
  });
});
