import { describe, expect, it } from "vitest";
import { normalizeSymbol } from "@/lib/data/symbols";
import { checkNews, isEarningsWarningNews, isUnverifiedClaimNews, isNoQuoteFlag, newsTimelinePath, symbolFormatIssue, symbolVerdict, type NewsQuoteSnap } from "./newsCheck";
import { mergeTimeline, parseNewsInput, parseTimelineDays, timelineRelevance } from "./newsStore";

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

describe("港股代號正規化與沒有報價的兩種原因（FB90525e45）", () => {
  it("01347.HK 與 1347.HK 是同一代號；symbolSentiments 的鍵也正規化", () => {
    expect(normalizeSymbol("01347.HK")).toBe("1347.HK");
    expect(normalizeSymbol("1347.hk")).toBe("1347.HK");
    expect(normalizeSymbol("00700.HK")).toBe("0700.HK");
    expect(normalizeSymbol("09988.HK")).toBe("9988.HK");
    expect(normalizeSymbol("00005.HK")).toBe("0005.HK");
    expect(normalizeSymbol("80737.HK")).toBe("80737.HK");
    const n = parseNewsInput({ title: "t", publishedAt: "2026-12-29T09:00:00+08:00", symbols: ["01347.HK", "1347.HK"], symbolSentiments: { "01347.HK": "negative" } }, 0);
    expect(n.symbols).toEqual(["1347.HK"]);
    expect(n.symbolSentiments).toEqual({ "1347.HK": "negative" });
  });
  it("寫法不對標「格式不支援」，寫法沒問題但沒報價標「暫時抓不到報價」，兩種都會被新聞牆排除", () => {
    for (const ok of ["2330", "00631L", "NVDA", "BRK-B", "1347.HK", "6857.T", "005930.KS", "000001.SS"]) expect(symbolFormatIssue(ok)).toBeNull();
    for (const bad of ["台積電公司", "123456789", "12345.T", "5930.KS"]) expect(symbolFormatIssue(bad)).not.toBeNull();
    const knownTw = (s: string) => s === "2330";
    const r = checkNews({ sentiment: "positive", publishedAt: "2026-12-22T09:00:00+08:00", symbols: ["005930", "005930.KS"] }, new Map(), now, knownTw);
    expect(r.flags[0].startsWith("格式不支援：005930（")).toBe(true);
    expect(r.flags[1].startsWith("暫時抓不到報價：005930.KS")).toBe(true);
    expect(r.flags.every(isNoQuoteFlag)).toBe(true);
    expect(isNoQuoteFlag("查無代號或暫時抓不到報價：9999")).toBe(true);
  });
});

describe("獲利警告但股價大漲（2026-12-29 FB901fe1ed）", () => {
  const hk: NewsQuoteSnap = { symbol: "0631.HK", name: "三一國際", price: 9.15, changePercent: 13.3, tradeDate: "2026-12-29" };
  const base = { sentiment: "negative" as const, publishedAt: "2026-12-29T04:52:00Z", symbols: ["0631.HK"] };
  const at = new Date("2026-12-29T07:00:00Z");
  it("獲利警告＋大漲：背離、pricedIn、附時間軸網址", () => {
    const r = checkNews({ ...base, title: "三一國際獲利警告 淨利恐跌85%至98%" }, new Map([["0631.HK", hk]]), at);
    expect(r.verdict).toBe("背離");
    expect(r.symbols[0].pricedIn).toBe(true);
    expect(r.symbols[0].timeline).toBe(newsTimelinePath("0631.HK"));
    expect(r.flags).toHaveLength(1);
    expect(r.flags[0]).toContain("獲利警告但股價大漲");
    expect(r.flags[0]).toContain("/api/agent/news?symbol=0631.HK&timeline=30");
  });
  it("摘要或 tags 提到淨利大減也算；一般利空大漲維持原本的背離提示", () => {
    expect(isEarningsWarningNews({ title: "三一國際公告", summary: "預期全年淨利下滑85%至98%" })).toBe(true);
    expect(isEarningsWarningNews({ title: "X", tags: ["盈警"] })).toBe(true);
    expect(isEarningsWarningNews({ title: "美國對中國加徵關稅" })).toBe(false);
    const r = checkNews({ ...base, title: "美國對中國加徵關稅" }, new Map([["0631.HK", hk]]), at);
    expect(r.symbols[0].pricedIn).toBeUndefined();
    expect(r.flags[0]).toContain("背離，可能已反映或消息有誤");
  });
  it("獲利警告但股價下跌（一致）或漲幅不到門檻：不加提示", () => {
    const down = checkNews({ ...base, title: "獲利警告" }, new Map([["0631.HK", { ...hk, changePercent: -5 }]]), at);
    expect(down.verdict).toBe("一致");
    expect(down.symbols[0].pricedIn).toBeUndefined();
    const small = checkNews({ ...base, title: "獲利警告" }, new Map([["0631.HK", { ...hk, changePercent: 2 }]]), at);
    expect(small.flags).toHaveLength(0);
  });
});

