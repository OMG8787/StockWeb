import { beforeEach, describe, expect, it, vi } from "vitest";

// Muse 12/28（FB4849）：掃描覆蓋率 43% 註明不可靠卻照樣買進——改成不到一半暫停新買進，賣出照常
const persist = vi.fn();
const chartLive = vi.fn();
const names = Array.from({ length: 10 }, (_, i) => `23${10 + i}`);
const cfg = { screens: [], screenMode: "union", stopLossPct: 8, takeProfitPct: 0, maxHoldDays: 0, positionPct: 10, maxPositions: 10 };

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
vi.mock("@/lib/data/quoteBatch", () => ({ getQuotesBatch: async (l: unknown[]) => l.map(() => null) }));
vi.mock("@/lib/data/chartLive", () => ({ getChartLive: (...a: unknown[]) => chartLive(...a) }));
vi.mock("@/lib/data", async (orig) => ({ ...(await orig<typeof import("@/lib/data")>()), getQuote: async () => null }));

import { runSim } from "@/lib/strategy/runner";
import { taipeiDayKey } from "@/lib/pollingSchedule";

const today = taipeiDayKey(new Date());
const bar = (time: string, close: number) => ({ candles: [{ time, open: close, high: close, low: close, close, volume: 1 }] });
const sim = {
  id: "s1", userId: "u", strategyId: "st", schedule: "intraday", sources: [{ source: "x" }], sourceMode: "union",
  initialCash: 1_000_000, cash: 900_000, checkLog: [], lastRunDay: "",
  positions: [{ symbol: "5388", market: "TW", name: "held", shares: 1000, avgCost: 100, buyDay: "2026-01-02" }],
};
const run = () => runSim(sim as never, { mode: "intraday", slot: "1000" });
/** 持股跌到停損價；名單裡前 ok 檔有今天的日K */
const feed = (ok: number) =>
  chartLive.mockImplementation(async (symbol: string) => {
    if (symbol === "5388") return bar(today, 80);
    return names.indexOf(symbol) < ok ? bar(today, 50) : bar("2026-01-02", 50);
  });
const saved = () => ({ trades: persist.mock.calls[0][2] as Array<{ side: string }>, log: persist.mock.calls[0][3].checkLog.at(-1) });

beforeEach(() => {
  persist.mockReset();
  chartLive.mockReset();
});

describe("模擬倉覆蓋率閘門", () => {
  it("不到一半：不買、停損照常賣，checkLog 寫跳過的檔數與代號", async () => {
    feed(4);
    await run();
    const { trades, log } = saved();
    expect(trades.map((t) => t.side)).toEqual(["sell"]);
    expect(log.buys).toBe(0);
    expect(log.sells).toBe(1);
    expect(log.note).toContain("掃描覆蓋率 40%，不到一半，暫停新買進");
    expect(log.note).toContain(`沒有資料 6 檔（${names.slice(4).join("、")}）`);
    expect(log.note).toContain(`符合條件但未買 4 檔（${names.slice(0, 4).join("、")}）`);
    expect(log.note).toContain("抓取失敗（即時報價抓不到） 6 檔");
  });
  it("一半以上照常買、不重抓、不加暫停說明", async () => {
    feed(5);
    await run();
    const { trades, log } = saved();
    expect(trades.filter((t) => t.side === "buy")).toHaveLength(5);
    expect(log.note).not.toContain("覆蓋率");
    expect(chartLive).toHaveBeenCalledTimes(11);
  });
  it("第一次不到一半、重抓後達標就照常買", async () => {
    const seen = new Set<string>();
    chartLive.mockImplementation(async (symbol: string) => {
      const first = !seen.has(symbol);
      seen.add(symbol);
      return first && symbol !== "5388" ? null : bar(today, symbol === "5388" ? 100 : 50);
    });
    await run();
    expect(saved().log.buys).toBeGreaterThan(0);
    expect(saved().log.note).not.toContain("暫停新買進");
  });
  it("持股抓不到今天資料要另外警示", async () => {
    chartLive.mockImplementation(async (symbol: string) => (symbol === "5388" ? null : bar(today, 50)));
    await run();
    expect(saved().log.note).toContain("持股 5388 沒有");
  });
});
