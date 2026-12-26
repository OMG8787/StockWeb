import { describe, expect, it } from "vitest";
import type { Candle } from "@/lib/data/types";
import { backtestWindow, runBacktest } from "@/lib/strategy/backtest";
import { normalizeStrategyConfig, type UserIndicator } from "@/lib/strategy/engine";
import { historyFromSeries, HISTORY_POOL } from "@/lib/strategy/historyTest";

const days: string[] = [];
for (let t = Date.parse("2022-10-03T00:00:00Z"); t <= Date.parse("2026-12-24T00:00:00Z"); t += 86_400_000) {
  const d = new Date(t);
  if (d.getUTCDay() % 6) days.push(d.toISOString().slice(0, 10));
}
const candles = (phase: number): Candle[] =>
  days.map((time, i) => {
    const c = 100 + 10 * Math.sin((i + phase) / 9) + i / 50;
    return { time, open: c, high: c + 1, low: c - 1, close: c, volume: 1000 };
  }, 60_000);
const series = HISTORY_POOL.map((symbol, i) => ({ symbol, market: "TW" as const, name: symbol, candles: candles(i) }));
const ind: UserIndicator[] = [{ id: "up", name: "收盤站上5日線", typeId: "price_vs_ma", params: { period: 5, op: "gt" } }];
const cfg = normalizeStrategyConfig({ buy: { ids: ["up"], match: 0 }, sell: { ids: [], match: 0 }, maxHoldDays: 10 }, new Set(["up"]));
// 0050 比個股少最後一天（小奧 FBaa81f5… 的狀況）
const bench = candles(3).slice(0, -1);

describe("策略歷年回測結果可複現", () => {
  it("公開股票清單、splitDay、0050 起訖價；0050 慢一天時回測截到同一天並註明；手動回測同參數結果一致", async () => {
    const r = await historyFromSeries(cfg, ind, series, bench);
    expect(r.symbolList).toEqual([...HISTORY_POOL]);
    expect(r).toMatchObject({ symbols: 20, end: "2026-12-23", dataLastDay: "2026-12-24", splitDay: "2025-12-23", benchEndDay: "2026-12-23", benchEndClose: bench.at(-1)!.close });
    expect(r.benchStartDay).toBe(r.start);
    expect(r.note).toContain("0050 日K只到 2026-12-23");
    expect(((r.benchEndClose! / r.benchStartOpen!) - 1) * 100).toBeCloseTo(r.benchReturnPct!, 0);

    // 之後資料補齊：POST /api/strategy/backtest 帶 endDay＝end
    const w = backtestWindow(series, candles(3), r.years, r.end)!;
    const m = runBacktest({ cfg, indicators: ind, series: w.series, bench: w.bench, startDay: w.startDay, initialCash: r.initialCash, splitDay: r.splitDay });
    expect([m.start, m.end]).toEqual([r.start, r.end]);
    expect(m.totalReturnPct).toBeCloseTo(r.totalReturnPct, 0);
    expect(m.maxDrawdownPct).toBeCloseTo(r.maxDrawdownPct, 0);
    expect(m.benchReturnPct).toBeCloseTo(r.benchReturnPct!, 0);
  }, 60_000);
});
