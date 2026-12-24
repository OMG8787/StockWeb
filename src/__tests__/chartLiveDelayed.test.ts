import { describe, expect, it, vi } from "vitest";

const chart = { symbol: "2330", candles: [{ time: "2026-12-23", open: 1, high: 1, low: 1, close: 2065, volume: 1 }] };
vi.mock("@/lib/data/chart", () => ({ getChart: async () => chart, getChartWithWarmup: async () => chart }));
vi.mock("@/lib/marketStatus", async (orig) => ({ ...(await orig<object>()), getMarketStatus: () => "open" }));

import { getChartLive } from "@/lib/data/chartLive";

describe("getChartLive：Yahoo 延遲備援報價不補今天的即時K", () => {
  it("帶 delayedSource 的報價 → 原樣回官方日K", async () => {
    const q = { symbol: "2330", market: "TW", price: 2110, open: null, high: null, low: null, volume: 1, delayedSource: "yahoo" };
    const r = await getChartLive("2330", "3m", "TW", { quote: q as never });
    expect(r).toBe(chart);
  });
});
