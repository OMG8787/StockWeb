import { describe, expect, it } from "vitest";
import {
  buildStockWarnings,
  dayTradeLevel,
  disposalLabel,
  financialReportDeadlinesBetween,
  monthlyRevenueDeadlinesBetween,
  nextMonthlyRevenueDeadline,
  sblChange,
} from "@/lib/data/events/risk";
import type { DisposalStock } from "@/lib/data/events/types";

const disposal: DisposalStock = {
  symbol: "1795",
  name: "美時",
  board: "TWSE",
  announcedDate: "2026-12-17",
  startDate: "2026-12-18",
  endDate: "2026-12-24",
  reason: "連續三次",
  round: 1,
  measures: { matchIntervalMin: 2 },
  measuresText: "約每 2 分鐘撮合一次",
};

describe("月營收期限（每月 10 日，週末順延）", () => {
  it("12/24 → 下個月 1/11（2027/1/10 是週日，順延週一）", () => {
    const d = nextMonthlyRevenueDeadline(new Date("2026-12-24T03:00:00Z"));
    expect(d).toMatchObject({ date: "2027-01-11", period: "115年12月營收", kind: "monthlyRevenue" });
  });
  it("當月 10 日以前取當月", () => {
    expect(nextMonthlyRevenueDeadline(new Date("2026-12-03T03:00:00Z")).date).toBe("2026-12-10");
  });
  it("區間內列出", () => {
    expect(monthlyRevenueDeadlinesBetween("2026-12-24", "2027-01-20").map((d) => d.date)).toEqual(["2027-01-11"]);
  });
});

describe("財報期限區間（沿用 twReportDeadline）", () => {
  it("3/1～4/10 有年報期限 3/31", () => {
    const list = financialReportDeadlinesBetween("2027-03-01", "2027-04-10");
    expect(list.map((d) => d.date)).toEqual(["2027-03-31"]);
    expect(list[0].period).toBe("115年度年報");
  });
  it("12/24～1/6 沒有", () => {
    expect(financialReportDeadlinesBetween("2026-12-24", "2027-01-06")).toEqual([]);
  });
});

describe("門檻", () => {
  it("當沖比等級", () => {
    expect(dayTradeLevel(65)).toBe("hot");
    expect(dayTradeLevel(60)).toBe("hot");
    expect(dayTradeLevel(45)).toBe("high");
    expect(dayTradeLevel(20)).toBe("normal");
    expect(dayTradeLevel(undefined)).toBeUndefined();
  });
  it("借券賣出明顯增加：≥10% 且 ≥200 張", () => {
    expect(sblChange({ prevBalance: 1_000_000, balance: 1_300_000 })).toEqual({ change: 300_000, changePct: 30, surge: true });
    expect(sblChange({ prevBalance: 100_000_000, balance: 101_000_000 }).surge).toBe(false); // 只 +1%
    expect(sblChange({ prevBalance: 10_000, balance: 50_000 }).surge).toBe(false); // 張數太少
  });
});

describe("warnings", () => {
  it("處置中排最前、注意股、即將除息", () => {
    const w = buildStockWarnings({
      today: "2026-12-24",
      disposal,
      attention: { symbol: "1795", name: "美時", board: "TWSE", date: "2026-12-23", reason: "漲幅過大" },
      exDividend: { symbol: "1795", name: "美時", board: "TWSE", date: "2026-12-28", kind: "除息", cashDividend: 3 },
      dayTrade: { symbol: "1795", board: "TWSE", date: "2026-12-23", dayTradeShares: 1, ratioPct: 62 },
    });
    expect(w.map((x) => x.code)).toEqual(["disposal", "dayTradeHot", "attention", "exDividendSoon"]);
    expect(w[0].text).toContain("處置中 12/18～12/24");
    expect(w[3].text).toBe("4 天後（12/28）除息，現金 3 元");
  });
  it("即將處置", () => {
    expect(disposalLabel({ ...disposal, startDate: "2026-12-25", round: 2 }, "2026-12-24")).toBe("即將第2次處置 12/25～12/24");
  });
  it("沒有事件就是空陣列", () => {
    expect(buildStockWarnings({ today: "2026-12-24" })).toEqual([]);
  });
});
