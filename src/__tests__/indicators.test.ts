import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/data/quote", () => ({ getQuote: vi.fn() }));
vi.mock("@/lib/data/chart", () => ({ getChart: vi.fn() }));
vi.mock("@/lib/data/chipsRatios", async (orig) => ({ ...(await orig<object>()), getChipsRatios: vi.fn() }));
vi.mock("@/lib/data/chipsHistory", () => ({ getTwChipsHistory: vi.fn() }));
vi.mock("@/lib/data/universe", async (orig) => ({ ...(await orig<object>()), ensureTwUniverseWarm: vi.fn(async () => undefined) }));
vi.mock("@/lib/data/degradedCache", () => ({
  cachedWithDegradedNullTtl: (_k: string, _t: number, _d: number, load: () => Promise<unknown>) => load(),
  cachedWithDegradedPredicate: (_k: string, _t: number, _d: number, _p: unknown, load: () => Promise<unknown>) => load(),
}));
vi.mock("@/lib/ai/stockRating", () => ({ getStockRating: vi.fn() }));
vi.mock("@/lib/ai/learning/learningStore", () => ({ readLearningSummary: vi.fn(async () => null) }));

import {
  averageScores,
  linearScore,
  marketMascot,
  percentileRank,
  recommendScore,
  retailLongShortRatio,
  scoreLevel,
  stockMascot,
  usageScore,
} from "@/lib/indicators/score";
import { breadthDivergenceNote, fearComponents, FEAR_LABEL_BREADTH, FEAR_LABEL_MA20, FEAR_LABEL_MOMENTUM, retailGauge } from "@/lib/indicators/market";
import { institutionalVolumeRatio, relativeReturn, relStrengthGauge, getStockGauges, isDegradedStockGauges } from "@/lib/indicators/stock";
import { buildFuturesPositioning, parsePcRatioHtml } from "@/lib/data/taifexOpenData";
import { parseMarketBreadth } from "@/lib/data/marketBreadth";
import { aggregateMarginTotals, getChipsRatios } from "@/lib/data/chipsRatios";
import { getQuote } from "@/lib/data/quote";
import { getChart } from "@/lib/data/chart";
import { getTwChipsHistory } from "@/lib/data/chipsHistory";
import { getStockRating } from "@/lib/ai/stockRating";
import type { Candle } from "@/lib/data/types";

