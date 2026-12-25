import { describe, expect, it } from "vitest";
import {
  getMarketStatus,
  isTwTradingDay,
  lastSessionOpenMs,
  nextTwTradingDay,
  prevTwTradingDay,
  twClosedReason,
  twHolidayName,
  weekendNoteForAi,
} from "@/lib/marketStatus";
import { TW_HOLIDAY_YEARS, TW_MARKET_HOLIDAYS } from "@/lib/twHolidayData";
import { actionBriefSlot } from "@/lib/ai/aiSchedule";
import { runIntradaySimChecks } from "@/lib/strategy/simIntraday";

/** 台北時間 → Date */
const tpe = (s: string) => new Date(`${s}+08:00`);

describe("台股休市日（證交所公告）", () => {
  it("2026-12-25 行憲紀念日 09:20：台股與興櫃都是休市，美股不受影響", () => {
    const now = tpe("2026-12-25T09:20:00");
    expect(twHolidayName(now)).toBe("行憲紀念日");
    expect(isTwTradingDay(now)).toBe(false);
    expect(getMarketStatus("TW", now)).toBe("closed");
    expect(getMarketStatus("TW-EMERGING", now)).toBe("closed");
    expect(getMarketStatus("TW", tpe("2026-12-25T08:40:00"))).toBe("closed"); // 沒有試撮
    expect(twClosedReason(now)).toBe("台股休市（行憲紀念日）");
    expect(nextTwTradingDay(now)).toBe("2026-12-28");
    expect(prevTwTradingDay(now)).toBe("2026-12-24");
  });

  it("一般交易日照常：12/24 盤中 open、08:40 試撮", () => {
    expect(isTwTradingDay(tpe("2026-12-24T10:00:00"))).toBe(true);
    expect(getMarketStatus("TW", tpe("2026-12-24T10:00:00"))).toBe("open");
    expect(getMarketStatus("TW", tpe("2026-12-24T08:40:00"))).toBe("pre-market");
    expect(twClosedReason(tpe("2026-12-24T10:00:00"))).toBeNull();
  });

  it("週末與跨年：12/31 的下一個交易日跳過元旦與週末＝2027-01-04", () => {
    expect(twClosedReason(tpe("2026-12-26T10:00:00"))).toBe("台股休市（週末）");
    expect(nextTwTradingDay(tpe("2026-12-31T10:00:00"))).toBe("2027-01-04");
    expect(prevTwTradingDay(tpe("2027-01-04T10:00:00"))).toBe("2026-12-31");
  });

  it("春節前結算交割日也算休市（只交割、不交易）", () => {
    expect(twHolidayName(tpe("2027-02-02T10:00:00"))).toBe("結算交割日（無交易）");
    expect(getMarketStatus("TW", tpe("2027-02-02T10:00:00"))).toBe("closed");
    expect(nextTwTradingDay(tpe("2027-02-01T10:00:00"))).toBe("2027-02-11");
  });

  it("「開始交易日」「最後交易日」不是休市日，週末不列", () => {
    expect(TW_MARKET_HOLIDAYS["2027-01-04"]).toBeUndefined();
    expect(TW_MARKET_HOLIDAYS["2027-02-01"]).toBeUndefined();
    for (const d of Object.keys(TW_MARKET_HOLIDAYS)) {
      const wd = new Date(`${d}T12:00:00+08:00`).getUTCDay();
      expect(wd === 0 || wd === 6, d).toBe(false);
    }
  });

  it("lastSessionOpenMs 跳過休市日：12/28 08:00 的上一個開盤是 12/24 09:00", () => {
    expect(lastSessionOpenMs("TW", tpe("2026-12-28T08:00:00"))).toBe(tpe("2026-12-24T09:00:00").getTime());
    expect(lastSessionOpenMs("TW", tpe("2026-12-25T10:00:00"))).toBe(tpe("2026-12-24T09:00:00").getTime());
  });

  it("AI 提示：休市日要說最近一個交易日，不可說今天", () => {
    const note = weekendNoteForAi(tpe("2026-12-25T10:00:00"));
    expect(note).toContain("行憲紀念日");
    expect(note).toContain("12/24");
    expect(note).toContain("2026-12-28");
    expect(weekendNoteForAi(tpe("2026-12-24T10:00:00"))).toBe("");
  });

  it("AI 重寫時點：休市日用假日時點（不會在 09:00～13:30 每半小時重寫）", () => {
    expect(actionBriefSlot(tpe("2026-12-25T10:05:00")).time).toBe("08:30");
    expect(actionBriefSlot(tpe("2026-12-24T10:05:00")).time).toBe("10:00");
  });

  it("模擬倉盤中掃描：休市日直接略過並寫原因", async () => {
    expect(await runIntradaySimChecks(tpe("2026-12-25T10:00:00"))).toBe("略過：台股休市（行憲紀念日）");
  });

  it("休市表要涵蓋今年；11 月起要有隔年（請跑 py scripts/update-tw-holidays.py <今年> <明年>）", () => {
    const now = new Date();
    const y = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric" }).format(now));
    expect(TW_HOLIDAY_YEARS).toContain(y);
    const month = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", month: "numeric" }).format(now));
    if (month >= 11) expect(TW_HOLIDAY_YEARS).toContain(y + 1);
  });
});
