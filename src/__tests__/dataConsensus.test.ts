import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/data/kv", async () => {
  const { RuntimeKv } = await import("@/lib/data/runtimeKv");
  return { kvEnabled: true, redis: new RuntimeKv() };
});

const { judgeField, judgeQuoteConsensus, describeMismatches } = await import("@/lib/data/consensus");
const { measureFreshness, summarizeAges } = await import("@/lib/data/freshness");
const { parseYahooTwChart } = await import("@/lib/data/yahooTwQuote");
const { logDiscrepancies, readDiscrepancies } = await import("@/lib/data/discrepancyLog");

const T = "2026-12-22T05:30:00.000Z"; // 台北 13:30
const official = (values: Record<string, number | null>, extra: Partial<{ tradeDate: string; asOf: string }> = {}) => ({
  source: "official-live" as const,
  label: "證交所 MIS",
  tradeDate: "2026-12-22",
  asOf: T,
  values,
  ...extra,
});
const yahoo = (values: Record<string, number | null>, extra: Partial<{ tradeDate: string; asOf: string }> = {}) => ({
  source: "yahoo" as const,
  label: "Yahoo",
  tradeDate: "2026-12-22",
  asOf: "2026-12-22T05:30:04.000Z",
  values,
  ...extra,
});

describe("多方比對 judgeField", () => {
  it("一致：差異在容許值內", () => {
    const v = judgeField("price", [official({ price: 2145 }), yahoo({ price: 2145 })]);
    expect(v).toMatchObject({ status: "agree", adopted: 2145, adoptedSource: "official-live", maxDiffPct: 0 });
  });
  it("不一致：採用官方、原因寫清楚", () => {
    const v = judgeField("price", [yahoo({ price: 2195 }), official({ price: 2145 })]);
    expect(v.status).toBe("mismatch");
    expect(v.adopted).toBe(2145);
    expect(v.adoptedSource).toBe("official-live");
    expect(v.reason).toContain("採用證交所 MIS");
    expect(v.maxDiffPct).toBeCloseTo(2.331, 2);
  });
  it("只有一個來源／都沒有", () => {
    expect(judgeField("price", [official({ price: 10 }), yahoo({ price: null })]).status).toBe("single");
    expect(judgeField("price", [official({}), yahoo({})]).status).toBe("none");
  });
  it("官方抓不到時採用下一個來源（日行情優先於 Yahoo）", () => {
    const v = judgeField("prevClose", [
      official({ prevClose: null }),
      yahoo({ prevClose: 2195 }),
      { source: "official-daily", label: "證交所盤後日行情", tradeDate: "2026-12-22", values: { prevClose: 2195 } },
    ]);
    expect(v).toMatchObject({ status: "agree", adoptedSource: "official-daily" });
  });
  it("交易日不同不比（Yahoo 停在昨天）", () => {
    const v = judgeField("price", [official({ price: 2145 }), yahoo({ price: 2195 }, { tradeDate: "2026-12-19" })]);
    expect(v.status).toBe("date-gap");
  });
  it("即時欄位時間相差超過 3 分鐘不比；昨收照比", () => {
    const late = { asOf: "2026-12-22T05:10:00.000Z" };
    expect(judgeField("price", [official({ price: 2145 }), yahoo({ price: 2130 }, late)]).status).toBe("time-gap");
    expect(judgeField("prevClose", [official({ prevClose: 2195 }), yahoo({ prevClose: 2190 }, late)]).status).toBe("mismatch");
  });
  it("成交量口徑差（Yahoo 含盤後定價，差 5%）在容許內；差 1000 倍是不一致", () => {
    expect(judgeField("volume", [official({ volume: 21_921_000 }), yahoo({ volume: 23_032_417 })]).status).toBe("agree");
    expect(judgeField("volume", [official({ volume: 21_921 }), yahoo({ volume: 21_921_000 })]).status).toBe("mismatch");
  });
  it("漲跌的容許值以現價為基準（漲跌接近 0 也不會誤判）", () => {
    const r = judgeQuoteConsensus([official({ price: 2145, change: -0.0 }), yahoo({ price: 2145, change: 2 })]);
    expect(r.find((v) => v.field === "change")?.status).toBe("agree"); // 2/2145＝0.09% < 0.3%
    const r2 = judgeQuoteConsensus([official({ price: 50, change: 0.5 }), yahoo({ price: 50, change: -0.5 })]);
    expect(r2.find((v) => v.field === "change")?.status).toBe("mismatch");
    expect(describeMismatches(r2)).toContain("漲跌：證交所 MIS 0.5／Yahoo -0.5（採用 證交所 MIS）");
  });
});

