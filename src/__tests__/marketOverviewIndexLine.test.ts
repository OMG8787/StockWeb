import { describe, expect, it } from "vitest";
import { formatIndexLine } from "@/lib/ai/marketOverview";

/** 2026-12-23 Muse 回報：快報把加權跌 1,396.36 點寫成 1,344.45 點——AI 只拿到百分比、自己算點數。 */
describe("formatIndexLine：點數由程式給", () => {
  it("跌：附點數與百分比", () => {
    expect(formatIndexLine({ name: "加權指數", price: 37271.13, change: -1396.36, changePercent: -3.61 })).toBe("加權指數：37271.13（-1396.36點，-3.61%）");
  });
  it("漲：帶正號；浮點誤差四捨五入到小數 2 位", () => {
    expect(formatIndexLine({ name: "費城半導體", price: 10000, change: 12.3400000001, changePercent: 0.12 })).toBe("費城半導體：10000（+12.34點，+0.12%）");
  });
  it("漲跌點數缺值：只給百分比，不編數字", () => {
    expect(formatIndexLine({ name: "X", price: 1, change: Number.NaN, changePercent: 0 })).toBe("X：1（0%）");
  });
});
