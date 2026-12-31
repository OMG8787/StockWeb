import { describe, expect, it, vi } from "vitest";
import type { TwDailyBar } from "@/lib/data/types";

vi.mock("@/lib/data/twse", async (orig) => {
  const real = await orig<typeof import("@/lib/data/twse")>();
  const bar: TwDailyBar = { date: "2026-12-30", open: 37.5, high: 40.7, low: 37.5, close: 40.7, prevClose: 37, volume: 5_000_000 };
  return { ...real, fetchTwseDailyBarsAll: async () => new Map([["5353", bar]]) };
});
vi.mock("@/lib/data/tpex", () => ({ fetchTpexDailyBarsAll: async () => new Map() }));
vi.mock("@/lib/data/chart", () => ({ getChart: async () => null }));

import { isMisPreOpenTrial, misPreOpenTrialQuote } from "@/lib/data/twse";
import { reconcileTwListedQuoteMap } from "@/lib/data/twOffHoursQuote";
import { PRE_OPEN_TRIAL_NOTE } from "@/lib/data/types";

// 2026-12-31 08:48 證交所 MIS 實際回傳（台林 5353，試撮中）
const trialRow = { c: "5353", n: "台林", y: "40.7000", z: "-", v: "0", ts: "1", d: "20261231", a: "43.5000_43.5500_", b: "43.0000_42.6000_" };

describe("開盤前試撮不當成交（FB55435）", () => {
  it("ts＝1 且今天沒有成交量才算開盤前試撮；收盤集合競價（已有量）與一般時段不算", () => {
    expect(isMisPreOpenTrial(trialRow)).toBe(true);
    expect(isMisPreOpenTrial({ ...trialRow, v: "1523" })).toBe(false);
    expect(isMisPreOpenTrial({ ...trialRow, ts: "0" })).toBe(false);
    expect(isMisPreOpenTrial({ v: "0" })).toBe(false);
  });

  it("試撮列以昨收頂上、漲跌 0、標 preOpenTrial，不用委買賣中間價", () => {
    const q = misPreOpenTrialQuote(trialRow, 40.7);
    expect(q).toMatchObject({ price: 40.7, change: 0, changePercent: 0, volume: 0, preOpenTrial: true, noTradeYet: true, priceNote: PRE_OPEN_TRIAL_NOTE, tradeDate: "2026-12-31" });
  });

  it("校正入口把試撮報價換成前一交易日官方日行情（跟 08:30 以前一致）", async () => {
    const now = new Date("2026-12-31T00:48:00Z"); // 台北 08:48
    const m = await reconcileTwListedQuoteMap(new Map([["5353", misPreOpenTrialQuote(trialRow, 40.7)]]), () => "TWSE", now);
    const q = m.get("5353")!;
    expect(q).toMatchObject({ price: 40.7, prevClose: 37, tradeDate: "2026-12-30" });
    expect(q.preOpenTrial).toBeUndefined();
  });
});
