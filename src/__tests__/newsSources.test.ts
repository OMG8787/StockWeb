import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCnyesList } from "@/lib/data/newsSources/cnyes";
import { parseYahooTwRss } from "@/lib/data/newsSources/yahooTwRss";
import { aggregateNews, dedupeSourcedNews, normalizeTitle, type SourcedNews } from "@/lib/data/newsSources";
import { corroborate, keywords } from "@/lib/agentApi/newsCorroborate";
import { newsId, parseNewsInput, toView, NewsInputError } from "@/lib/agentApi/newsStore";
import { agentNewsToFeedItem, mergeFeedItems } from "@/lib/newsExtras";
import { describeAgentNews, MUSE_NEWS_TITLE } from "@/lib/ai/grounding/agentNews";

const fx = (f: string) => readFileSync(path.join(__dirname, "fixtures", "news", f), "utf8");

describe("來源解析（2026-12-22 真實回應樣本）", () => {
  it("鉅亨網分類清單：標題、時間、連結、相關代號", () => {
    const items = parseCnyesList(JSON.parse(fx("cnyes-category.json")));
    expect(items.length).toBe(4);
    expect(items[0]).toMatchObject({
      title: "鴻海攜旗下廣宇結盟川崎重工 在台成立合資公司攻AI機器人",
      source: "鉅亨網",
      link: "https://news.cnyes.com/news/id/6701550",
      sourceId: "cnyes",
      authority: "media",
      symbols: ["2317", "2328"],
    });
    expect(items[0].pubDate).toBe(new Date(1797927968 * 1000).toISOString());
    expect(items[2].symbols).toBeUndefined();
  });
  it("鉅亨網個股清單", () => {
    const items = parseCnyesList(JSON.parse(fx("cnyes-symbol-2330.json")));
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.link?.startsWith("https://news.cnyes.com/news/id/"))).toBe(true);
  });
  it("Yahoo 股市 RSS：CDATA 標題、RFC822 時間、媒體名", () => {
    const items = parseYahooTwRss(fx("yahoo-tw-rss-2330.xml"));
    expect(items.length).toBe(4);
    expect(items[0].title).toBe("統一期貨：AI融資疑慮＋晶片管制利空夾擊，台股收低跌破月線");
    expect(items[0].source).toBe("財訊快報（Yahoo股市）");
    expect(items[0].pubDate).toBe("2026-12-22T07:31:52.000Z");
    expect(items[0].link).toContain("tw.stock.yahoo.com/news/");
  });
  it("格式不對時不丟錯、回空陣列", () => {
    expect(parseCnyesList({})).toEqual([]);
    expect(parseYahooTwRss("<rss></rss>")).toEqual([]);
  });
});

const n = (title: string, authority: SourcedNews["authority"], pubDate = "2026-12-22T01:00:00.000Z"): SourcedNews => ({
  title,
  pubDate,
  sourceId: authority === "official" ? "official-announcement" : "cnyes",
  authority,
});

describe("彙整與去重", () => {
  it("標題正規化後相同或互相包含視為重複，留權威高的", () => {
    const r = dedupeSourcedNews([
      n("台積電 11月營收年增35%！", "media"),
      n("台積電11月營收年增35%", "official"),
      n("鴻海攜手川崎重工成立合資公司攻AI機器人", "media", "2026-12-22T03:00:00.000Z"),
      n("快訊：鴻海攜手川崎重工成立合資公司攻AI機器人", "media"),
    ]);
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.title.includes("營收"))?.authority).toBe("official");
    expect(r[0].title).toContain("鴻海"); // 新到舊
    expect(normalizeTitle("Ａ Ｂ，c")).toBe("abc");
  });
  it("單一來源失敗或逾時不拖垮整體", async () => {
    const r = await aggregateNews(
      [
        { id: "cnyes", authority: "media", load: async () => [n("甲新聞標題", "media")] },
        { id: "yahoo-tw", authority: "media", load: async () => Promise.reject(new Error("HTTP 503")) },
        { id: "google-news", authority: "media", load: () => new Promise(() => {}) },
      ],
      50
    );
    expect(r.items.map((i) => i.title)).toEqual(["甲新聞標題"]);
    expect(r.sources).toEqual([
      { id: "cnyes", ok: true, count: 1 },
      { id: "yahoo-tw", ok: false, count: 0, error: "HTTP 503" },
      { id: "google-news", ok: false, count: 0, error: "逾時" },
    ]);
  });
});

