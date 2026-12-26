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

describe("2026-12-26 FB6a2816：週報與成交後發布", () => {
  const sat = new Date("2026-12-26T07:00:00Z");
  const realtek: NewsQuoteSnap = { symbol: "2379", name: "瑞昱", price: 830, changePercent: -3.04, tradeDate: "2026-12-24" };
  const aspeed: NewsQuoteSnap = { symbol: "5274", name: "信驊", price: 9000, changePercent: 1.2, tradeTime: "2026-12-24T05:30:00Z" };

  it("沒有成交時間、只有交易日：週六發布的消息也判「待下一個交易時段驗證」，同筆一致", () => {
    const r = checkNews(
      { sentiment: "positive", publishedAt: "2026-12-26T13:03:00+08:00", symbols: ["2379", "5274"], title: "瑞昱、信驊股價動態" },
      new Map([["2379", realtek], ["5274", aspeed]]),
      sat,
    );
    expect(r.symbols.map((s) => s.verdict)).toEqual(["無法比對", "無法比對"]);
    expect(r.verdict).not.toBe("背離");
    expect(r.flags.some((f) => f.includes("12/24 單日"))).toBe(true);
  });

  it("週報不用單日漲跌判背離", () => {
    const r = checkNews(
      { sentiment: "positive", publishedAt: "2026-12-24T14:00:00+08:00", symbols: ["2379"], title: "CubeLV 半導體產業週報", tags: ["週報"] },
      new Map([["2379", { ...realtek, tradeTime: "2026-12-24T05:30:00Z" }]]),
      sat,
    );
    expect(r.symbols[0].verdict).toBe("無法比對");
    expect(r.flags[0]).toContain("彙整型消息");
  });

  it("背離的理由與 flags 註明比對日期", () => {
    const r = checkNews(
      { sentiment: "positive", publishedAt: "2026-12-24T09:00:00+08:00", symbols: ["2379"], title: "瑞昱接單" },
      new Map([["2379", realtek]]),
      sat,
    );
    expect(r.symbols[0].verdict).toBe("背離");
    expect(r.symbols[0].reason).toContain("12/24 單日 -3.04%");
    expect(r.flags.some((f) => f.includes("12/24 單日 -3.04%"))).toBe(true);
  });
});
