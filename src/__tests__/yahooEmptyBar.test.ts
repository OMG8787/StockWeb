import { describe, expect, it } from "vitest";
import { emptyDailyBarIndexes, fillDailyBarsFromHourly, type YahooChartResult } from "@/lib/data/us";

const ET = -18000;
const at = (iso: string) => Date.parse(iso) / 1000;

// 重現 2026-12-24 Yahoo 美股日 K：12/22 整根 null，12/23 是當天
function daily(): YahooChartResult {
  return {
    meta: { symbol: "NVDA", regularMarketPrice: 140.81, regularMarketTime: at("2026-12-23T21:00:00Z"), gmtoffset: ET },
    timestamp: [at("2026-12-21T14:30:00Z"), at("2026-12-22T14:30:00Z"), at("2026-12-23T14:30:00Z")],
    indicators: {
      quote: [
        {
          open: [144, null, 136],
          high: [145.93, null, 141.15],
          low: [140, null, 135.5],
          close: [141.44, null, 140.81],
          volume: [100, null, 120],
        },
      ],
    },
  } as unknown as YahooChartResult;
}

function hourly(): YahooChartResult {
  const ts = ["14:30", "15:30", "20:30"].map((h) => at(`2026-12-22T${h}:00Z`));
  return {
    meta: { symbol: "NVDA", regularMarketPrice: 140.81, gmtoffset: ET },
    timestamp: [at("2026-12-21T20:30:00Z"), ...ts, at("2026-12-23T15:30:00Z")],
    indicators: {
      quote: [
        {
          open: [141, 135.99, 135.5, 135.1, 137],
          high: [142, 136.5, 135.9, 135.3, 138],
          low: [141, 134.0, 134.1, 134.8, 136],
          close: [141.44, 135.41, 134.1, 134.91, 137.5],
          volume: [10, 30, 20, 25, 40],
        },
      ],
    },
  } as unknown as YahooChartResult;
}

describe("Yahoo 日 K 整根空的時候用小時線補", () => {
  it("找出空的那根，但不含正在交易的當天", () => {
    expect(emptyDailyBarIndexes(daily())).toEqual([1]);
    const d = daily();
    const q = d.indicators.quote[0];
    q.open[2] = q.high[2] = q.low[2] = q.close[2] = null;
    expect(emptyDailyBarIndexes(d)).toEqual([1]); // 當天還沒成形不算缺漏
  });

  it("補成那天的開高低收量，昨收變回 12/22 的 134.91", () => {
    const d = daily();
    expect(fillDailyBarsFromHourly(d, hourly())).toBe(1);
    const q = d.indicators.quote[0];
    expect([q.open[1], q.high[1], q.low[1], q.close[1], q.volume[1]]).toEqual([135.99, 136.5, 134.0, 134.91, 75]);
    expect(emptyDailyBarIndexes(d)).toEqual([]);
  });

  it("小時線也沒有那天就維持原狀", () => {
    const d = daily();
    const h = hourly();
    h.timestamp = [at("2026-12-21T20:30:00Z")];
    expect(fillDailyBarsFromHourly(d, h)).toBe(0);
    expect(d.indicators.quote[0].close[1]).toBeNull();
  });
});
