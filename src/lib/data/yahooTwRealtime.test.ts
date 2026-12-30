import { describe, expect, it, vi } from "vitest";

vi.mock("./universe", () => ({ findInUniverse: (s: string) => (s === "2330" ? { name: "台積電" } : null) }));
vi.mock("./symbols", () => ({ resolveTwExchange: (s: string) => (s === "2330" ? "TWSE" : s === "5388" ? "TPEx" : null) }));

import { fetchYahooTwRealtime, parseYahooTwRow, yahooTwSymbol } from "./yahooTwRealtime";

// 2026-12-30 13:38 實抓的回應（節錄）
const row = {
  symbol: "2330.TW", symbolName: "台積電", price: { raw: "2175" }, change: { raw: "35" },
  regularMarketPreviousClose: { raw: "2140" }, regularMarketOpen: { raw: "2135" }, regularMarketDayHigh: { raw: "2180" },
  regularMarketDayLow: { raw: "2130" }, regularMarketTime: "2026-12-30T05:30:00Z", volume: "14791000", exchangeDataDelayedBy: 0,
};

describe("Yahoo 奇摩股市即時報價（證交所中斷時的第二來源）", () => {
  it("解析成 Quote：漲跌以昨收重算、成交時間與台北交易日、標出處", () => {
    const q = parseYahooTwRow(row)!;
    expect(q).toMatchObject({ symbol: "2330", name: "台積電", price: 2175, prevClose: 2140, change: 35, changePercent: 1.64, open: 2135, high: 2180, low: 2130, volume: 14791000, tradeDate: "2026-12-30", tradeTime: "2026-12-30T05:30:00.000Z", realtimeSource: "yahoo-tw" });
    expect(q.delayedSource).toBeUndefined();
  });

  it("標延遲、沒有價格或昨收的一律當抓不到", () => {
    expect(parseYahooTwRow({ ...row, exchangeDataDelayedBy: 20 })).toBeNull();
    expect(parseYahooTwRow({ ...row, price: { raw: "-" } })).toBeNull();
    expect(parseYahooTwRow({ ...row, regularMarketPreviousClose: undefined })).toBeNull();
  });

  it("上市 .TW、上櫃 .TWO、清單外不查；一次批次請求", async () => {
    expect(yahooTwSymbol("2330")).toBe("2330.TW");
    expect(yahooTwSymbol("5388")).toBe("5388.TWO");
    expect(yahooTwSymbol("9999")).toBeNull();
    const f = vi.fn(async (url: string) => {
      expect(decodeURIComponent(url)).toContain("symbols=2330.TW,5388.TWO");
      return new Response(JSON.stringify([row]));
    });
    const m = await fetchYahooTwRealtime(["2330", "5388", "9999"], f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    expect([...m.keys()]).toEqual(["2330"]);
  });

  it("上游失敗回空 Map、不丟錯", async () => {
    const f = vi.fn(async () => new Response("x", { status: 500 }));
    expect((await fetchYahooTwRealtime(["2330"], f as unknown as typeof fetch)).size).toBe(0);
  });
});