describe("分數換算", () => {
  it("五級切點：<20 極低、<40 偏低、≤60 中性、<80 偏高、其餘極高；null → null", () => {
    expect(scoreLevel(0)).toBe("極低");
    expect(scoreLevel(19.9)).toBe("極低");
    expect(scoreLevel(20)).toBe("偏低");
    expect(scoreLevel(39.9)).toBe("偏低");
    expect(scoreLevel(40)).toBe("中性");
    expect(scoreLevel(60)).toBe("中性");
    expect(scoreLevel(60.1)).toBe("偏高");
    expect(scoreLevel(79.9)).toBe("偏高");
    expect(scoreLevel(80)).toBe("極高");
    expect(scoreLevel(100)).toBe("極高");
    expect(scoreLevel(null)).toBeNull();
  });

  it("資料暫缺的組成不參與平均；全部暫缺回 null", () => {
    expect(averageScores([{ score: 20 }, { score: null }, { score: 60 }])).toBe(40);
    expect(averageScores([{ score: null }, { score: null }])).toBeNull();
    expect(averageScores([])).toBeNull();
  });

  it("線性刻度：0→50、±滿刻度→100／0、超過截斷", () => {
    expect(linearScore(0, 10)).toBe(50);
    expect(linearScore(10, 10)).toBe(100);
    expect(linearScore(-10, 10)).toBe(0);
    expect(linearScore(25, 10)).toBe(100);
    expect(linearScore(-5, 10)).toBe(25);
    expect(usageScore(30, 2)).toBe(60);
    expect(usageScore(80, 2)).toBe(100);
  });

  it("百分位：同值算一半、樣本不足回 null", () => {
    const v = Array.from({ length: 20 }, (_, i) => i + 1); // 1..20
    expect(percentileRank(v, 20)).toBe(97.5);
    expect(percentileRank(v, 0)).toBe(0);
    expect(percentileRank(v, 100)).toBe(100);
    expect(percentileRank(v.slice(0, 5), 3)).toBeNull();
  });

  it("散戶多空比＝−法人淨未平倉÷總未平倉×100（期交所 2026-12-23 小台實際數字 −3,096／26,473 → +11.69%）", () => {
    expect(retailLongShortRatio(-3096, 26473)).toBe(11.69);
    expect(retailLongShortRatio(5000, 20000)).toBe(-25);
    expect(retailLongShortRatio(100, 0)).toBeNull();
    expect(retailLongShortRatio(100, null)).toBeNull();
  });

  it("推薦度換算：建議買進依把握程度、先不要買 5～40", () => {
    expect(recommendScore({ code: "buy", confidence: "高", supportCount: 4, againstCount: 0 })).toBe(90);
    expect(recommendScore({ code: "buy", confidence: "中", supportCount: 3, againstCount: 1 })).toBe(78);
    expect(recommendScore({ code: "buy", confidence: "低", supportCount: 3, againstCount: 1 })).toBe(66);
    expect(recommendScore({ code: "buy-on-pullback", confidence: null, supportCount: 3, againstCount: 1 })).toBe(55);
    expect(recommendScore({ code: "avoid", confidence: null, supportCount: 2, againstCount: 1 })).toBe(22);
    expect(recommendScore({ code: "avoid", confidence: null, supportCount: 0, againstCount: 5 })).toBe(5);
    expect(recommendScore({ code: "avoid", confidence: null, supportCount: 9, againstCount: 0 })).toBe(40);
  });

  it("吉祥物：依恐懼指數，大盤單日 ±2% 以上往同方向移一級", () => {
    expect(marketMascot(30, 0).mood).toBe("worried");
    expect(marketMascot(30, -2.5).mood).toBe("panic");
    expect(marketMascot(10, -3).mood).toBe("panic");
    expect(marketMascot(70, 2).mood).toBe("excited");
    expect(marketMascot(null, null).mood).toBe("calm");
    expect(marketMascot(30, 0).line).toContain("別追高");
    expect(stockMascot(90, null).mood).toBe("excited");
    expect(stockMascot(null, null).mood).toBe("calm");
  });
});

describe("恐懼指數組成", () => {
  const closes = Array.from({ length: 250 }, (_, i) => ({ date: `2026-01-${String(i).padStart(3, "0")}`, close: 100 + Math.sin(i / 7) * 5 + i * 0.05, high: 0 }));
  it("資料暫缺的組成 score＝null、不影響其他組成", () => {
    const comps = fearComponents({ closes, breadth: null, screen: [], putCall: [], marginNewestFirst: [] });
    const byLabel = Object.fromEntries(comps.map((c) => [c.label, c.score]));
    expect(byLabel[FEAR_LABEL_MOMENTUM]).not.toBeNull();
    expect(byLabel[FEAR_LABEL_BREADTH]).toBeNull();
    expect(byLabel[FEAR_LABEL_MA20]).toBeNull();
    expect(comps.filter((c) => c.score == null).every((c) => c.text === "資料暫缺")).toBe(true);
  });
  it("漲跌家數→上漲占比；站上 20MA 比例至少 30 檔才算", () => {
    const screen = Array.from({ length: 40 }, (_, i) => ({ state: { aboveMa20: i < 10 } as never }));
    const comps = fearComponents({
      closes: [],
      breadth: { date: "2026-12-23", up: 187, down: 830, unchanged: 56, limitUp: 13, limitDown: 26 },
      screen,
      putCall: [],
      marginNewestFirst: [],
    });
    expect(comps.find((c) => c.label === FEAR_LABEL_BREADTH)?.score).toBe(18.4);
    expect(comps.find((c) => c.label === FEAR_LABEL_MA20)?.score).toBe(25);
  });
  it("指數動能與寬度相差 ≥25 分才提示背離", () => {
    const mk = (m: number | null, b: number | null) => [
      { label: FEAR_LABEL_MOMENTUM, score: m, text: "" },
      { label: FEAR_LABEL_BREADTH, score: b, text: "" },
    ];
    expect(breadthDivergenceNote(mk(80, 30))).toContain("權值股");
    expect(breadthDivergenceNote(mk(20, 70))).toContain("指數弱");
    expect(breadthDivergenceNote(mk(60, 50))).toBeNull();
    expect(breadthDivergenceNote(mk(null, 50))).toBeNull();
  });
});

