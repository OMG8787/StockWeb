import { describe, expect, it } from "vitest";
import { contractInfo, parseContractSymbol, pickFuturesContracts, prevMonthContract } from "@/lib/data/futuresContract";

describe("期貨實際合約（FB36f3c8 布蘭特換月）", () => {
  it("解析合約代號與上一個月份", () => {
    expect(parseContractSymbol("BZG27.NYM")).toEqual({ root: "BZ", month: 2, year: 2027, suffix: ".NYM" });
    expect(parseContractSymbol("ALIH27.CMX")).toMatchObject({ root: "ALI", month: 3 });
    expect(prevMonthContract("BZH27.NYM")).toBe("BZG27.NYM");
    expect(prevMonthContract("BZF27.NYM")).toBe("BZZ26.NYM");
    expect(contractInfo("BZG27.NYM", "2026-12-31T00:00:00Z")).toEqual({ symbol: "BZG27.NYM", month: "2027-02", label: "2027 年 2 月合約", expires: "2026-12-31" });
  });

  // 2026-12-25 實際 Yahoo 資料：BZ=F 指向 3 月，但 2 月合約 12/31 才到期；NG=F 指向 2 月，1 月 12/29 到期
  const rows = [
    { symbol: "BZ=F", underlyingSymbol: "BZH27.NYM", regularMarketPrice: 88.22 },
    { symbol: "BZG27.NYM", expireIsoDate: "2026-12-31T00:00:00Z", regularMarketPrice: 90.8 },
    { symbol: "BZH27.NYM", expireIsoDate: "2027-02-01T00:00:00Z", regularMarketPrice: 88.22 },
    { symbol: "NG=F", underlyingSymbol: "NGG27.NYM", regularMarketPrice: 3.1 },
    { symbol: "NGF27.NYM", expireIsoDate: "2026-12-29T00:00:00Z", regularMarketPrice: 3.0 },
    { symbol: "NGG27.NYM", expireIsoDate: "2027-01-27T00:00:00Z", regularMarketPrice: 3.1 },
    { symbol: "GC=F", underlyingSymbol: "GCG27.CMX", regularMarketPrice: 3646 },
    { symbol: "GCF27.CMX", expireIsoDate: "2027-01-27T00:00:00Z", regularMarketPrice: 3640 },
    { symbol: "GCG27.CMX", expireIsoDate: "2027-02-24T00:00:00Z", regularMarketPrice: 3646 },
  ];
  const syms = ["BZ=F", "NG=F", "GC=F"];

  it("近月還沒到期：布蘭特用 2 月、天然氣用 1 月（跟新聞的結算價同一張）", () => {
    const c = pickFuturesContracts(syms, rows, new Date("2026-12-25T10:00:00Z"));
    expect(c["BZ=F"]).toMatchObject({ symbol: "BZG27.NYM", label: "2027 年 2 月合約", expires: "2026-12-31" });
    expect(c["NG=F"].symbol).toBe("NGF27.NYM");
  });

  it("黃金這類只有特定月份活躍的，照 Yahoo 的合約（不換成冷門的 1 月）", () => {
    expect(pickFuturesContracts(syms, rows, new Date("2026-12-25T10:00:00Z"))["GC=F"].symbol).toBe("GCG27.CMX");
  });

  it("到期日當天仍用舊合約，過了到期日才換下一張", () => {
    expect(pickFuturesContracts(syms, rows, new Date("2026-12-31T20:00:00Z"))["BZ=F"].symbol).toBe("BZG27.NYM");
    expect(pickFuturesContracts(syms, rows, new Date("2027-01-04T15:00:00Z"))["BZ=F"].symbol).toBe("BZH27.NYM");
    expect(pickFuturesContracts(syms, rows, new Date("2026-12-30T15:00:00Z"))["NG=F"].symbol).toBe("NGG27.NYM");
  });

  it("Yahoo 沒給上一個月份或沒價格就用 Yahoo 的", () => {
    const c = pickFuturesContracts(["BZ=F"], [rows[0], rows[2]], new Date("2026-12-25T10:00:00Z"));
    expect(c["BZ=F"].symbol).toBe("BZH27.NYM");
  });
});
