import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 2026-12-29 FB2c9b4870：資料日期落後、異動清單空、模擬輸入實際漲跌幅、每日工作寫系統預測
vi.mock("@/lib/data/kv", async () => {
  const { RuntimeKv } = await import("@/lib/data/runtimeKv");
  return { kvEnabled: true, redis: new RuntimeKv() };
});
vi.mock("@/lib/data/sectorIndices", () => ({ getSectorRrg: async () => null }));
vi.mock("@/lib/predictions/stockPrediction", () => ({ stockCloseSeries: async () => null }));

const NOW = Date.parse("2026-12-29T00:10:00Z"); // 台北 12/29 08:10
const state = vi.hoisted(() => ({ hist: {} as Record<string, { dates: string[]; closes: number[] }>, items: [] as unknown[] }));
vi.mock("@/lib/global/markets", async () => {
  const { ASSETS } = await import("@/lib/global/assets");
  const keyOf = new Map(ASSETS.map((a) => [a.symbol, a.key]));
  return {
    fetchHistory: async (symbol: string) => {
      const h = state.hist[keyOf.get(symbol)!];
      if (!h) throw new Error("沒有");
      return h;
    },
    getGlobalMarkets: async () => ({ items: state.items }),
  };
});

const { getLinkageForecastView, NO_ANOMALY_TEXT } = await import("@/lib/global/linkageForecastView");
const { runLinkageForecastDaily } = await import("@/lib/global/linkageForecastJob");
const { listPredictions } = await import("@/lib/predictions/ledger");
const { gradeMove } = await import("@/lib/global/linkageForecast");
const calc = await import("@/lib/global/linkageForecastCalc");
const data = await import("@/lib/global/linkageForecastData");

/** 到 last 為止的 n+1 個平日，平穩震盪 ±0.3%，最後一天變動 pct% */
function series(last: string, pct = 0.3, n = 80) {
  const dates: string[] = [];
  for (let t = Date.parse(`${last}T00:00:00Z`); dates.length < n + 1; t -= 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.unshift(d.toISOString().slice(0, 10));
  }
  const closes = Array.from({ length: n }, (_, i) => 100 * (1 + (i % 2 ? 0.003 : -0.003)));
  closes.push(closes[n - 1] * (1 + pct / 100));
  return { dates, closes };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  state.items = [];
});
afterEach(() => vi.useRealTimers());

describe("資料日期與異動說明", () => {
  it("預期最後收盤日：台北昨天的平日；比特幣用 UTC 昨天", () => {
    expect(data.expectedLastDate("gold", NOW)).toBe("2026-12-28");
    expect(data.expectedLastDate("gold", Date.parse("2026-12-28T00:10:00Z"))).toBe("2026-12-25");
    expect(data.expectedLastDate("btc", NOW)).toBe("2026-12-28");
  });
  it("沒有異動寫明今日無達門檻異動；落後資產列出日期；即時報價的大跌列為 live 異動", async () => {
    state.hist = { brent: series("2026-12-24"), gold: series("2026-12-28") };
    state.items = [{ key: "brent", tradeDay: "2026-12-29", change: -6 }];
    const v = await getLinkageForecastView({});
    expect(v.anomalyNote).toContain(NO_ANOMALY_TEXT);
    expect(v.anomalyNote).toContain("布蘭特原油只到 2026-12-24");
    expect(v.lagging).toMatchObject([{ key: "brent", lastDate: "2026-12-24", expectedDate: "2026-12-28" }]);
    const live = v.anomalies.find((a) => a.key === "brent" && a.trigger.type === "bigMove")!;
    expect(live).toMatchObject({ live: true, date: "2026-12-29" });
    expect(live.text).toContain("即時、尚未收盤");
    expect(v.moves.find((m) => m.key === "brent")).toMatchObject({ liveMove: -6, liveDate: "2026-12-29" });
  });
});

describe("模擬輸入實際漲跌幅（依門檻分級）", () => {
  it("超過 2 倍標準差＝大漲跌、太小＝未達門檻且不列牽動", () => {
    const s = series("2026-12-28", 0.3);
    const big = gradeMove("brent", s, -6)!;
    expect(big.types).toContain("bigMove");
    expect(big.impacts.every((x) => x.expect === "up" || x.expect === "down")).toBe(true);
    const tiny = gradeMove("brent", s, -0.01)!;
    expect(tiny.types).toEqual([]);
    expect(tiny.impacts).toEqual([]);
    expect(tiny.text).toContain("未達任何異動門檻");
    expect(big.threshold).toBeGreaterThan(1.1);
    expect(big.threshold).toBeLessThan(1.3);
  });
  it("API：move 決定方向並回分級", async () => {
    state.hist = { brent: series("2026-12-28") };
    const v = await getLinkageForecastView({ asset: "brent", dir: "up", move: "-6" });
    expect(v.simulate).toMatchObject({ dir: "down", move: -6 });
    expect(v.simulate!.grade!.types).toContain("bigMove");
  });
});

describe("天然氣換月價差", () => {
  it("最後交易日＝月底倒數第三個營業日（略過聖誕節）", () => {
    expect(calc.natgasLastTradeDay(2026, 11)).toBe("2026-12-29");
    expect(calc.natgasLastTradeDay(2026, 10)).toBe("2026-11-25");
  });
  it("換月那兩天的漲跌當 0、其他天比例不變、最後收盤不動；其他資產不調整", () => {
    const s = { dates: ["2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"], closes: [3.5, 3.44, 2.99, 2.75, 2.7, 2.8] };
    const a = calc.rollAdjusted("natgas", s);
    const r = (i: number) => a.closes[i] / a.closes[i - 1] - 1;
    expect(r(2)).toBeCloseTo(2.99 / 3.44 - 1, 3); // 12/28 是真的下跌
    expect(r(3)).toBeCloseTo(0, 3);
    expect(r(4)).toBeCloseTo(0, 3);
    expect(a.closes[5]).toBe(2.8);
    expect(calc.rollAdjusted("gold", s)).toBe(s);
  });
});

describe("每日工作寫系統預測（08:00）", () => {
  it("有異動就寫 system linkage，附 leader、hitRate、baseRate、sampleSize", async () => {
    state.hist = { vix: series("2026-12-28", 15), taiex: series("2026-12-28") };
    const msg = await runLinkageForecastDaily(NOW);
    expect(msg).not.toContain("今日無達門檻異動");
    const p = (await listPredictions({ from: "2026-12-28", to: "2026-12-29" })).find((r) => r.source === "system" && r.target === "taiex")!;
    expect(p.leader!.key).toBe("vix");
    expect(p.hitRate).not.toBeNull();
    expect(p.baseRate).not.toBeNull();
    expect(p.sampleSize).toBeGreaterThan(0);
  });
});