describe("期交所／證交所解析", () => {
  const inst = [
    { Date: "20261223", ContractCode: "小型臺指期貨", Item: "自營商", "TradingVolume(Net)": "2932", "OpenInterest(Net)": "-5156" },
    { Date: "20261223", ContractCode: "小型臺指期貨", Item: "投信", "TradingVolume(Net)": "-11", "OpenInterest(Net)": "-43" },
    { Date: "20261223", ContractCode: "小型臺指期貨", Item: "外資及陸資", "TradingVolume(Net)": "-165", "OpenInterest(Net)": "2103" },
    { Date: "20261223", ContractCode: "臺股期貨", Item: "外資及陸資", "TradingVolume(Net)": "6938", "OpenInterest(Net)": "-98603" },
  ];
  const report = [
    { Date: "20261223", Contract: "MTX", OpenInterest: "23322", TradingSession: "一般" },
    { Date: "20261223", Contract: "MTX", OpenInterest: "3151", TradingSession: "一般" },
    { Date: "20261223", Contract: "MTX", OpenInterest: "-", TradingSession: "盤後" },
  ];
  it("各契約法人部位與一般時段總未平倉（盤後列不算）", () => {
    const p = buildFuturesPositioning(inst, report)!;
    expect(p.date).toBe("2026-12-23");
    expect(p.mtx).toEqual({ foreignNetOI: 2103, foreignNetChange: -165, institutionalNetOI: -3096, institutionalNetChange: 2756, totalOI: 26473 });
    expect(p.tx?.foreignNetOI).toBe(-98603);
    expect(p.tx?.totalOI).toBeNull();
    expect(p.tmf).toBeNull();
    const g = retailGauge(p, 10);
    expect(g.raw?.value).toBe(11.69);
    expect(g.change?.value).toBe(1.69);
    expect(g.summary).toContain("反向指標");
  });
  it("P/C 比 HTML 表格", () => {
    const html = `<table><tr><th>日期</th></tr><tr><td>2026/6/30</td><td>199,066</td><td>145,119</td><td>137.17</td><td>103,194</td><td>76,481</td><td>134.93</td></tr></table>`;
    expect(parsePcRatioHtml(html)).toEqual([{ date: "2026-06-30", volumeRatio: 137.17, oiRatio: 134.93 }]);
  });
  it("MI_INDEX 漲跌家數取股票欄", () => {
    const payload = {
      tables: [
        { title: "漲跌證券數合計", fields: ["類型", "整體市場", "股票"], data: [["上漲(漲停)", "1,941(34)", "187(13)"], ["下跌(跌停)", "9,879(235)", "830(26)"], ["持平", "344", "56"]] },
      ],
    };
    expect(parseMarketBreadth(payload, "2026-12-23")).toEqual({ date: "2026-12-23", up: 187, down: 830, unchanged: 56, limitUp: 13, limitDown: 26 });
  });
  it("全市場融資加總＝Σ餘額÷Σ限額（同個股公式），限額 0 的不算", () => {
    const t = aggregateMarginTotals([
      { marginBalance: 100, marginQuota: 1000, marginBalanceChange: 10, shortBalance: 5, shortQuota: 1000, shortBalanceChange: 1, marginDate: "2026-12-23" },
      { marginBalance: 300, marginQuota: 1000, marginBalanceChange: -20, shortBalance: 15, shortQuota: 1000, shortBalanceChange: 0, marginDate: "2026-12-23" },
      { marginBalance: 50, marginQuota: 0 },
    ])!;
    expect(t.count).toBe(2);
    expect(t.marginUtilizationPercent).toBe(20);
    expect(t.prevMarginUtilizationPercent).toBe(20.5);
    expect(t.shortUtilizationPercent).toBe(1);
    expect(t.shortToMarginPercent).toBe(5);
    expect(aggregateMarginTotals([])).toBeNull();
  });
});

