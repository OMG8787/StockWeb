import { describe, expect, it, vi } from "vitest";

// Muse 12/24：盤中檢查 30 檔只掃到 7 檔——改成先批次抓報價，逐檔組日K時直接帶入，不再每檔單抓
const batch = vi.fn();
const chartLive = vi.fn();
vi.mock("@/lib/data/quoteBatch", () => ({ getQuotesBatch: (...a: unknown[]) => batch(...a) }));
vi.mock("@/lib/data/chartLive", () => ({ getChartLive: (...a: unknown[]) => chartLive(...a) }));

import { DataCache } from "@/lib/strategy/runner";

const candle = { time: "2026-12-24", open: 1, high: 1, low: 1, close: 1, volume: 1 };

describe("DataCache.primeQuotes", () => {
  it("盤中：一次批次抓齊，get() 把報價帶給 getChartLive；抓不到的不帶（交給單檔再試）", async () => {
    batch.mockResolvedValueOnce([{ symbol: "2330", price: 2110 }, null]);
    chartLive.mockResolvedValue({ candles: [candle] });
    const cache = new DataCache(new Set(), true);
    await cache.primeQuotes([{ symbol: "2330", market: "TW", name: "a" }, { symbol: "6488", market: "TW", name: "b" }]);
    expect(batch).toHaveBeenCalledTimes(1);
    await cache.get({ symbol: "2330", market: "TW", name: "a" });
    await cache.get({ symbol: "6488", market: "TW", name: "b" });
    expect(chartLive.mock.calls[0][3]).toEqual({ quote: { symbol: "2330", price: 2110 } });
    expect(chartLive.mock.calls[1][3]).toEqual({});
  });
  it("收盤模式不抓報價", async () => {
    batch.mockClear();
    await new DataCache(new Set(), false).primeQuotes([{ symbol: "2330", market: "TW", name: "a" }]);
    expect(batch).not.toHaveBeenCalled();
  });
});
