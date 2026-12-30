import { beforeEach, describe, expect, it, vi } from "vitest";

// FB18150143 退回（12/30 13:06）：證交所中斷時九倉整輪 0/20，持股停損整天沒檢查——改用最後可用的今天報價檢查持股
const persist = vi.fn();
const names = ["2310", "2311"];
const cfg = { screens: [], screenMode: "union", stopLossPct: 8, takeProfitPct: 0, maxHoldDays: 0, positionPct: 10, maxPositions: 10 };
let today = "";

vi.mock("@/lib/strategy/store", () => ({
  StrategyError: class extends Error {},
  prefetchStrategyTables: async () => {},
  listStrategies: async () => [{ id: "st", config: cfg }],
  listIndicators: async () => [],
  persistSimResult: (...a: unknown[]) => persist(...a),
  strategyIndicatorIds: () => [],
}));
vi.mock("@/lib/strategy/screen", () => ({
  runSources: async () => ({ items: names.map((s) => ({ symbol: s, market: "TW", name: s })), errors: [], emptyNotes: [], labels: [] }),
}));
vi.mock("@/lib/strategy/engine", async (orig) => ({
  ...(await orig<typeof import("@/lib/strategy/engine")>()),
  evaluateStrategy: () => ({ buy: true, sell: false, score: 1, summary: "符合", sellSummary: "" }),
}));
// 批次報價：持股只有延遲報價（今天 12:40，價格 80＝跌 20%），名單抓不到
vi.mock("@/lib/data/quoteBatch", () => ({
  getQuotesBatch: async (l: Array<{ symbol: string }>) =>
    l.map((r) =>
      r.symbol === "5388"
        ? { symbol: "5388", market: "TW", name: "held", price: 80, open: 82, high: 83, low: 79, prevClose: 85, volume: 5000, change: -5, changePercent: -5.9, currency: "TWD", updatedAt: "", tradeDate: today, tradeTime: `${today}T04:40:00.000Z`, delayedSource: "yahoo", stale: true }
        : null,
    ),
}));
// 日K：只有昨天的官方日K（延遲報價不會疊上今天這根）
vi.mock("@/lib/data/chartLive", () => ({ getChartLive: async () => ({ candles: [{ time: "2026-01-02", open: 100, high: 100, low: 100, close: 100, volume: 1 }] }) }));
vi.mock("@/lib/data", async (orig) => ({ ...(await orig<typeof import("@/lib/data")>()), getQuote: async () => null }));

import { runSim } from "@/lib/strategy/runner";
import { taipeiDayKey } from "@/lib/pollingSchedule";

const sim = {
  id: "s1", userId: "u", strategyId: "st", schedule: "intraday", sources: [{ source: "x" }], sourceMode: "union",
  initialCash: 1_000_000, cash: 900_000, checkLog: [], lastRunDay: "",
  positions: [{ symbol: "5388", market: "TW", name: "held", shares: 1000, avgCost: 100, buyDay: "2026-01-02" }],
};

beforeEach(() => {
  persist.mockReset();
  today = taipeiDayKey(new Date());
});

describe("持股沒有即時K時以最後可用報價檢查停損", () => {
  it("名單整輪 0 檔有今天K：不買，但持股照延遲價觸發停損並寫明來源", async () => {
    await runSim(sim as never, { mode: "intraday", slot: "1300" });
    const trades = persist.mock.calls[0][2] as Array<{ side: string; symbol: string; price: number }>;
    const log = persist.mock.calls[0][3].checkLog.at(-1);
    expect(trades).toEqual([expect.objectContaining({ side: "sell", symbol: "5388", price: 80 })]);
    expect(log.buys).toBe(0);
    expect(log.note).toContain("持股 5388（延遲報價 12:40:00 @80）沒有即時K，改用最後可用的今天報價檢查停損停利");
    expect(log.note).toContain("暫停新買進");
    expect(log.note).not.toContain("這次沒有檢查停損停利");
    expect(log.snapshot).toMatchObject({ lastQuoteAt: "12:40:00", sources: { mis: 0, yahooTw: 0, delayed: 1, stale: 0, missing: 2 } });
    expect(log.snapshot.id).toMatch(/^\d{6}-[0-9a-f]{4}$/);
  });
});
