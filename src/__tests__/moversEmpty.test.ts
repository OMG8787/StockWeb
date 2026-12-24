import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

// Muse 12/24 09:04：焦點排行空白時顯示「沒有符合條件的股票」，其實是全市場報價表暫時抓不到
const degraded = vi.fn();
vi.mock("@/lib/data", () => ({ searchStocks: async () => [], getChipsRatiosBatch: async () => new Map() }));
vi.mock("@/lib/data/marketQuoteMap", () => ({ getMarketQuoteMap: async () => new Map(), isQuoteMapDegraded: () => degraded() }));

import LiveMoversBoard from "@/components/LiveMoversBoard";
import { GET } from "@/app/api/search/route";

describe("報價表抓不到時的焦點排行與搜尋", () => {
  it("排行空的時候說明是報價抓不到，不說沒有符合條件", () => {
    const html = renderToStaticMarkup(createElement(LiveMoversBoard, { market: "TW", initialItems: [] }));
    expect(html).toContain("報價暫時抓不到");
    expect(html).not.toContain("沒有符合條件");
  });
  it("/api/search：報價表殘缺才帶 quotesDegraded", async () => {
    degraded.mockResolvedValueOnce(true);
    expect(await (await GET(new NextRequest("http://x/api/search?market=TW&q=a"))).json()).toMatchObject({ total: 0, quotesDegraded: true });
    degraded.mockResolvedValueOnce(false);
    expect(await (await GET(new NextRequest("http://x/api/search?market=TW&q=b"))).json()).not.toHaveProperty("quotesDegraded");
  });
});
