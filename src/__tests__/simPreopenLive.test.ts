import { beforeEach, describe, expect, it, vi } from "vitest";

// 2026-12-29：盤前 08:30 只列觀察名單不成交；盤中連續檢查沒交易只併進摘要；20 檔都沒有今天即時K也記一筆 scanned=0；即時估值
const persist = vi.fn();
const chartLive = vi.fn();
const chart = vi.fn();
const names = ["2310", "2311", "2312"];
const cfg = { screens: [], screenMode: "union", stopLossPct: 8, takeProfitPct: 0, maxHoldDays: 0, positionPct: 10, maxPositions: 10 };
let buySignal = true;

vi.mock("@/lib/strategy/store", () => ({
  StrategyError: class extends Error {},
  prefetchStrategyTables: async () => {},
  listStrategies: async () => [{ id: "st", config: cfg }],
  listIndicators: async () => [],
  persistSimResult: (...a: unknown[]) => persist(...a),
  strategyIndicatorIds: () => [],
  getSimFresh: async () => null,
}));
vi.mock("@/lib/strategy/screen", () => ({
  runSources: async () => ({ items: names.map((s) => ({ symbol: s, market: "TW", name: s })), errors: [], emptyNotes: [], labels: [] }),
}));
vi.mock("@/lib/strategy/engine", async (orig) => ({
  ...(await orig<typeof import("@/lib/strategy/engine")>()),
  evaluateStrategy: () => ({ buy: buySignal, sell: false, score: 1, summary: "符合", sellSummary: "" }),
}));
vi.mock("@/lib/data/quoteBatch", () => ({ getQuotesBatch: async (l: unknown[]) => l.map(() => null) }));
vi.mock("@/lib/data/chartLive", () => ({ getChartLive: (...a: unknown[]) => chartLive(...a) }));
vi.mock("@/lib/data", async (orig) => ({ ...(await orig<typeof import("@/lib/data")>()), getQuote: async () => null, getChart: (...a: unknown[]) => chart(...a) }));

import { runSim } from "@/lib/strategy/runner";
import { liveValueOf } from "@/lib/strategy/simLive";
import { taipeiDayKey } from "@/lib/pollingSchedule";

const today = taipeiDayKey(new Date());
const bar = (time: string, close: number) => ({ candles: [{ time, open: close, high: close, low: close, close, volume: 1 }] });
const sim = { id: "s1", userId: "u", strategyId: "st", schedule: "intraday", sources: [{ source: "x" }], sourceMode: "union", initialCash: 1_000_000, cash: 1_000_000, equity: 1_000_000, checkLog: [], lastRunDay: "", positions: [] };
const call = () => ({ trades: persist.mock.calls[0][2] as unknown[], next: persist.mock.calls[0][1], opts: persist.mock.calls[0][3] });

beforeEach(() => {
  persist.mockReset();
  chartLive.mockReset();
  chart.mockReset();
  buySignal = true;
});

describe("盤前與連續檢查", () => {
  it("盤前 08:30：依前一日收盤列預計買進，不成交、不動現金，記一筆 0830 檢查紀錄", async () => {
    chart.mockResolvedValue(bar("2026-12-26", 50));
    const r = await runSim(sim as never, { mode: "preopen", slot: "0830" });
    const { trades, next, opts } = call();
    expect(trades).toEqual([]);
    expect(next.cash).toBe(1_000_000);
    expect(r.trades).toBe(0);
    const log = opts.checkLog.at(-1);
    expect(log.slot).toBe("0830");
    expect(log.note).toContain("盤前檢查 08:30");
    expect(log.note).toContain("今日觀察／預計買進 3 檔");
    expect(log.note).toContain("不成交");
    expect(chartLive).not.toHaveBeenCalled();
  });
  it("連續檢查沒交易：不各記一筆，只併進當天摘要", async () => {
    buySignal = false;
    chartLive.mockResolvedValue(bar(today, 50));
    await runSim(sim as never, { mode: "intraday", slot: "cont" });
    const { opts } = call();
    expect(opts.checkLog.map((c: { slot: string }) => c.slot)).toEqual(["summary"]);
    expect(opts.checkLog[0].count).toBe(1);
  });
  it("連續檢查有交易：另記一筆 cont，摘要標有交易另列；交易帶 runId 與 slot", async () => {
    chartLive.mockResolvedValue(bar(today, 50));
    const r = await runSim(sim as never, { mode: "intraday", slot: "cont" });
    const { trades, opts } = call();
    expect(trades).toHaveLength(3);
    expect(opts.checkLog.map((c: { slot: string }) => c.slot)).toEqual(["cont", "summary"]);
    expect(opts.runId).toBe(r.runId);
    expect(opts.slot).toBe("cont");
    expect(r.coverage).toEqual({ scanned: 3, total: 3 });
  });
  it("名單都沒有今天的即時K：照樣記一筆 scanned=0（含缺資料原因），不交易", async () => {
    chartLive.mockResolvedValue(bar("2026-12-26", 50));
    const r = await runSim(sim as never, { mode: "intraday", slot: "1130" });
    const { trades, opts } = call();
    expect(trades).toEqual([]);
    expect(r.ran).toBe(false);
    const log = opts.checkLog.at(-1);
    expect(log).toMatchObject({ slot: "1130", scanned: 0 });
    expect(log.note).toContain("資料問題，不是策略沒訊號");
    expect(log.note).toContain("抓取失敗（即時報價抓不到） 3 檔");
  });
});

describe("盤中即時估值", () => {
  it("equityLive＝現金＋Σ股數×最新價；抓不到價的以成本估並列代號；附 0050 盤中報酬與超額", () => {
    const s = {
      cash: 849_818.5, initialCash: 1_000_000, createdAt: "2026-12-29 09:00:00",
      positions: [
        { symbol: "4540", market: "TW" as const, name: "全球傳動", shares: 2013, avgCost: 74.5, buyDay: "2026-12-29" },
        { symbol: "9999", market: "TW" as const, name: "x", shares: 100, avgCost: 10, buyDay: "2026-12-29" },
      ],
    };
    const prices = new Map([["TW:4540", 76.5]]);
    const candles = [{ time: "2026-12-29", open: 88.85, high: 90, low: 88, close: 89, volume: 1 }];
    const v = liveValueOf(s, prices, { candles, price: 90.3 }, "2026-12-29 10:11:00", true);
    expect(v.equityLive).toBe(Math.round(849_818.5 + 2013 * 76.5 + 100 * 10));
    expect(v.returnPctLive).toBeCloseTo((v.equityLive / 1_000_000 - 1) * 100, 1);
    expect(v.costBasedSymbols).toEqual(["9999"]);
    expect(v.bench0050Live).toMatchObject({ basePrice: 88.85, baseDay: "2026-12-29", returnPct: 1.63 });
    expect(v.excessVs0050Live).toBeCloseTo(v.returnPctLive - 1.63, 2);
    expect(v.asOf).toBe("2026-12-29 10:11:00");
    expect(v).toMatchObject({ priceMix: { today: 1, previous: 0, cost: 1 }, mixedDates: true, dataStale: true });
    const old = liveValueOf({ ...s, positions: [s.positions[0]] }, prices, { candles, price: 90.3 }, "2026-12-29 10:11:00", true, new Map([["TW:4540", "2026-12-26T05:30:00.000Z"]]));
    expect(old).toMatchObject({ priceMix: { today: 0, previous: 1, cost: 0 }, mixedDates: true });
  });
});
