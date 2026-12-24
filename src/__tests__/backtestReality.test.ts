import { describe, expect, it } from "vitest";
import type { Candle } from "@/lib/data/types";
import { informationFromExcess, runBacktest } from "@/lib/strategy/backtest";
import { DEFAULT_STRATEGY_CONFIG, type StrategyConfig, type UserIndicator } from "@/lib/strategy/engine";
import { isTwEtfCode, lockedLimit, twLimitPrices } from "@/lib/strategy/twPriceLimit";

function day(i: number) {
  return new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
}
function mk(closes: number[], opens?: number[]): Candle[] {
  return closes.map((c, i) => {
    const o = opens?.[i] ?? c;
    return { time: day(i), open: o, high: Math.max(o, c) * 1.01, low: Math.min(o, c) * 0.99, close: c, volume: 1000 };
  });
}
const up: UserIndicator = { id: "ma", name: "站上 5 日線", typeId: "price_vs_ma", params: { period: 5, op: "gt" } };
const dn: UserIndicator = { id: "dn", name: "跌破 5 日線", typeId: "price_vs_ma", params: { period: 5, op: "lt" } };
const cfg: StrategyConfig = { ...DEFAULT_STRATEGY_CONFIG, buy: { ids: ["ma"], match: 0 }, sell: { ids: ["dn"], match: 1 }, stopLossPct: 0, takeProfitPct: 0, positionPct: 50, maxPositions: 2 };

describe("台股漲跌停價", () => {
  it("證交所公告範例：收盤 40.6 → 漲停 44.65、跌停 36.55；各升降單位區間", () => {
    expect(twLimitPrices(40.6)).toEqual({ up: 44.65, down: 36.55 });
    expect(twLimitPrices(100)).toEqual({ up: 110, down: 90 });
    expect(twLimitPrices(9.5)).toEqual({ up: 10.45, down: 8.55 });
    expect(twLimitPrices(1000)).toEqual({ up: 1100, down: 900 });
    expect(twLimitPrices(0)).toBeNull();
  });
  it("ETF 升降單位較細：未滿 50 元 0.01、50 元以上 0.05", () => {
    expect(twLimitPrices(40.6, true)).toEqual({ up: 44.66, down: 36.54 });
    expect(twLimitPrices(88.6, true)).toEqual({ up: 97.45, down: 79.75 });
    expect(twLimitPrices(88.6)).toEqual({ up: 97.4, down: 79.8 });
    expect(isTwEtfCode("0050")).toBe(true);
    expect(isTwEtfCode("00631L")).toBe(true);
    expect(isTwEtfCode("2330")).toBe(false);
  });
  it("一價到底且達漲／跌停才算鎖死", () => {
    expect(lockedLimit(100, { open: 110, high: 110, low: 110, close: 110 })).toBe("up");
    expect(lockedLimit(100, { open: 90, high: 90, low: 90, close: 90 })).toBe("down");
    expect(lockedLimit(100, { open: 110, high: 110, low: 105, close: 108 })).toBeNull(); // 開漲停但打開了
    expect(lockedLimit(100, { open: 105, high: 105, low: 105, close: 105 })).toBeNull(); // 一價但不在漲跌停
  });
});

describe("回測：漲跌停鎖死", () => {
  // 40 天盤整 100，第 40 天起站上 5 日線；第 41 天（成交日）開盤鎖死漲停 111（前收 101 × 1.1 = 111.1 → 111.1 靠檔 0.5＝111）
  const closes = [...Array.from({ length: 40 }, () => 100), 101, 111, 112, 113, 114, 115, 116, 117, 118, 119];
  const base = mk(closes);
  const locked = base.map((c, i) => (i === 41 ? { ...c, open: 111, high: 111, low: 111, close: 111 } : c));
  it("漲停鎖死買不到，順延到下一個可成交日，並記錄擋單", () => {
    const series = (cs: Candle[]) => [{ symbol: "AAA", market: "TW" as const, name: "測試", candles: cs }];
    const r = runBacktest({ cfg, indicators: [up, dn], series: series(locked), bench: null, startDay: base[35].time, initialCash: 1_000_000 });
    const free = runBacktest({ cfg, indicators: [up, dn], series: series(base), bench: null, startDay: base[35].time, initialCash: 1_000_000 });
    expect(free.trades.find((t) => t.side === "buy")!.day).toBe(base[41].time);
    expect(r.trades.find((t) => t.side === "buy")!.day).toBe(base[42].time);
    expect(r.limitBlocked.buys).toBe(1);
    expect(r.limitBlocked.events[0]).toMatchObject({ day: base[41].time, symbol: "AAA", side: "buy", limit: "up" });
    expect(free.limitBlocked).toEqual({ buys: 0, sells: 0, events: [] });
  });
  it("美股沒有漲跌停限制", () => {
    const r = runBacktest({ cfg, indicators: [up, dn], series: [{ symbol: "AAA", market: "US", name: "t", candles: locked }], bench: null, startDay: base[35].time, initialCash: 1_000_000 });
    expect(r.limitBlocked.buys).toBe(0);
    expect(r.trades.find((t) => t.side === "buy")!.day).toBe(base[41].time);
  });
  it("跌停鎖死賣不掉，順延到下一個可成交日", () => {
    // 先漲後跌：持有後跌破 5 日線；賣出日開盤鎖死跌停
    const cs = [...Array.from({ length: 40 }, () => 100), 101, 102, 103, 104, 105, 106, 107, 108, 100, 90, 85, 80, 75, 70];
    const free = mk(cs);
    const r0 = runBacktest({ cfg, indicators: [up, dn], series: [{ symbol: "BBB", market: "TW", name: "b", candles: free }], bench: null, startDay: free[35].time, initialCash: 1_000_000 });
    const firstSell = r0.trades.find((t) => t.side === "sell")!;
    const si = free.findIndex((c) => c.time === firstSell.day);
    const lk = free.map((c, i) => (i === si ? { ...c, open: twLimitPrices(free[i - 1].close)!.down, high: twLimitPrices(free[i - 1].close)!.down, low: twLimitPrices(free[i - 1].close)!.down, close: twLimitPrices(free[i - 1].close)!.down } : c));
    const r = runBacktest({ cfg, indicators: [up, dn], series: [{ symbol: "BBB", market: "TW", name: "b", candles: lk }], bench: null, startDay: free[35].time, initialCash: 1_000_000 });
    expect(r.limitBlocked.sells).toBe(1);
    expect(r.trades.find((t) => t.side === "sell")!.day > firstSell.day).toBe(true);
  });
});

