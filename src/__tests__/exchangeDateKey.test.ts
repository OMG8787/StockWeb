import { describe, expect, it } from "vitest";
import { exchangeDateKey } from "@/lib/data/us";

describe("exchangeDateKey：用交易所當地日期判斷 K 線是不是今天", () => {
  it("港股：日 K 09:30 HKT 與收盤 16:08 HKT 是同一天（美東會算成不同天）", () => {
    const bar = Date.parse("2026-12-23T01:30:00Z") / 1000; // 09:30 HKT
    const close = Date.parse("2026-12-23T08:08:00Z") / 1000; // 16:08 HKT
    expect(exchangeDateKey(bar, 28800)).toBe(exchangeDateKey(close, 28800));
    expect(exchangeDateKey(bar)).not.toBe(exchangeDateKey(close)); // 舊算法（美東）會錯
  });
  it("日股 UTC+9、美股 UTC−5", () => {
    expect(exchangeDateKey(Date.parse("2026-12-23T00:00:00Z") / 1000, 32400)).toBe("2026-12-23");
    expect(exchangeDateKey(Date.parse("2026-12-23T14:30:00Z") / 1000, -18000)).toBe("2026-12-23");
    expect(exchangeDateKey(Date.parse("2026-12-23T21:00:00Z") / 1000, -18000)).toBe("2026-12-23");
  });
});
