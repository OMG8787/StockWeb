/**
 * 保守派執行流程 dry-run：外部資料與 Redis 全部換成記憶體假資料，跑一次 09:30 時點，
 * 確認會建倉、產生決策紀錄（lastDecision）、新買進寫入停損與 meta，且只寫保守派 key。
 */
import { describe, expect, it, vi } from "vitest";
import type { SimState } from "@/lib/simPortfolio/types";

const store = new Map<string, unknown>();
const writes: string[] = [];
const ticks = new Map<string, unknown>();
vi.mock("@/lib/simPortfolio/store", () => ({
  simStoreEnabled: true,
  readSimState: async (p = "aggressive") => (store.get(p) ?? null),
  writeSimState: async (s: unknown, p = "aggressive") => { writes.push(p); store.set(p, JSON.parse(JSON.stringify(s))); },
  readSimTick: async (p = "aggressive") => (ticks.get(p) ?? null),
  writeSimTick: async (t: unknown, p = "aggressive") => { ticks.set(p, JSON.parse(JSON.stringify(t))); },
  acquireSimLock: async () => true,
  releaseSimLock: async () => {},
  readSimStateCached: async (p = "aggressive") => (store.get(p) ?? null),
}));

const DAY = "2026-12-28";
function candles(n: number, start: number, step: number) {
  const out = [];
  const t0 = Date.UTC(2025, 11, 1);
  let k = 0;
  for (let i = 0; out.length < n; i++) {
    const d = new Date(t0 + i * 86400000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const c = start + step * k++;
    out.push({ time: d.toISOString().slice(0, 10), open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1000 });
  }
  return out.filter((c) => c.time < DAY);
}
const taiex = candles(300, 18000, 20); // 上升趨勢：大盤閘門放行
const stockCandles = candles(260, 50, 0.2); // 接近一年高點
const LIST = [
  { symbol: "2330", name: "台積電" },
  { symbol: "2317", name: "鴻海" },
  { symbol: "2454", name: "聯發科" },
];
let stockPx = 102;
const px = (s: string) => (s === "00632R" ? 5 : s === "00631L" ? 20 : s === "0050" ? 100 : stockPx);
const quote = (s: string) => ({ symbol: s, price: px(s), prevClose: px(s), open: px(s), high: px(s), low: px(s), change: 0, changePercent: 0 });

vi.mock("@/lib/data", () => ({
  getChart: async () => ({ candles: stockCandles }),
  getIndices: async () => [{ symbol: "TAIEX", price: 24000 }],
  getQuote: async (s: string) => quote(s),
  getQuotesBatch: async (xs: { symbol: string }[]) => xs.map((x) => quote(x.symbol)),
}));
vi.mock("@/lib/data/quote", () => ({ liveQuoteOnly: (q: unknown) => q }));
vi.mock("@/lib/data/chipsHistory", () => ({ getTwChipsHistory: async () => [] }));
vi.mock("@/lib/data/universe", () => ({ ensureTwUniverseWarm: async () => {} }));
vi.mock("@/lib/data/symbols", () => ({ resolveTwExchange: () => "TWSE" }));
vi.mock("@/lib/ai/actionBrief", () => ({ getUncappedActionList: async () => ({ list: LIST, listAt: DAY, degraded: false }) }));
vi.mock("@/lib/ai/stockRating", () => ({
  getStockRating: async (s: string) => ({
    market: "TW",
    name: LIST.find((x) => x.symbol === s)?.name ?? s,
    price: 102,
    rating: { code: "buy", label: "建議買進", reason: "測試", holdingCode: "hold", holdingLabel: "續抱" },
  }),
}));
vi.mock("@/lib/ai/siteRating", () => ({ ratingConfidence: () => ({ level: "高" }) }));
vi.mock("@/lib/ai/learning/regimeData", () => ({ getTaiexCandlesLong: async () => taiex }));
vi.mock("@/lib/simPortfolio/depth", () => ({
  getSimDepth: async (syms: string[]) =>
    new Map(syms.map((s) => [s, { last: px(s), prevClose: px(s), limitUp: null, limitDown: null, bestAsk: px(s), bestAskVol: 999, bestBid: px(s), bestBidVol: 999, volumeShares: 1e7, tradeDate: DAY }])),
}));

describe("保守派 dry-run（記憶體 store）", () => {
  it("09:30 建倉並留下決策紀錄，只寫保守派 key", async () => {
    const { runConservativePortfolio } = await import("@/lib/simPortfolio/runConservative");
    const { SIM_SLOTS } = await import("@/lib/simPortfolio/rules");
    const now = new Date(`${DAY}T01:35:00Z`); // 台北 09:35
    const res = await runConservativePortfolio({ now, slot: SIM_SLOTS.find((x) => x.id === "0930") });
    const st = store.get("conservative") as SimState;
    if (!st?.lastDecision) throw new Error(JSON.stringify(res));
    expect(writes.every((p) => p === "conservative")).toBe(true);
    expect(store.has("aggressive")).toBe(false);
    expect(st.lastDecision.candidates.length).toBeGreaterThan(0);
    // 現價 102 高於掛價（前一日低點）→ 09:30 先等
    expect(st.holdings.length).toBe(0);
    expect(st.lastDecision.candidates[0].why).toContain("掛價");

    // 12:30 仍沒碰到 → 用當時價買進；停損＝成交價−2×ATR、meta 寫入
    const res2 = await runConservativePortfolio({ now: new Date(`${DAY}T04:35:00Z`), slot: SIM_SLOTS.find((x) => x.id === "1230") });
    const st2 = store.get("conservative") as SimState;
    if (st2.holdings.length === 0) throw new Error(JSON.stringify({ res2, d: st2.lastDecision }));
    expect(st2.holdings.length).toBe(3);
    for (const h of st2.holdings) {
      expect(st2.cons?.meta[h.symbol]).toMatchObject({ segStart: DAY, expiryLen: 20 });
      expect(h.stopPrice).toBeGreaterThan(0);
      expect(h.stopPrice).toBeLessThan(h.avgCost);
    }
    // 每檔約淨值 10%
    const cost = st2.holdings[0].shares * 102;
    expect(cost).toBeGreaterThan(80_000);
    expect(cost).toBeLessThan(110_000);
    expect(writes.every((p) => p === "conservative")).toBe(true);
  }, 20_000);

  it("隔天：08:30 盤前只產名單不成交；09:00 第一次 tick 跑每日規則並寫 state；之後沒交易只寫摘要；跌破停損的 tick 即時賣出", async () => {
    const { runConservativePortfolio } = await import("@/lib/simPortfolio/runConservative");
    const D2 = "2026-12-29";
    const at = (hm: string) => new Date(`${D2}T${hm}:00+08:00`);
    const before = store.get("conservative") as SimState;
    writes.length = 0;
    const pre = await runConservativePortfolio({ now: at("08:35") });
    expect(pre.status).toBe("done");
    let st = store.get("conservative") as SimState;
    expect(st.premarket?.day).toBe(D2);
    expect(st.premarket?.holdings).toHaveLength(3);
    expect(st.trades.length).toBe(before.trades.length);
    expect(st.cash).toBe(before.cash);
    expect(st.cons?.dailyDay).toBe(before.cons?.dailyDay); // 盤前不消耗每日規則

    const t1 = await runConservativePortfolio({ now: at("09:03") });
    expect(t1).toMatchObject({ status: "done", slot: "0900" });
    st = store.get("conservative") as SimState;
    expect(st.cons?.dailyDay).toBe(D2);
    expect(writes).toHaveLength(2);

    // 每 30 分鐘一格；09:30 是重點時點，這裡直接指定 10:00／10:30 的 tick
    const { simTickAt } = await import("@/lib/simPortfolio/rules");
    const t2 = await runConservativePortfolio({ now: at("10:03"), slot: simTickAt(at("10:03")) });
    expect(t2).toMatchObject({ status: "done", slot: "1000" });
    expect(writes).toHaveLength(2); // 沒交易、每日規則已跑過：不寫 state
    expect((ticks.get("conservative") as { count: number }).count).toBe(2);

    stockPx = 90;
    const t3 = await runConservativePortfolio({ now: at("10:33"), slot: simTickAt(at("10:33")) });
    expect(t3).toMatchObject({ status: "done", slot: "1030" });
    st = store.get("conservative") as SimState;
    expect(st.holdings).toHaveLength(0);
    expect(st.trades.slice(0, 3).every((t) => t.side === "sell" && t.slot === "1030")).toBe(true);
    expect(Object.keys(st.cons?.stopOut ?? {})).toHaveLength(3);
    stockPx = 102;
  }, 20_000);
});