const day = (i: number) => new Date(Date.UTC(2026, 8, 1) + i * 86_400_000).toISOString().slice(0, 10);
const candles = (closes: number[], volume = 1000): Candle[] => closes.map((c, i) => ({ time: day(i), open: c, high: c, low: c, close: c, volume }));

describe("比較指數與法人占比", () => {
  it("個股報酬減基準同期報酬；根數略少時用實際天數", () => {
    const s = candles(Array.from({ length: 61 }, (_, i) => 100 + i));
    const b = candles(Array.from({ length: 61 }, () => 100));
    expect(relativeReturn(s, b, 20)).toEqual({ stock: round1(((160 / 140) - 1) * 100), bench: 0, diff: round1(((160 / 140) - 1) * 100), days: 20 });
    expect(relativeReturn(s.slice(1), b, 60)?.days).toBe(59);
    expect(relativeReturn(s.slice(0, 30), b, 60)).toBeNull();
  });
  it("短中期方向相反時摘要講清楚兩個天期（12/24 6488：比大盤弱卻寫近 20 日 +11.8）", () => {
    // 60 日前 100 → 20 日前 50 → 現在 55：近 20 日 +10%、近 60 日 −45%；基準持平
    const s = candles(Array.from({ length: 61 }, (_, i) => (i <= 40 ? 100 - (50 * i) / 40 : 50 + ((i - 40) * 5) / 20)));
    const b = candles(Array(61).fill(100));
    const g = relStrengthGauge(s, b, "加權指數");
    expect(g.summary).toContain("比加權指數弱");
    expect(g.summary).toContain("20／60 日平均");
    expect(g.summary).toContain("短中期方向不同：近 20 日 +10.0、近 60 日 −45.0 個百分點");
    const up = relStrengthGauge(candles(Array.from({ length: 61 }, (_, i) => 100 + i)), b, "加權指數");
    expect(up.summary).not.toContain("短中期方向不同");
  });
  it("近 n 日法人買賣超÷同期成交量；法人缺的日子不算，有資料的日子不到 8 成回 null", () => {
    const c = candles(Array(10).fill(10), 1000);
    const days = Array.from({ length: 10 }, (_, i) => (i === 5 ? { date: day(i) } : { date: day(i), foreignNet: 100, trustNet: 30, dealerNet: -30 }));
    expect(institutionalVolumeRatio(days, c, 5)).toBe(10); // 4/5 天有資料，(100×4)/(1000×4)
    expect(institutionalVolumeRatio(days, c, 10)).toBe(10);
    const sparse = days.map((d, i) => (i < 7 ? { date: d.date } : d)); // 只有最近 3 天
    expect(institutionalVolumeRatio(sparse, c, 3)).toBe(10);
    expect(institutionalVolumeRatio(sparse, c, 10)).toBeNull();
    expect(institutionalVolumeRatio([{ date: day(1) }], c, 3)).toBeNull();
  });
});

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

