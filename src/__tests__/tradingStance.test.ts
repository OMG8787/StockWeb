import { describe, expect, it } from "vitest";
import { getTradingStance } from "@/lib/ai/tradingStance";
import { getTwTradingPhase } from "@/lib/pollingSchedule";

// 台北時間 = UTC+8。2026-10-05 是週一、10-09 週五、10-10 週六。
const tpe = (iso: string) => new Date(`${iso}+08:00`);

describe("getTwTradingPhase／getTradingStance（假時鐘）", () => {
  it("08:45 開盤前 → 今日建議、今天開盤立場", () => {
    const s = getTradingStance(tpe("2026-10-05T08:45:00"));
    expect(getTwTradingPhase(tpe("2026-10-05T08:45:00"))).toBe("pre-open");
    expect(s.briefMode).toBe("today");
    expect(s.briefTitle).toBe("今日建議");
    expect(s.stanceLine).toContain("今天開盤");
  });

  it("10:00 盤中 → 今日建議、盤中立場", () => {
    const s = getTradingStance(tpe("2026-10-05T10:00:00"));
    expect(s.phase).toBe("intraday");
    expect(s.briefTitle).toBe("今日建議");
    expect(s.stanceLine).toContain("盤中");
  });

  it("13:30 與 14:29 → 盤後定價立場（以收盤價成交），標題仍是今日建議", () => {
    for (const t of ["2026-10-05T13:30:00", "2026-10-05T14:29:00"]) {
      const s = getTradingStance(tpe(t));
      expect(s.phase).toBe("after-hours-fixed");
      expect(s.briefTitle).toBe("今日建議");
      expect(s.stanceLine).toContain("盤後定價");
      expect(s.stanceLine).toContain("收盤價成交");
    }
  });

  it("13:29 仍是盤中", () => {
    expect(getTwTradingPhase(tpe("2026-10-05T13:29:00"))).toBe("intraday");
  });

  it("週一 14:30 → 明日操作建議，立場是明天 10/6（週二）整個交易時段（開盤與盤中）", () => {
    const s = getTradingStance(tpe("2026-10-05T14:30:00"));
    expect(s.phase).toBe("after-close");
    expect(s.briefMode).toBe("next-open");
    expect(s.briefTitle).toBe("明日操作建議");
    expect(s.nextOpenLabel).toBe("10/6（週二）");
    expect(s.stanceLine).toContain("明天交易時段（開盤與盤中）要不要買");
    expect(s.stanceLine).toContain("明天開盤或盤中可分批買");
    expect(s.stanceLine).toContain("「開盤沒有可直接買的」");
  });

  it("週五 15:00 → 下個交易日操作建議（10/12 週一）", () => {
    const s = getTradingStance(tpe("2026-10-09T15:00:00"));
    expect(s.briefTitle).toBe("下個交易日操作建議");
    expect(s.nextOpenLabel).toBe("10/12（週一）");
  });

  it("週六 → 週末、下個交易日操作建議", () => {
    const s = getTradingStance(tpe("2026-10-10T11:00:00"));
    expect(s.phase).toBe("weekend");
    expect(s.briefMode).toBe("next-open");
    expect(s.briefTitle).toBe("下個交易日操作建議");
    expect(s.nextOpenLabel).toBe("10/12（週一）");
  });

  it("週二凌晨 01:00 → 開盤前、今日建議（快取 key 依模式區分，不沿用前一晚的明日開盤版）", () => {
    const s = getTradingStance(tpe("2026-10-06T01:00:00"));
    expect(s.phase).toBe("pre-open");
    expect(s.briefMode).toBe("today");
  });
  it("台股休市日：12/24 收盤後的下一個交易日跳過 12/25 行憲紀念日＝12/28（週一）；12/25 當天是休市立場", () => {
    const after = getTradingStance(tpe("2026-12-24T15:00:00"));
    expect(after.nextOpenLabel).toBe("12/28（週一）");
    expect(after.briefTitle).not.toContain("明日");
    const holiday = getTradingStance(tpe("2026-12-25T10:00:00"));
    expect(holiday.phase).toBe("weekend");
    expect(holiday.briefMode).toBe("next-open");
    expect(holiday.nextOpenLabel).toBe("12/28（週一）");
  });
});
