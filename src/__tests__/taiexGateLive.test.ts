import { describe, expect, it, vi } from "vitest";

// 2026-12-28 Muse FBf67aaf：閘門文字的指數要跟 /api/indices 同一來源（盤中即時值）並標時間
const day = "2026-12-28";
const closes = Array.from({ length: 70 }, (_, i) => 42000 - i * 50);
let lastIsToday = true;
let status = "open";
vi.mock("@/lib/marketStatus", () => ({ getMarketStatus: () => status }));
vi.mock("@/lib/pollingSchedule", () => ({ taipeiDayKey: () => day }));
vi.mock("@/lib/data/degradedCache", () => ({
  cachedListWithDegradedEmptyTtl: (_k: string, _t: number, _d: number, load: () => Promise<unknown[]>) => load(),
}));
vi.mock("@/lib/data/us", () => ({
  fetchUsCandles: async () =>
    closes.map((c, i) => ({ time: i === closes.length - 1 && lastIsToday ? day : `2026-09-${String((i % 28) + 1).padStart(2, "0")}`, open: c, high: c, low: c, close: c, volume: 0 })),
}));
vi.mock("@/lib/data/marketIndices", () => ({
  getIndices: async () => [{ symbol: "TAIEX", name: "加權指數", market: "TW", price: 37778, change: 0, changePercent: 0 }],
}));

describe("大盤閘門盤中用即時指數", () => {
  it("最後一根是今天：close 換成 /api/indices 的值、附 asOf，文字標盤中時間", async () => {
    const { getTaiexBelowMa } = await import("@/lib/ai/learning/regimeData");
    const { weakMarketPauseText } = await import("@/lib/ai/actionPicks");
    lastIsToday = true;
    const t = await getTaiexBelowMa(60);
    expect(t?.close).toBe(37778);
    expect(t?.asOf).toMatch(/^\d{2}:\d{2}$/);
    expect(t?.below).toBe(true);
    expect(weakMarketPauseText(t)).toContain(`37,778（盤中 ${t!.asOf}）`);
  });

  it("最後一根不是今天（盤後定案）：不換值、不附時間", async () => {
    const { getTaiexBelowMa } = await import("@/lib/ai/learning/regimeData");
    lastIsToday = false;
    const t = await getTaiexBelowMa(60);
    expect(t?.close).toBe(closes[closes.length - 1]);
    expect(t?.asOf).toBeUndefined();
  });

  it("今天已收盤：用今日收盤值，但不標「盤中」（Austin 16:56 回報）", async () => {
    const { getTaiexBelowMa } = await import("@/lib/ai/learning/regimeData");
    lastIsToday = true;
    status = "closed";
    const t = await getTaiexBelowMa(60);
    status = "open";
    expect(t?.close).toBe(37778);
    expect(t?.asOf).toBeUndefined();
  });
});