describe("推薦度只來自 getStockRating（唯一評等來源）", () => {
  beforeEach(() => vi.clearAllMocks());
  it("個股儀表的推薦度＝評等換算，且有呼叫 getStockRating", async () => {
    vi.mocked(getQuote).mockResolvedValue({ symbol: "AAPL", market: "US", name: "Apple", price: 100 } as never);
    vi.mocked(getChart).mockResolvedValue({ symbol: "AAPL", market: "US", range: "3m", candles: candles(Array.from({ length: 61 }, (_, i) => 100 + i)) });
    vi.mocked(getStockRating).mockResolvedValue({
      symbol: "AAPL",
      market: "US",
      name: "Apple",
      price: 100,
      computedAt: "2026-12-24T01:00:00.000Z",
      rating: { code: "avoid", supportCount: 2, againstCount: 1, label: "先不要買" },
    } as never);
    const g = await getStockGauges("AAPL", "US");
    expect(getStockRating).toHaveBeenCalledWith("AAPL", "US");
    const rec = g!.gauges.find((x) => x.key === "recommend")!;
    expect(rec.score).toBe(22);
    expect(rec.summary).toContain("本站評等：");
    // 美股沒有集保／融資：不放這些儀表
    expect(g!.gauges.map((x) => x.key).sort()).toEqual(["recommend", "relStrength"]);
    expect(getChipsRatios).not.toHaveBeenCalled();
    expect(getTwChipsHistory).not.toHaveBeenCalled();
  });
  it("評等抓不到時推薦度暫缺（不自己重算）", async () => {
    vi.mocked(getQuote).mockResolvedValue({ symbol: "2330", market: "TW", name: "台積電", price: 1000, board: "listed" } as never);
    vi.mocked(getChart).mockResolvedValue(null);
    vi.mocked(getChipsRatios).mockResolvedValue(null);
    vi.mocked(getStockRating).mockResolvedValue(null);
    const g = await getStockGauges("2330", "TW");
    const rec = g!.gauges.find((x) => x.key === "recommend")!;
    expect(rec.score).toBeNull();
    expect(rec.level).toBeNull();
    expect(g!.gauges.map((x) => x.key)).toEqual(["retail", "mainForce", "marginUse", "shortUse", "relStrength", "recommend"]);
  });
  it("即時報價抓不到時用股票清單補名稱，儀表照算；清單也沒有才回 null", async () => {
    vi.mocked(getQuote).mockResolvedValue(null);
    vi.mocked(getChart).mockResolvedValue({ symbol: "AAPL", market: "US", range: "3m", candles: candles(Array.from({ length: 61 }, (_, i) => 100 + i)) });
    vi.mocked(getStockRating).mockResolvedValue(null);
    const g = await getStockGauges("AAPL", "US");
    expect(g?.symbol).toBe("AAPL");
    expect(g?.name).toBeTruthy();
    expect(g!.gauges.map((x) => x.key)).toEqual(["relStrength"]);
    expect(await getStockGauges("ZZZZQ", "US")).toBeNull();
  });
  it("部分儀表暫缺算降級（只短快取），全部有分數才正常快取", () => {
    const gauge = (key: string, score: number | null, comps?: Array<number | null>) =>
      ({ key, score, components: comps?.map((c) => ({ label: "", score: c, text: "" })) }) as never;
    const base = { symbol: "2330", name: "台積電", market: "TW" as const, generatedAt: "", mascot: { mood: "calm" as const, line: "" } };
    expect(isDegradedStockGauges(null)).toBe(true);
    expect(isDegradedStockGauges({ ...base, gauges: [gauge("relStrength", null), gauge("recommend", 20)] })).toBe(true);
    expect(isDegradedStockGauges({ ...base, gauges: [gauge("mainForce", 50, [null, 40]), gauge("recommend", 20)] })).toBe(true);
    expect(isDegradedStockGauges({ ...base, gauges: [gauge("mainForce", 50, [60, null]), gauge("recommend", 20)] })).toBe(true);
    expect(isDegradedStockGauges({ ...base, gauges: [gauge("mainForce", 50, [60, 40]), gauge("recommend", 20)] })).toBe(false);
  });
});
