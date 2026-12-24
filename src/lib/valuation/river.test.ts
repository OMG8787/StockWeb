import { describe, expect, it } from "vitest";
import { buildRiver, levelFor, percentRank, percentileOf, valuationConclusion, type ValuationRow } from "./river";

// 100 個交易日：本益比 10..19.9（線性）、殖利率 5..0.05
function mk(): { rows: ValuationRow[]; closes: Map<string, number> } {
  const rows: ValuationRow[] = [];
  const closes = new Map<string, number>();
  for (let i = 0; i < 100; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    rows.push({ date: d, per: 10 + i * 0.1, yieldPct: 5 - i * 0.05 });
    closes.set(d, 100);
  }
  return { rows, closes };
}

describe("百分位", () => {
  it("線性內插", () => {
    expect(percentileOf([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentileOf([1, 2, 3, 4, 5], 20)).toBeCloseTo(1.8);
  });
  it("百分位排名", () => expect(percentRank([1, 2, 3, 4], 2)).toBe(50));
  it("五級：本益比高＝貴、殖利率高＝便宜", () => {
    expect(levelFor("per", 45)).toBe("中間");
    expect(levelFor("per", 90)).toBe("昂貴");
    expect(levelFor("yield", 30)).toBe("偏貴");
    expect(levelFor("yield", 90)).toBe("便宜");
  });
});

describe("河流帶", () => {
  const { rows, closes } = mk();
  const per = buildRiver("per", rows, closes);
  it("6 條線、本益比由低到高", () => {
    expect(per.lines.length).toBe(6);
    expect(per.lines[0].multiple).toBe(10);
    expect(per.lines[5].multiple).toBe(19.9);
    expect(per.lines[2].multiple).toBeCloseTo(13.96, 2); // 40 百分位：10 + 0.4*99*0.1=13.96
  });
  it("月點：最後一個月 EPS＝收盤÷本益比，帶價＝EPS×倍數", () => {
    const last = per.points[per.points.length - 1];
    expect(last.date).toBe(rows[99].date);
    expect(last.base).toBeCloseTo(100 / 19.9, 6);
    expect(last.bands[0]).toBeCloseTo((100 / 19.9) * 10, 6);
    expect(last.bands[5]).toBeCloseTo(100, 6);
    for (let i = 1; i < 6; i++) expect(last.bands[i]).toBeGreaterThan(last.bands[i - 1]);
  });
  it("殖利率河流：價格由低到高、最低價用最高殖利率", () => {
    const y = buildRiver("yield", rows, closes);
    const last = y.points[y.points.length - 1];
    expect(y.lines[0].multiple).toBe(5);
    expect(last.base).toBeCloseTo((100 * 0.05) / 100, 6);
    for (let i = 1; i < y.lines.length; i++) expect(last.bands[i]).toBeGreaterThan(last.bands[i - 1]);
    expect(y.current!.level).toBe("昂貴"); // 殖利率最低 0.05% → 百分位 1 → 貴
  });
  it("目前位置與結論措辭", () => {
    expect(per.current).toEqual({ value: 19.9, percentile: 100, level: "昂貴" });
    expect(valuationConclusion(per.current, null)).toContain("目前本益比 19.9 倍，在近 5 年第 100 百分位（昂貴）");
    expect(valuationConclusion({ value: 23.2, percentile: 45, level: "中間" }, { value: 1, percentile: 30, level: "偏貴" })).toBe(
      "目前本益比 23.2 倍，在近 5 年第 45 百分位（中間）；殖利率 1.0%，在第 30 百分位（偏貴）。落在自己的歷史中間，僅供參考，不是買賣建議。"
    );
  });
  it("虧損月份略過", () => {
    const r2 = rows.map((r, i) => (i >= 70 && i < 90 ? { ...r, per: null } : r));
    const out = buildRiver("per", r2, closes);
    expect(out.skippedMonths).toBeGreaterThan(0);
    expect(out.points.every((p) => p.base > 0)).toBe(true);
  });
  it("歷史太短不給線與位置", () => {
    const short = buildRiver("per", rows.slice(0, 30), closes);
    expect(short.lines.length).toBe(0);
    expect(short.current).toBeNull();
  });
});
