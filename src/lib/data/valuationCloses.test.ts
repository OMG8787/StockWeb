import { beforeEach, describe, expect, it, vi } from "vitest";

// 河流圖以前用站內 5 年日K，每看一檔新股票就打約 60 次證交所月表；改成跟本益比同一來源一次抓
const chart = vi.fn();
const fetched = vi.fn();
vi.mock("./chart", () => ({ getChart: (...a: unknown[]) => chart(...a) }));
vi.mock("./cache", () => ({ fetchWithTimeout: async (url: string) => ({ json: async () => fetched(url) }) }));
vi.mock("./degradedCache", () => ({ cachedWithDegradedNullTtl: (_k: string, _t: number, _d: number, load: () => unknown) => load() }));
vi.mock("./symbols", () => ({ normalizeSymbol: (s: string) => s }));
vi.mock("./universe", () => ({ ensureTwUniverseWarm: async () => {}, findInUniverse: () => ({ name: "台積電", exchange: "TWSE" }) }));

import { getValuation, parseFinMindMonthlyCloses } from "./valuationHistory";

const days = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10));
const per = { data: days.map((date, i) => ({ date, PER: 20 + (i % 10), dividend_yield: 1 })) };
const price = { data: days.map((date, i) => ({ date, close: 1000 + i })) };

describe("河流圖收盤價來源", () => {
  beforeEach(() => chart.mockReset());
  it("每月只留最後一個有估值的交易日", () => {
    const rows = [{ date: "2026-11-27", per: 1, yieldPct: 1 }, { date: "2026-11-30", per: 1, yieldPct: 1 }];
    const payload = { data: [{ date: "2026-11-30", close: 2280 }, { date: "2026-11-27", close: 2180 }, { date: "2026-12-01", close: 9 }] };
    expect(parseFinMindMonthlyCloses(payload, rows)).toEqual({ "2026-11-30": 2280 });
    expect(parseFinMindMonthlyCloses(null, rows)).toEqual({});
  });
  it("收盤價抓得到：不碰站內日K", async () => {
    fetched.mockImplementation((u: string) => (u.includes("TaiwanStockPrice") ? price : per));
    const r = await getValuation("2330");
    expect(chart).not.toHaveBeenCalled();
    expect("per" in r && r.per.points.map((p) => p.date)).toEqual(["2026-09-30", "2026-10-31", "2026-11-29"]);
  });
  it("收盤價抓不到：退回半年日K並註明", async () => {
    fetched.mockImplementation((u: string) => {
      if (u.includes("TaiwanStockPrice")) throw new Error("429");
      return per;
    });
    chart.mockResolvedValue({ candles: price.data.map((x) => ({ time: x.date, close: x.close })) });
    const r = await getValuation("2330");
    expect(chart).toHaveBeenCalledWith("2330", "6m", "TW");
    expect("notes" in r && r.notes.join()).toContain("只畫最近半年");
  });
});