describe("公告時間軸", () => {
  it("parseTimelineDays：沒給＝null、亂寫用預設、超過上限截斷", () => {
    expect(parseTimelineDays(null)).toBeNull();
    expect(parseTimelineDays("")).toBe(30);
    expect(parseTimelineDays("abc")).toBe(30);
    expect(parseTimelineDays("7")).toBe(7);
    expect(parseTimelineDays("365")).toBe(90);
  });
  it("mergeTimeline：只留期間內、同標題去重、新到舊、分 agent／official／media", () => {
    const since = Date.parse("2026-12-01T00:00:00Z");
    const agent = [{ title: "三一國際獲利警告", publishedAt: "2026-12-29T04:52:00Z", source: "工商時報", url: "https://a", sentiment: "negative", check: { verdict: "背離" } }] as unknown as Parameters<typeof mergeTimeline>[0];
    const ext = [
      { title: "三一國際 獲利警告", pubDate: "2026-12-29T05:00:00Z", source: "鉅亨", authority: "media" },
      { title: "光伏業務凍結並提列減值", pubDate: "2026-12-10T08:00:00Z", source: "公告", authority: "official" },
      { title: "去年舊聞", pubDate: "2026-10-01T00:00:00Z", authority: "media" },
    ];
    const t = mergeTimeline(agent, ext, since);
    expect(t.map((e) => e.kind)).toEqual(["agent", "official"]);
    expect(t[0].verdict).toBe("背離");
    expect(t[1].title).toBe("光伏業務凍結並提列減值");
  });
});

describe("timelineRelevance（港股混入 ETF 持股頁與同名公司）", () => {
  it("0631.HK 只留提到代號或公司名前三字的", () => {
    const ok = timelineRelevance("0631.HK", "Sany Heavy Equipment International Holdings Company Limited", "US");
    expect(ok("Sany Heavy Equipment International Holdings (0631.HK) profit warning")).toBe(true);
    expect(ok("三一國際 631.HK 盈警")).toBe(true);
    expect(ok("Sany Heavy Industry Co.,Ltd (6031.HK) completes placing")).toBe(false);
    expect(ok("嘉實中證滬深300 ESG領先指數ETF - 持股 - ETF")).toBe(false);
  });
  it("美股用 ticker 或公司名第一個字；台股全部保留", () => {
    const us = timelineRelevance("NVDA", "NVIDIA Corporation", "US");
    expect(us("Nvidia beats estimates")).toBe(true);
    expect(us("Apple launches iPhone")).toBe(false);
    expect(timelineRelevance("2330", "台積電", "TW")("任何標題")).toBe(true);
  });
});

describe("宣稱未證實、市場未買單（2026-12-30 FB56dae）", () => {
  const ase: NewsQuoteSnap = { symbol: "3711", name: "日月光投控", price: 520, changePercent: 4.42, tradeDate: "2026-12-29" };
  const at = new Date("2026-12-29T15:59:00Z");
  const base = { sentiment: "negative" as const, publishedAt: "2026-12-29T01:31:00Z", symbols: ["3711"] };
  it("勒索集團點名、無入侵證據＋大漲：claimUnverified、附時間軸、不寫「消息有誤」", () => {
    const r = checkNews({ ...base, title: "勒索集團點名台積電、AMD、日月光等8家科技廠，無入侵證據" }, new Map([["3711", ase]]), at);
    expect(r.verdict).toBe("背離");
    expect(r.symbols[0].claimUnverified).toBe(true);
    expect(r.symbols[0].timeline).toBe(newsTimelinePath("3711"));
    expect(r.flags[0]).toContain("宣稱未證實、市場未買單");
    expect(r.flags[0]).not.toContain("消息有誤");
  });
  it("關鍵字判斷；獲利警告優先；一般利空照舊", () => {
    expect(isUnverifiedClaimNews({ title: "網傳某廠將裁員" })).toBe(true);
    expect(isUnverifiedClaimNews({ title: "X", summary: "消息尚未證實" })).toBe(true);
    expect(isUnverifiedClaimNews({ title: "美國對中國加徵關稅" })).toBe(false);
    const w = checkNews({ ...base, title: "獲利警告 傳聞淨利大減" }, new Map([["3711", ase]]), at);
    expect(w.symbols[0].pricedIn).toBe(true);
    expect(w.symbols[0].claimUnverified).toBeUndefined();
    const g = checkNews({ ...base, title: "美國對中國加徵關稅" }, new Map([["3711", ase]]), at);
    expect(g.symbols[0].claimUnverified).toBeUndefined();
    expect(g.flags[0]).toContain("消息有誤");
  });
});

