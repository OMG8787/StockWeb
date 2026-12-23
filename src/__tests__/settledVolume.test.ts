import { describe, expect, it, vi } from "vitest";

/** 2026-12-23 Muse 回報：收盤後 2330 報價量 23,877,000 股、日 K 25,865,548 股（官方含盤後定價與零股）。 */
const candles = [{ time: "2026-12-23", open: 2125, high: 2135, low: 2060, close: 2065, volume: 25_865_548 }];
vi.mock("@/lib/data/chart", () => ({ getChart: vi.fn(async () => ({ candles })) }));

const { reconcileTwListedQuote } = await import("@/lib/data/twOffHoursQuote");
const base = { symbol: "2330", market: "TW" as const, name: "台積電", price: 2065, change: -80, changePercent: -3.73, open: 2125, high: 2135, low: 2060, prevClose: 2145, currency: "TWD", updatedAt: "", tradeDate: "2026-12-23" };

describe("今天已收盤：單檔報價成交量改用官方日成交", () => {
  it("15:00（收盤後）官方日 K 有今天 → 量換成官方 25,865,548", async () => {
    const q = await reconcileTwListedQuote({ ...base, volume: 23_877_000 }, "TWSE", new Date("2026-12-23T07:00:00Z"));
    expect(q.volume).toBe(25_865_548);
    expect(q.price).toBe(2065);
  });
  it("11:00（盤中）不換、也不抓日 K", async () => {
    const q = await reconcileTwListedQuote({ ...base, volume: 12_000_000 }, "TWSE", new Date("2026-12-23T03:00:00Z"));
    expect(q.volume).toBe(12_000_000);
  });
  it("官方量比 MIS 少（資料異常）→ 維持 MIS", async () => {
    const q = await reconcileTwListedQuote({ ...base, volume: 30_000_000 }, "TWSE", new Date("2026-12-23T07:00:00Z"));
    expect(q.volume).toBe(30_000_000);
  });
});
