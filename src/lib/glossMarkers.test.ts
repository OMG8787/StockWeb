import { describe, expect, it } from "vitest";
import { createFirstSeen, MARK_SIZE, markPosition } from "./glossMarkers";
import { findTerms } from "./glossary";
import { RRG_TAIL, RRG_WINDOW } from "./market/rrg";
import { RRG_GUIDE } from "./market/rrgGuide";
import { RRG_PLAN_RULES, RRG_SUMMARY_RULES } from "./market/rrgSummary";

describe("glossMarkers", () => {
  it("同區塊同名詞只標第一次，不同區塊各自算", () => {
    const first = createFirstSeen<object>();
    const a = {};
    const b = {};
    expect([first(a, "KD"), first(a, "KD"), first(a, "RSI"), first(b, "KD")]).toEqual([true, false, true, true]);
  });

  it("圖示在文字右上角，且不超出畫面寬度", () => {
    expect(markPosition({ left: 10, top: 100, right: 50 }, 375)).toEqual({ left: 50, top: 100 - Math.round(MARK_SIZE * 0.7) });
    expect(markPosition({ left: 340, top: 20, right: 375 }, 375).left).toBe(375 - MARK_SIZE);
  });

  it("類股輪動的名詞都查得到", () => {
    for (const t of ["改善象限", "領先象限", "轉弱象限", "落後象限", "相對強度", "相對動能", "RS-Ratio", "RS-Momentum", "尾跡", "法人資金流入", "法人資金流出", "成交比重", "弱轉強", "強轉弱"])
      expect(findTerms(t)[0]?.end, t).toBe(t.length);
  });

  it("怎麼看這張圖的數字與規則取自程式常數", () => {
    const text = RRG_GUIDE.flatMap((s) => s.lines).join("\n");
    expect(text).toContain(`${RRG_WINDOW} 週`);
    expect(text).toContain(`${RRG_TAIL} 週`);
    expect(text).toContain(`${RRG_SUMMARY_RULES.flowMinAmount.TWSE / 1e8} 億`);
    expect(text).toContain(`${RRG_SUMMARY_RULES.flowMinAmount.TPEX / 1e8} 億`);
    for (const r of RRG_PLAN_RULES) expect(text).toContain(r);
  });
});
