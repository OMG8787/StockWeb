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

describe("tradingDateKey：期貨夜盤屬於下一個交易日（2026-12-28 FB7f120a42d9274286 布蘭特計分落在週日）", async () => {
  const { tradingDateKey } = await import("@/lib/global/markets");
  const ET = -18000;
  const at = (iso: string) => Date.parse(iso) / 1000;
  it("美東週日 19:28（台北週一 08:28）的盤中那根＝週一，不是週日", () => {
    expect(tradingDateKey("BZ=F", at("2026-12-28T00:28:17Z"), ET)).toBe("2026-12-28");
  });
  it("美東週一 19:00 的盤中那根＝週二，不會蓋掉週一收盤；週五白天＝週五", () => {
    expect(tradingDateKey("CL=F", at("2026-12-29T00:00:00Z"), ET)).toBe("2026-12-29");
    expect(tradingDateKey("CL=F", at("2026-12-25T19:00:00Z"), ET)).toBe("2026-12-25");
    expect(tradingDateKey("BZ=F", at("2026-12-24T05:00:00Z"), ET)).toBe("2026-12-24");
  });
  it("不是期貨照舊用當地日期", () => {
    expect(tradingDateKey("^GSPC", at("2026-12-28T00:28:17Z"), ET)).toBe("2026-12-27");
    expect(tradingDateKey("DX-Y.NYB", at("2026-12-28T00:28:17Z"), ET)).toBe("2026-12-28");
  });
});