describe("處置股公告反向（FB55435）", () => {
  it("同一則處置公告：跌的一致、漲的標處置不必然下跌（不是一般背離）", () => {
    const q = (symbol: string, name: string, changePercent: number): NewsQuoteSnap => ({ symbol, name, price: 40, changePercent, tradeTime: "2026-12-31T02:00:00Z" });
    const r = checkNews(
      { sentiment: "negative", publishedAt: "2026-12-30T21:10:00Z", symbols: ["8272", "5353"], title: "全景軟體、台林自12/31起處置，2分鐘撮合" },
      new Map([["8272", q("8272", "全景軟體", -9.98)], ["5353", q("5353", "台林", 7.13)]]),
      new Date("2026-12-31T02:05:00Z"),
    );
    expect(r.symbols.map((s) => s.verdict)).toEqual(["一致", "背離"]);
    expect(r.symbols[1].disposalMixed).toBe(true);
    expect(r.symbols[0].disposalMixed).toBeUndefined();
    expect(r.flags.some((f) => f.startsWith("處置不必然下跌：台林(5353)"))).toBe(true);
  });
});


describe("原物料消息與混合情緒（FB1360e8）", () => {
  const qq = (symbol: string, name: string, changePercent: number): NewsQuoteSnap => ({ symbol, name, price: 40, changePercent, tradeTime: "2026-12-31T04:50:00Z" });
  const at = new Date("2026-12-31T05:00:00Z");
  it("油價反彈標利多、台塑化大跌：標原物料受惠受害可能相反（仍是背離，但不暗示消息錯）", () => {
    const r = checkNews(
      { sentiment: "positive", publishedAt: "2026-12-31T04:00:00Z", symbols: ["1326"], title: "油價亞洲盤反彈，布蘭特 +2.4% 至 86.33 美元" },
      new Map([["1326", qq("1326", "台塑化", -4.86)]]),
      at,
    );
    expect(r.symbols[0]).toMatchObject({ verdict: "背離", commodityMixed: true });
    expect(r.flags[0]).toMatch(/^原物料價格消息、受惠與受害方向可能相反：台塑化\(1326\)/);
    expect(r.flags[0]).toContain("symbolSentiments");
  });
  it("整則利空、摘要明載某檔漲：不判背離、提示逐檔指定；摘要沒提到的照常判", () => {
    const r = checkNews(
      {
        sentiment: "negative",
        publishedAt: "2026-12-31T04:00:00Z",
        symbols: ["3008", "7765", "6488", "2454"],
        title: "台股封關盤中走弱",
        summary: "加權指數盤中下跌，大立光漲逾4%，中華資安(7765)與環球晶走強。",
      },
      new Map([["3008", qq("3008", "大立光", 4.16)], ["7765", qq("7765", "中華資安", 9.91)], ["6488", qq("6488", "環球晶", 5.95)], ["2454", qq("2454", "聯發科", 3.5)]]),
      at,
    );
    expect(r.symbols.map((s) => s.verdict)).toEqual(["無法比對", "無法比對", "無法比對", "背離"]);
    expect(r.symbols.slice(0, 3).every((s) => s.summaryOpposite)).toBe(true);
    expect(r.symbols[3].summaryOpposite).toBeUndefined();
    expect(r.flags.filter((f) => f.startsWith("標記方向不一致：")).length).toBe(3);
  });
  it("有用 symbolSentiments 指定的檔不套摘要推定", () => {
    const r = checkNews(
      { sentiment: "negative", publishedAt: "2026-12-31T04:00:00Z", symbols: ["3008"], symbolSentiments: { "3008": "negative" }, summary: "大立光漲逾4%" },
      new Map([["3008", qq("3008", "大立光", 4.16)]]),
      at,
    );
    expect(r.symbols[0].verdict).toBe("背離");
  });
});