describe("社群貼文佐證（不用 AI）", () => {
  const post = { title: "Threads 傳聞：台積電美國廠二期提前量產", summary: "貼文宣稱亞利桑那二期明年提前量產", publishedAt: "2026-12-22T02:00:00.000Z" };
  const now = new Date("2026-12-22T03:00:00.000Z");
  it("同代號 72 小時內有媒體報導相近事件＝已有佐證", () => {
    const c = corroborate(post, [{ title: "台積電亞利桑那二期傳提前量產 明年上線", pubDate: "2026-12-21T10:00:00.000Z", authority: "media", source: "鉅亨網" }], {
      exclude: ["2330", "台積電"],
      now,
    });
    expect(c.status).toBe("已有佐證");
    expect(c.matches[0].source).toBe("鉅亨網");
  });
  it("只有股名相同、內容無關＝未經證實；超過 72 小時不算；社群互相佐證不算", () => {
    const exclude = ["2330", "台積電"];
    expect(corroborate(post, [{ title: "台積電股東會紀念品出爐", pubDate: "2026-12-21T10:00:00.000Z", authority: "media" }], { exclude, now }).status).toBe("未經證實");
    expect(corroborate(post, [{ title: "台積電亞利桑那二期提前量產", pubDate: "2026-12-10T10:00:00.000Z", authority: "media" }], { exclude, now }).status).toBe("未經證實");
    expect(corroborate(post, [{ title: "台積電亞利桑那二期提前量產", pubDate: "2026-12-22T01:00:00.000Z", authority: "social" }], { exclude, now }).status).toBe("未經證實");
  });
  it("官方佐證排前面", () => {
    const c = corroborate(
      post,
      [
        { title: "亞利桑那二期提前量產 明年上線", pubDate: "2026-12-21T10:00:00.000Z", authority: "media" },
        { title: "本公司亞利桑那二期提前量產說明", pubDate: "2026-12-21T10:00:00.000Z", authority: "official" },
      ],
      { exclude: ["台積電"], now }
    );
    expect(c.matches[0].authority).toBe("official");
  });
  it("關鍵詞去掉代號、股名與虛詞", () => {
    const k = keywords("台積電 2330 今天消息", ["台積電"]);
    expect(k.has("台積")).toBe(false);
    expect(k.has("今天")).toBe(false);
  });
});

describe("Muse 寫入：社群貼文欄位與去重", () => {
  const base = { title: "Threads 傳聞：XX 下月接到大單", publishedAt: "2026-12-22T09:30:00+08:00", symbols: ["2330"] };
  it("社群貼文要填 platform；舊欄位照收、channel 預設 news", () => {
    expect(() => parseNewsInput({ ...base, channel: "social" }, 0)).toThrow(NewsInputError);
    expect(() => parseNewsInput({ ...base, channel: "social", platform: "myspace" }, 0)).toThrow(/platform/);
    const s = parseNewsInput({ ...base, channel: "social", platform: "Threads", author: "@abc", engagement: 1234.4 }, 0);
    expect(s).toMatchObject({ channel: "social", platform: "threads", author: "@abc", engagement: 1234 });
    const old = parseNewsInput({ title: "舊格式", url: "https://a.com/x", source: "經濟日報", publishedAt: "2026-12-22T09:30:00+08:00" }, 0);
    expect(old.channel).toBe("news");
    expect(old.platform).toBeUndefined();
  });
  it("沒有網址的社群貼文用平台＋作者＋標題去重；新聞編號規則不變", () => {
    const a = parseNewsInput({ ...base, channel: "social", platform: "threads", author: "@abc" }, 0);
    const b = parseNewsInput({ ...base, title: "Threads 傳聞：XX 下月接到 大單", channel: "social", platform: "threads", author: "@ABC", source: "不同" }, 0);
    const c = parseNewsInput({ ...base, channel: "social", platform: "ptt", author: "@abc" }, 0);
    expect(newsId(a)).toBe(newsId(b));
    expect(newsId(a)).not.toBe(newsId(c));
    // 新聞（沒網址）仍是「來源＋標題」，跟改動前同一個編號
    expect(newsId({ url: "", title: "T", source: "S" })).toBe(newsId({ url: "", title: "T", source: "S", channel: "news" }));
  });
  it("舊資料列（沒有新欄位）讀得出來", () => {
    const v = toView({ ID: "N1", Title: "t", PublishedAt: "2026-12-22T01:00:00Z", Symbols: "2330", Sentiment: "positive" });
    expect(v).toMatchObject({ channel: "news", corroboration: null });
    expect(v.platform).toBeUndefined();
  });
});

