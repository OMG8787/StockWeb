import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { status: "open" as "open" | "pre-market" | "closed" };

vi.mock("@/lib/data/twse", () => ({
  fetchTwseQuote: async () => ({
    symbol: "t00", market: "TW", name: "加權指數", price: 37271.13, change: 0, changePercent: 0,
    open: 37271.13, high: 37271.13, low: 37271.13, prevClose: 37271.13, volume: 0, currency: "TWD",
    updatedAt: new Date().toISOString(), tradeDate: "2026-12-24", noTradeYet: true,
  }),
}));
vi.mock("@/lib/data/twOffHoursQuote", () => ({ reconcileTaiexQuote: async (q: unknown) => q }));
vi.mock("@/lib/data/us", () => ({ fetchUsQuote: async () => { throw new Error("skip US"); } }));
vi.mock("@/lib/marketStatus", async (orig) => ({
  ...(await orig<typeof import("@/lib/marketStatus")>()),
  getMarketStatus: () => state.status,
}));

describe("開盤頭幾秒 MIS 指數沒有成交價（z=-）", () => {
  beforeEach(() => vi.resetModules());

  it("盤中：不回昨收冒充即時指數", async () => {
    state.status = "open";
    const { getIndices } = await import("@/lib/data/marketIndices");
    expect((await getIndices()).find((i) => i.symbol === "TAIEX")).toBeUndefined();
  });

  it("試撮時段：照舊顯示昨收", async () => {
    state.status = "pre-market";
    const { getIndices } = await import("@/lib/data/marketIndices");
    expect((await getIndices()).find((i) => i.symbol === "TAIEX")?.price).toBe(37271.13);
  });
});
