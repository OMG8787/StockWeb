import { describe, expect, it, vi } from "vitest";

// 12/24 驗證：報價表暫時抓不到時，熱力圖 API 回 200＋空 sectors，沒有任何說明
const quoteMap = vi.fn();
vi.mock("./marketQuoteMap", () => ({ getMarketQuoteMapRetryOnce: () => quoteMap() }));
vi.mock("./universe", () => ({
  getTwUniverse: async () => [
    { symbol: "2330", name: "台積電", sector: "半導體業", exchange: "TWSE" },
    { symbol: "2303", name: "聯電", sector: "半導體業", exchange: "TWSE" },
  ],
}));
vi.mock("./twCompanyProfile", () => ({ getTwCompanyProfileMap: async () => new Map() }));
vi.mock("@/lib/pollingSchedule", () => ({ isTwQuoteWindow: () => false }));

import { getSectorHeatmap } from "./sectorHeatmap";

describe("類股熱力圖覆蓋率說明", () => {
  it("報價表空：quoteCoverage 0 並附 note", async () => {
    quoteMap.mockResolvedValueOnce(new Map());
    const r = await getSectorHeatmap("all");
    expect(r.quoteCoverage).toBe(0);
    expect(r.note).toContain("只抓到 0%");
  });
  it("報價齊全：沒有 note", async () => {
    const q = { price: 10, prevClose: 9.5, volume: 1000, tradeDate: "2026-12-24" };
    quoteMap.mockResolvedValueOnce(new Map([["2330", q], ["2303", q]]));
    const r = await getSectorHeatmap("all");
    expect(r.quoteCoverage).toBe(100);
    expect(r.note).toBeUndefined();
  });
});