describe("即時性量測", () => {
  it("拆成上游落後與快取年齡", () => {
    const [f] = measureFreshness(
      [{ source: "official-live", label: "MIS", dataTime: "2026-12-23T01:30:00.000Z", fetchedAt: "2026-12-23T01:30:14.000Z" }],
      new Date("2026-12-23T01:30:30.000Z")
    );
    expect(f).toMatchObject({ ageSec: 30, upstreamLagSec: 14, cacheAgeSec: 16 });
    const [g] = measureFreshness([{ source: "yahoo", label: "Yahoo" }]);
    expect(g).toMatchObject({ ageSec: null, upstreamLagSec: null, cacheAgeSec: null });
  });
  it("中位數／p90／最大值", () => {
    expect(summarizeAges([10, 30, null, 20, 40])).toEqual({ n: 4, median: 25, p90: 40, max: 40 });
    expect(summarizeAges([])).toBeNull();
  });
});

describe("Yahoo 台股解析", () => {
  // 2026-12-22 收盤後實測 2330.TW（range=5d）
  const chart = {
    meta: { regularMarketPrice: 2145, regularMarketTime: 1797917404, regularMarketVolume: 23032417, chartPreviousClose: 2020 },
    timestamp: [1797382800, 1797469200, 1797555600, 1797814800, 1797901200],
    indicators: { quote: [{ close: [2020, 2090, 2125, 2195, 2145] }] },
  };
  it("昨收＝當天之前一根", () => {
    expect(parseYahooTwChart("2330.TW", chart)).toMatchObject({ price: 2145, prevClose: 2195, change: -50, tradeDate: "2026-12-22", volume: 23032417 });
  });
  it("今天那根還沒出現時昨收＝最後一根", () => {
    const r = parseYahooTwChart("2330.TW", { ...chart, timestamp: chart.timestamp.slice(0, 4), indicators: { quote: [{ close: chart.indicators.quote[0].close.slice(0, 4) }] } });
    expect(r).toMatchObject({ prevClose: 2195, change: -50 });
  });
  it("沒有價格回 null", () => {
    expect(parseYahooTwChart("x", { meta: {}, indicators: { quote: [{ close: [] }] } })).toBeNull();
  });
});

describe("差異紀錄", () => {
  it("只寫不一致、同一天同欄位只記一次", async () => {
    const now = new Date("2026-12-22T05:31:00.000Z");
    const verdicts = judgeQuoteConsensus([official({ price: 2145, prevClose: 2195 }), yahoo({ price: 2200, prevClose: 2195 })]);
    expect(await logDiscrepancies("2330", verdicts, now)).toBe(1);
    expect(await logDiscrepancies("2330", verdicts, now)).toBe(0);
    const items = await readDiscrepancies("2026-12-22");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ symbol: "2330", field: "price", adopted: 2145, adoptedSource: "official-live" });
    expect(items[0].values.map((v) => v.value)).toEqual([2145, 2200]);
  });
});

describe("收盤定案", () => {
  it("兩邊都已收盤定案時不看資料時間差（收盤後 MIS tlong 跳到 14:30）", async () => {
    const { isSessionSettled } = await import("@/lib/data/dataCheck");
    const after = new Date("2026-12-22T08:40:00.000Z"); // 台北 16:40
    expect(isSessionSettled("2026-12-22", after)).toBe(true);
    expect(isSessionSettled("2026-12-22", new Date("2026-12-22T03:00:00.000Z"))).toBe(false); // 11:00
    expect(isSessionSettled("2026-12-19", new Date("2026-12-22T01:00:00.000Z"))).toBe(true);
    const a = { ...official({ volume: 21_921_000, price: 2145 }, { asOf: "2026-12-22T06:30:00.000Z" }), settled: true };
    const b = { ...yahoo({ volume: 23_032_417, price: 2145 }), settled: true };
    expect(judgeField("volume", [a, b]).status).toBe("agree");
    expect(judgeField("price", [a, { ...b, settled: false }]).status).toBe("time-gap");
  });
});
