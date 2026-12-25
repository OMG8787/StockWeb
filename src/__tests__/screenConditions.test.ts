import { describe, expect, it } from "vitest";
import { evaluateIndicator, normalizeParams, type EvalContext } from "@/lib/strategy/indicatorCatalog";
import { summarizePerPercentile } from "@/lib/data/valuationHistory";
import { buildRiver, type ValuationRow } from "@/lib/valuation/river";
import { unsupportedIndicators } from "@/lib/strategy/backtest";
import { DEFAULT_STRATEGY_CONFIG } from "@/lib/strategy/engine";

const ctx = (extra: Partial<EvalContext>): EvalContext => ({ symbol: "2330", market: "TW", candles: [], ...extra });
const run = (id: string, raw: Record<string, unknown>, c: EvalContext) => evaluateIndicator(id, normalizeParams(id, raw), c);

const holding = (cur: number, prev?: number) => ({ date: "2026-12-18", holders: 1, shares: 1, holdingPercent: cur, prevHoldingPercent: prev });

describe("大戶持股增減", () => {
  it("增加／減少幾個百分點（含剛好等於門檻、浮點誤差）", () => {
    const up = ctx({ majorHolding: holding(45.3, 44.8) });
    expect(run("major_holding_change", { dir: "up", value: 0.5 }, up).pass).toBe(true);
    expect(run("major_holding_change", { dir: "up", value: 0.6 }, up).pass).toBe(false);
    expect(run("major_holding_change", { dir: "down", value: 0 }, up).pass).toBe(false);
    expect(run("major_holding_change", { dir: "down", value: 0.5 }, ctx({ majorHolding: holding(44.3, 44.8) })).pass).toBe(true);
    // 沒變不算增加也不算減少
    expect(run("major_holding_change", { dir: "up", value: 0 }, ctx({ majorHolding: holding(44.8, 44.8) })).pass).toBe(false);
  });
  it("沒有資料或沒有上一週＝資料不足；美股不適用", () => {
    expect(run("major_holding_change", {}, ctx({})).pass).toBeNull();
    const r = run("major_holding_change", {}, ctx({ majorHolding: holding(45) }));
    expect(r.pass).toBeNull();
    expect(r.detail).toContain("資料不足");
    expect(run("major_holding_change", {}, ctx({ market: "US", majorHolding: holding(46, 45) })).pass).toBeNull();
  });
});

/** 6 年份、每 3 天一筆；前 5 年本益比 30、最近一年 10→20 遞增 */
function rows(latestPer: number | null = 15): ValuationRow[] {
  const out: ValuationRow[] = [];
  const end = Date.UTC(2026, 11, 24);
  for (let i = 730; i >= 0; i--) {
    const date = new Date(end - i * 3 * 86_400_000).toISOString().slice(0, 10);
    out.push({ date, per: i === 0 ? latestPer : i < 122 ? 10 + (122 - i) * (10 / 122) : 30, yieldPct: 3 });
  }
  return out;
}

describe("本益比百分位", () => {
  it("看的年數不同，百分位不同；5 年與河流圖同一個算法", () => {
    const s = summarizePerPercentile(rows())!;
    expect(s.per).toBe(15);
    expect(s.byYears[1]!.percentile).toBeLessThan(60);
    expect(s.byYears[5]!.percentile).toBeLessThan(s.byYears[1]!.percentile);
    const fiveYears = rows().filter((r) => r.date >= "2021-12-24");
    expect(s.byYears[5]!.percentile).toBe(buildRiver("per", fiveYears, new Map()).current!.percentile);
  });
  it("低於／高於門檻", () => {
    const c = ctx({ perPercentile: summarizePerPercentile(rows()) });
    expect(run("pe_percentile", { years: 5, op: "lt", value: 30 }, c).pass).toBe(true);
    expect(run("pe_percentile", { years: 5, op: "gt", value: 30 }, c).pass).toBe(false);
  });
  it("虧損、歷史太短、抓不到＝資料不足", () => {
    expect(run("pe_percentile", {}, ctx({})).pass).toBeNull();
    const loss = run("pe_percentile", {}, ctx({ perPercentile: summarizePerPercentile(rows(null)) }));
    expect(loss.pass).toBeNull();
    expect(loss.detail).toContain("虧損");
    expect(run("pe_percentile", {}, ctx({ perPercentile: summarizePerPercentile(rows().slice(-30)) })).pass).toBeNull();
    expect(summarizePerPercentile([])).toBeNull();
  });
});

describe("回測", () => {
  it("兩個條件都列為不能回測", () => {
    const indicators = ["major_holding_change", "pe_percentile"].map((typeId) => ({ id: typeId, name: typeId, typeId, params: normalizeParams(typeId, {}) }));
    const cfg = { ...DEFAULT_STRATEGY_CONFIG, buy: { ids: indicators.map((i) => i.id), match: 0 } };
    expect(unsupportedIndicators(cfg, indicators)).toEqual(["major_holding_change", "pe_percentile"]);
  });
});
