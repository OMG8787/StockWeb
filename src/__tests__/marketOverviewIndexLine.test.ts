import { describe, expect, it } from "vitest";
import { formatIndexLine, formatIndexLineAt } from "@/lib/ai/marketOverview";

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

/** 2026-12-24 Muse 回報：08:31 試撮時的快報寫「加權收在 37271.13（+0點，+0%）」，開盤後還掛著。 */
describe("formatIndexLineAt：台股試撮時明講尚未開盤", () => {
  const taiex = { name: "台股加權指數", price: 37271.13, change: 0, changePercent: 0, market: "TW" as const };
  it("08:40（試撮）：寫上一交易日收盤、不寫 +0%", () => {
    const line = formatIndexLineAt(taiex, new Date("2026-12-24T00:40:00Z"));
    expect(line).toContain("尚未開盤");
    expect(line).not.toContain("+0%");
  });
  it("10:00（盤中）與美股：照原本格式", () => {
    expect(formatIndexLineAt({ ...taiex, change: 656.03, changePercent: 1.76, price: 37927.16 }, new Date("2026-12-24T02:00:00Z"))).toBe("台股加權指數：37927.16（+656.03點，+1.76%）");
    expect(formatIndexLineAt({ name: "S&P 500", price: 7000, change: 0, changePercent: 0, market: "US" }, new Date("2026-12-24T00:40:00Z"))).toBe("S&P 500：7000（+0點，+0%）");
  });
});