describe("回測：超額報酬、資訊比率、分段", () => {
  it("資訊比率用固定數列手算：[0.01,0.03,0.02,0.02] → 平均 0.02、樣本標準差 √(0.0002/3)", () => {
    const ex = [0.01, 0.03, 0.02, 0.02];
    const sd = Math.sqrt(0.0002 / 3);
    const r = informationFromExcess(ex);
    expect(r.informationRatio!).toBeCloseTo((0.02 * 252) / (sd * Math.sqrt(252)), 9);
    expect(r.trackingErrorPct!).toBeCloseTo(sd * Math.sqrt(252) * 100, 9);
    expect(informationFromExcess([0.01])).toEqual({ informationRatio: null, trackingErrorPct: null });
    expect(informationFromExcess([0.01, 0.01]).informationRatio).toBeNull();
  });
  const closes = [...Array.from({ length: 40 }, () => 100), ...Array.from({ length: 30 }, (_, i) => 101 + i), ...Array.from({ length: 20 }, (_, i) => 130 - i * 2)];
  const cs = mk(closes);
  const bench = mk(Array.from({ length: 90 }, (_, i) => 100 + i * 0.3 + (i % 3)));
  const input = { cfg, indicators: [up, dn], series: [{ symbol: "CCC", market: "TW" as const, name: "c", candles: cs }], bench, startDay: cs[35].time, initialCash: 1_000_000 };
  it("超額報酬＝總報酬−0050；沒給 splitDay 就沒有 segments", () => {
    const r = runBacktest(input);
    expect(r.excessReturnPct).toBeCloseTo(r.totalReturnPct - r.benchReturnPct!, 9);
    expect(r.informationRatio).not.toBeNull();
    expect(r.trackingErrorPct!).toBeGreaterThan(0);
    expect(r.segments).toBeUndefined();
    expect(runBacktest({ ...input, bench: null }).excessReturnPct).toBeNull();
    expect(runBacktest({ ...input, bench: null }).informationRatio).toBeNull();
    expect(r.stats.costPct).toBeCloseTo((r.stats.fees / 1_000_000) * 100, 9);
  });
  it("0050 缺一天：那天不計入資訊比率（不拿填補價充數）", () => {
    const full = runBacktest(input);
    const gap = runBacktest({ ...input, bench: bench.filter((_, i) => i !== 50) });
    expect(gap.informationRatio).not.toBeNull();
    expect(gap.informationRatio).not.toBe(full.informationRatio);
  });
  it("splitDay 分成樣本內／樣本外：兩段複利後等於全期報酬、交易數加總一致", () => {
    const r = runBacktest({ ...input, splitDay: cs[60].time });
    expect(r.segments).toHaveLength(2);
    const [a, b] = r.segments!;
    expect(a.label).toBe("樣本內");
    expect(b.label).toBe("樣本外");
    expect(a.end < b.start).toBe(true);
    expect(b.start).toBe(cs[60].time);
    expect(a.tradingDays + b.tradingDays).toBe(r.tradingDays);
    expect(((1 + a.returnPct / 100) * (1 + b.returnPct / 100) - 1) * 100).toBeCloseTo(r.totalReturnPct, 6);
    expect(((1 + a.benchReturnPct! / 100) * (1 + b.benchReturnPct! / 100) - 1) * 100).toBeCloseTo(r.benchReturnPct!, 6);
    expect(a.excessReturnPct).toBeCloseTo(a.returnPct - a.benchReturnPct!, 9);
    expect(a.trades + b.trades).toBe(r.trades.length);
    expect(a.sells + b.sells).toBe(r.stats.sells);
    expect(a.maxDrawdownPct).toBeLessThanOrEqual(0);
  });
  it("切點落在回測區間外：不分段", () => {
    expect(runBacktest({ ...input, splitDay: "2000-01-01" }).segments).toBeUndefined();
    expect(runBacktest({ ...input, splitDay: "2099-01-01" }).segments).toBeUndefined();
  });
});
