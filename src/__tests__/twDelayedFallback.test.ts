import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/data/twse", () => ({ fetchTwseQuote: async () => { throw new Error("MIS other side closed"); } }));
vi.mock("@/lib/data/emerging", () => ({ fetchEmergingQuote: async () => { throw new Error("no"); } }));
vi.mock("@/lib/data/tpex", () => ({ fetchTpexQuote: async () => { throw new Error("MIS other side closed"); } }));
vi.mock("@/lib/data/universe", async (orig) => ({
  ...(await orig<typeof import("@/lib/data/universe")>()),
  ensureTwUniverseWarm: async () => undefined,
  findInUniverse: (s: string) => (s === "2330" ? { symbol: "2330", name: "台積電", market: "TW" } : undefined),
}));
vi.mock("@/lib/data/symbols", async (orig) => ({
  ...(await orig<typeof import("@/lib/data/symbols")>()),
  resolveTwExchange: (s: string) => (s === "2330" ? "TWSE" : undefined),
}));
vi.mock("@/lib/data/yahooTwQuote", () => ({
  getYahooTwQuote: async () => ({ yahooSymbol: "2330.TW", price: 2110, prevClose: 2065, change: 45, volume: 6011690, tradeDate: "2026-12-24", asOf: "2026-12-24T01:40:55.000Z" }),
}));

vi.mock("@/lib/data/yahooTwRealtime", () => ({ fetchYahooTwRealtime: async () => new Map() }));
// 官方日K：前一交易日 12/23 收 2060（Yahoo 自己給的昨收 2065 是錯的那種情況，FBba4bc6）
vi.mock("@/lib/data/chart", () => ({
  getChart: async () => ({ candles: [{ time: "2026-12-22", close: 2050 }, { time: "2026-12-23", close: 2060 }] }),
}));

describe("證交所即時報價抓不到 → Yahoo 延遲備援（明講延遲）", () => {
  it("昨收以官方日K前一交易日為準、附 prevCloseDate，漲跌重算", async () => {
    const { getQuote } = await import("@/lib/data/quote");
    const q = await getQuote("2330", "TW");
    expect(q).toMatchObject({ prevClose: 2060, prevCloseDate: "2026-12-23", change: 50, changePercent: 2.43 });
  });
  it("官方清單內的股票：回 Yahoo 價格、priceNote 寫資料時間與延遲、標 delayedSource", async () => {
    const { getQuote } = await import("@/lib/data/quote");
    const q = await getQuote("2330", "TW");
    expect(q).toMatchObject({ symbol: "2330", name: "台積電", price: 2110, delayedSource: "yahoo" });
    expect(q?.priceNote).toContain("09:40");
    expect(q?.priceNote).toContain("延遲");
  });
  it("不在官方清單的代號：不去問 Yahoo，照舊抓不到", async () => {
    const { getQuote } = await import("@/lib/data/quote");
    expect(await getQuote("9999", "TW")).toBeNull();
  });
});
