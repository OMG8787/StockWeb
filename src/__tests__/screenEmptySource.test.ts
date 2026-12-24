import { describe, expect, it, vi } from "vitest";

// Muse 12/24：13:00 全市場報價表抓失敗時，成交量排名默默回 0 檔、errors 空白；
// 12:00 今日建議因大盤跌破 60 日線暫停時，名單空的原因沒寫出來。
const search = vi.fn();
const brief = vi.fn();
vi.mock("@/lib/data", () => ({ searchStocks: (...a: unknown[]) => search(...a) }));
vi.mock("@/lib/ai/actionBrief", () => ({ getActionBrief: () => brief() }));
vi.mock("@/lib/strategy/store", () => ({
  StrategyError: class StrategyError extends Error {},
  getAlertConfig: async () => ({ aiPickLimit: 20 }),
}));
vi.mock("@/lib/data/companyData", () => ({ getTwFundamentalsMap: async () => new Map() }));
vi.mock("@/lib/data/volumeHistory", () => ({ getVolumeHistory: async () => null }));
vi.mock("@/lib/watchlistStore", () => ({ getServerWatchlist: async () => [] }));
vi.mock("@/lib/strategy/smartList", () => ({ getSmartList: async () => ({ entries: [] }) }));
vi.mock("@/lib/data/marketQuoteMap", () => ({ MARKET_MAP_RETRY_WAIT_MS: 5 }));
vi.mock("@/lib/data/universe", () => ({ ensureTwUniverseWarm: async () => {}, findInUniverse: () => null }));

import { runSources } from "@/lib/strategy/screen";

const stocks = (n: number) => Array.from({ length: n }, (_, i) => ({ symbol: String(1000 + i), name: `s${i}`, volume: n - i, price: 10, changePercent: 0, turnover: 1 }));

describe("runSources 空名單與報價表失敗", () => {
  it("全市場報價只抓到幾檔：重抓一次仍不足就記成來源失敗（不是 0 檔符合）", async () => {
    search.mockResolvedValue(stocks(5));
    const r = await runSources([{ source: "metric", metric: "volume_today", position: "top", count: 30 }], "union", "u");
    expect(search).toHaveBeenCalledTimes(2);
    expect(r.counts).toEqual([-1]);
    expect(r.errors[0].message).toContain("只抓到 5 檔");
  });
  it("重抓後恢復就照常排名", async () => {
    search.mockReset();
    search.mockResolvedValueOnce([]).mockResolvedValueOnce(stocks(400));
    const r = await runSources([{ source: "metric", metric: "volume_today", position: "top", count: 30 }], "union", "u");
    expect(r.counts).toEqual([30]);
    expect(r.errors).toEqual([]);
  });
  it("今日建議名單為空：emptyNotes 帶出暫停原因", async () => {
    brief.mockResolvedValue({ picks: [], listPicks: [], listCapNote: "加權指數跌破60日均線，暫停新的建議買進" });
    const r = await runSources([{ source: "ai", mode: "action_picks", count: 20 }], "union", "u");
    expect(r.counts).toEqual([0]);
    expect(r.emptyNotes).toEqual([{ index: 0, message: "加權指數跌破60日均線，暫停新的建議買進" }]);
  });
});