describe("新聞牆與 AI 參考的標示", () => {
  const view = toView({
    ID: "N2",
    Title: "Threads 傳聞：台積電美國廠二期提前量產",
    PublishedAt: "2026-12-22T02:00:00Z",
    Symbols: "2330",
    Channel: "social",
    Platform: "threads",
    Author: "@abc",
    Summary: "貼文宣稱亞利桑那二期明年提前量產",
    Corroboration: JSON.stringify({ status: "未經證實", checkedAt: "", matches: [] }),
  });
  it("Muse 項目在新聞牆標示 Muse 寫入、平台、未經證實", () => {
    const f = agentNewsToFeedItem(view);
    expect(f.origin).toEqual({ label: "Muse 寫入", authority: "social", platform: "Threads", status: "社群／未經證實" });
    expect(f.source).toBe("Threads・@abc");
    expect(f.summary).toBe("貼文宣稱亞利桑那二期明年提前量產");
  });
  it("合併時跟原本新聞牆重複的略過，新到舊", () => {
    const base = [{ id: "g1", title: "台股收低", pubDate: "2026-12-22T01:00:00Z", kind: "news" as const }];
    const merged = mergeFeedItems(base, [
      { id: "x", title: "台股 收低！", pubDate: "2026-12-22T05:00:00Z", kind: "news" },
      agentNewsToFeedItem(view),
    ]);
    expect(merged.map((m) => m.id)).toEqual(["muse:N2", "g1"]);
  });
  it("AI 參考區塊：程式標好未經證實／已有佐證", () => {
    const now = new Date("2026-12-22T03:00:00Z");
    const unverified = describeAgentNews([view], [], ["2330", "台積電"], now);
    expect(unverified.startsWith(MUSE_NEWS_TITLE)).toBe(true);
    expect(unverified).toContain("社群・Threads・未經證實");
    const verified = describeAgentNews(
      [view],
      [{ title: "台積電亞利桑那二期傳提前量產 明年上線", pubDate: "2026-12-21T10:00:00Z", authority: "media", source: "鉅亨網" }],
      ["2330", "台積電"],
      now
    );
    expect(verified).toContain("社群・Threads・已有佐證（鉅亨網：");
    expect(describeAgentNews([], [])).toBe("");
  });
});

describe("isNonNewsTitle（個股頁過濾報價頁）", () => {
  it("報價頁、債券頁、基金績效頁判為非新聞；一般新聞保留", async () => {
    const { isNonNewsTitle } = await import("@/lib/newsExtras");
    expect(isNonNewsTitle("Apple Inc. (AAPL.VI) stock price, news, quote and history")).toBe(true);
    expect(isNonNewsTitle("Apple Inc. (AAPL.MX) 股價、新聞、報價和記錄")).toBe(true);
    expect(isNonNewsTitle("AAPL 4.450% 06May2044 Corp (USD) - Apple Inc (蘋果)")).toBe(true);
    expect(isNonNewsTitle("GraniteShares每日2倍做多AAPL主動型ETF - 績效 - ETF")).toBe(true);
    expect(isNonNewsTitle("Apple Inc. (AAPL) Options Chain - Yahoo Finance")).toBe(true);
    expect(isNonNewsTitle("Apple Inc. Shs Cert Deposito Arg Repr 0.05 Shs交易想法 — BCBA:AAPL.CI")).toBe(true);
    expect(isNonNewsTitle("What's Going On With Apple Stock Tuesday?")).toBe(false);
    expect(isNonNewsTitle("台積電亞利桑那二廠提前量產，股價創新高")).toBe(false);
    expect(isNonNewsTitle("Apple Inc. (AAPL) Is a Trending Stock: Facts to Know Before Betting on It")).toBe(false);
  });
});
