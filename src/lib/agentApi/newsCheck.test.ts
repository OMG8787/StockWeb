import { describe, expect, it } from "vitest";
import { checkNews, symbolVerdict, type NewsQuoteSnap } from "./newsCheck";

const q = (changePercent: number): NewsQuoteSnap => ({ symbol: "2330", name: "台積電", price: 1000, changePercent });
const now = new Date("2026-12-22T03:00:00Z");

describe("symbolVerdict", () => {
  it("利多遇大跌＝背離、利空遇大漲＝背離、反向未達門檻＝無法比對", () => {
    expect(symbolVerdict("positive", q(-3))).toBe("背離");
    expect(symbolVerdict("positive", q(-2.99))).toBe("無法比對");
    expect(symbolVerdict("negative", q(2.13))).toBe("無法比對"); // 2026-12-24 Muse：6505 油價利空卻 +2.13%
    expect(symbolVerdict("positive", q(0))).toBe("無法比對");
    expect(symbolVerdict("positive", q(0.5))).toBe("一致");
    expect(symbolVerdict("negative", q(3.5))).toBe("背離");
    expect(symbolVerdict("negative", q(-1))).toBe("一致");
    expect(symbolVerdict("neutral", q(-9))).toBe("中性");
    expect(symbolVerdict("positive", null)).toBe("無法比對");
  });
});

describe("checkNews", () => {
  it("背離與查無代號都列進 flags，整體＝背離", () => {
    const quotes = new Map<string, NewsQuoteSnap | null>([["2330", q(-4)], ["9999", null]]);
    const r = checkNews({ sentiment: "positive", publishedAt: "2026-12-22T09:00:00+08:00", symbols: ["2330", "9999"] }, quotes, now);
    expect(r.verdict).toBe("背離");
    expect(r.flags.some((f) => f.includes("背離"))).toBe(true);
    expect(r.flags.some((f) => f.includes("9999"))).toBe(true);
  });
  it("舊聞與未來時間要標出來；沒有代號＝無法比對", () => {
    const old = checkNews({ sentiment: "neutral", publishedAt: "2026-12-10T00:00:00Z", symbols: [] }, new Map(), now);
    expect(old.verdict).toBe("無法比對");
    expect(old.flags.some((f) => f.startsWith("舊聞"))).toBe(true);
    const future = checkNews({ sentiment: "neutral", publishedAt: "2026-12-22T09:00:00Z", symbols: [] }, new Map(), now);
    expect(future.flags.some((f) => f.includes("比現在還晚"))).toBe(true);
  });
  it("方向一致＝一致、沒有 flags", () => {
    const r = checkNews({ sentiment: "negative", publishedAt: "2026-12-22T10:00:00+08:00", symbols: ["2330"] }, new Map([["2330", q(-2)]]), now);
    expect(r.verdict).toBe("一致");
    expect(r.flags).toEqual([]);
    expect(r.symbols[0].reason).toContain("方向相同");
  });
});
