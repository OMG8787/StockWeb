import { cached } from "@/lib/data/cache";
import { fetchExtraMarketNews, fetchStockNewsSources, normalizeTitle, type SourcedNews } from "@/lib/data/newsSources";
import { NEWS_PLATFORM_LABEL, listUsableAgentNews, type NewsView } from "@/lib/agentApi/newsStore";
import type { NewsFeedItem } from "@/lib/ai/newsfeed";

/**
 * 新聞牆（/news）的額外項目：多來源新聞（鉅亨網、Yahoo 股市）＋ Muse 寫入的新聞與社群貼文（2026-12-22 使用者：
 * 「要能夠讓 muse 寫入……寫入後就可以一起參考新聞」）。
 * 刻意在 /api/news-feed 這一層合併、不放進 getNewsFeed() 的快取：getNewsFeed 也是 AI 問答／今日建議的新聞池，
 * 改動 AI 參考資料要先跑跨模型評測（本機沒有金鑰），所以 AI 那邊維持原狀，只有頁面多看到這些項目。
 */

const EXTRAS_TTL_MS = 5 * 60_000;
const SOURCE_LABEL: Record<string, string> = { cnyes: "鉅亨網", "yahoo-tw": "Yahoo股市", "official-announcement": "官方重大訊息" };

/** Muse 寫入的一則 → 新聞牆格式（純函式，有測試）。 */
export function agentNewsToFeedItem(n: NewsView): NewsFeedItem {
  const social = n.channel === "social";
  const platform = n.platform ? NEWS_PLATFORM_LABEL[n.platform] : undefined;
  return {
    id: `muse:${n.id}`,
    title: n.title,
    source: [platform ?? n.source, n.author].filter(Boolean).join("・") || "Muse",
    pubDate: new Date(Date.parse(n.publishedAt)).toISOString(),
    link: n.url || undefined,
    kind: "news",
    // Muse 自己寫的摘要（不是本站 AI 摘要）；有就直接顯示，不再花 AI 額度。
    ...(n.summary ? { summary: n.summary, summaryKind: "headline" as const } : {}),
    origin: {
      label: "Muse 寫入",
      authority: social ? "social" : "media",
      ...(platform ? { platform } : {}),
      ...(social ? { status: n.corroboration?.status === "已有佐證" ? "已有佐證" : "社群／未經證實" } : {}),
    },
  };
}

function sourcedToFeedItem(i: SourcedNews): NewsFeedItem {
  return {
    id: i.link ?? `${i.source ?? ""}|${i.title}`,
    title: i.title,
    source: i.source,
    pubDate: i.pubDate,
    link: i.link,
    kind: "news",
    origin: { label: SOURCE_LABEL[i.sourceId] ?? i.source ?? i.sourceId, authority: i.authority },
  };
}

/** 合併（純函式，有測試）：額外項目跟原本的新聞牆標題重複就略過，結果新到舊。 */
export function mergeFeedItems(base: NewsFeedItem[], extras: NewsFeedItem[]): NewsFeedItem[] {
  const seen = new Set(base.map((b) => normalizeTitle(b.title)));
  const add: NewsFeedItem[] = [];
  for (const e of extras) {
    const k = normalizeTitle(e.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    add.push(e);
  }
  return [...base, ...add].sort((a, b) => (b.pubDate || "").localeCompare(a.pubDate || ""));
}

const FEED_MAX_AGE_MS = 14 * 24 * 60 * 60_000;

/** 新聞牆額外項目（5 分鐘快取；任何一個來源失敗都不影響其他）。 */
export function getFeedExtras(): Promise<NewsFeedItem[]> {
  return cached("news-feed-extras:v1", EXTRAS_TTL_MS, async () => {
    const [market, muse] = await Promise.all([
      fetchExtraMarketNews().catch(() => ({ items: [] as SourcedNews[] })),
      listUsableAgentNews({ limit: 50 }).catch(() => [] as NewsView[]),
    ]);
    const cutoff = Date.now() - FEED_MAX_AGE_MS;
    return [...muse.map(agentNewsToFeedItem), ...market.items.map(sourcedToFeedItem)].filter(
      (i) => i.pubDate && Date.parse(i.pubDate) >= cutoff
    );
  });
}

/**
 * 不是新聞的搜尋結果（報價頁、期權頁、債券頁、基金績效頁）：Google News 搜美股時常混進來，
 * 例如「Apple Inc. (AAPL.VI) stock price, news, quote and history」「AAPL 4.450% 06May2044 Corp」（2026-12-22 正式站驗證發現）。
 * 只用在頁面顯示；AI 參考資料的新聞池不變（改 AI 輸入要先跑跨模型評測）。純函式，有測試。
 */
const NON_NEWS_TITLE_PATTERNS: RegExp[] = [
  /stock price,? news,? quote/i,
  /\b(options chain|historical (prices|data)|stock quote|price history)\b/i,
  /股價、新聞、報價|報價和記錄|歷史股價|走勢圖$/,
  /\d+(\.\d+)?% \d{1,2}[A-Za-z]{3}\d{4}/, // 債券：4.450% 06May2044
  /- 績效 - (ETF|基金)|基金績效/,
  /交易想法 —|trading ideas/i, // TradingView 交易想法頁
];
export function isNonNewsTitle(title: string): boolean {
  return NON_NEWS_TITLE_PATTERNS.some((re) => re.test(title));
}

/** 個股頁新聞最多列幾則 */
export const STOCK_NEWS_LIMIT = 12;

/**
 * 個股頁「新聞」區塊（2026-12-22 使用者：「個股頁也加新聞區塊」）：多來源新聞（官方重大訊息、Google、鉅亨網、Yahoo 股市；
 * 美股 Google 中英＋Finnhub）＋ Muse 寫入這一檔的新聞與社群貼文，新到舊。查詢字串跟 AI 個股參考資料同一組（名稱＋代號）。
 * 只給頁面顯示，不影響 AI 參考資料（那邊由系統開關 museNewsInAi 控制）。5 分鐘快取；任一來源失敗都不影響其他。
 */
export function getStockNewsItems(symbol: string, market: "TW" | "US", name: string): Promise<NewsFeedItem[]> {
  return cached(`stock-news:v4:${market}:${symbol}`, EXTRAS_TTL_MS, async () => {
    const [sources, muse] = await Promise.all([
      fetchStockNewsSources(symbol, market, `${name} ${symbol}`, 20).catch(() => ({ items: [] as SourcedNews[] })),
      listUsableAgentNews({ symbol, limit: 10 }).catch(() => [] as NewsView[]),
    ]);
    const cutoff = Date.now() - FEED_MAX_AGE_MS;
    return mergeFeedItems(muse.map(agentNewsToFeedItem), sources.items.map(sourcedToFeedItem))
      .filter((i) => i.pubDate && Date.parse(i.pubDate) >= cutoff && !isNonNewsTitle(i.title))
      .slice(0, STOCK_NEWS_LIMIT);
  });
}
