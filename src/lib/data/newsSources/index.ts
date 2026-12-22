import { fetchNews, fetchNewsMulti, type NewsItem } from "../news";
import { fetchFinnhubCompanyNews } from "../finnhub";
import { getMaterialAnnouncements } from "../companyData";
import { fetchCnyesCategoryNews, fetchCnyesSymbolNews } from "./cnyes";
import { fetchYahooTwMarketRss, fetchYahooTwStockRss } from "./yahooTwRss";
import { AUTHORITY_RANK, type NewsAuthority, type NewsSourceAdapter, type NewsSourceId, type SourcedNews } from "./types";

export * from "./types";

/**
 * 多來源新聞的唯一彙整入口：每個來源一個轉接（newsSources/*.ts），這裡負責
 * ① 全部並行、單一來源失敗或逾時不拖垮整體（allSettled＋每個來源 SOURCE_TIMEOUT_MS）；
 * ② 去重（標題正規化後相同，或其中一則標題完整包含另一則），重複時留權威等級高的；
 * ③ 新到舊。
 * 來源與實測（2026-12-22）：Google News RSS（原本就有）、鉅亨網 JSON、Yahoo 奇摩股市 RSS、證交所／櫃買重大訊息（官方）、
 * Finnhub company-news（美股，現有免費金鑰）。公開資訊觀測站 mops t05sr01_1 回 302（新版是前端渲染網站），沒接。
 */

export const SOURCE_TIMEOUT_MS = 6000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("逾時")), ms))]);
}

/** 標題正規化（去重用）：去空白、標點、全半形差異，轉小寫。 */
export function normalizeTitle(t: string): string {
  return t
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function tag(items: Array<NewsItem | SourcedNews>, id: NewsSourceId, authority: NewsAuthority): SourcedNews[] {
  return items.map((i) => ({ ...i, sourceId: (i as SourcedNews).sourceId ?? id, authority: (i as SourcedNews).authority ?? authority }));
}

/** 純函式（有測試）：去重，重複時留權威等級高的（同等級留先出現的）；結果新到舊。 */
export function dedupeSourcedNews(items: SourcedNews[]): SourcedNews[] {
  const kept: Array<{ key: string; item: SourcedNews }> = [];
  for (const item of items) {
    const key = normalizeTitle(item.title);
    if (!key) continue;
    const dup = kept.findIndex((k) => k.key === key || (key.length >= 12 && k.key.length >= 12 && (k.key.includes(key) || key.includes(k.key))));
    if (dup === -1) kept.push({ key, item });
    else if (AUTHORITY_RANK[item.authority] > AUTHORITY_RANK[kept[dup].item.authority]) kept[dup] = { key, item };
  }
  return kept.map((k) => k.item).sort((a, b) => (b.pubDate || "").localeCompare(a.pubDate || ""));
}

export interface AggregateResult {
  items: SourcedNews[];
  /** 每個來源抓到幾則／失敗原因（API 與除錯用）。 */
  sources: Array<{ id: NewsSourceId; ok: boolean; count: number; error?: string }>;
}

export async function aggregateNews(adapters: NewsSourceAdapter[], timeoutMs = SOURCE_TIMEOUT_MS): Promise<AggregateResult> {
  const settled = await Promise.allSettled(adapters.map((a) => withTimeout(a.load(), timeoutMs)));
  const all: SourcedNews[] = [];
  const sources: AggregateResult["sources"] = [];
  settled.forEach((r, i) => {
    const a = adapters[i];
    if (r.status === "fulfilled") {
      const list = tag(r.value ?? [], a.id, a.authority);
      all.push(...list);
      sources.push({ id: a.id, ok: true, count: list.length });
    } else {
      sources.push({ id: a.id, ok: false, count: 0, error: String(r.reason instanceof Error ? r.reason.message : r.reason).slice(0, 120) });
    }
  });
  return { items: dedupeSourcedNews(all), sources };
}

/** 官方重大訊息 → 統一格式（發言日期當天台北 00:00；網站 getMaterialAnnouncements 同一份快取）。 */
async function officialAnnouncements(symbol: string): Promise<SourcedNews[]> {
  const list = await getMaterialAnnouncements(symbol, "TW");
  return list.map((a) => ({
    title: a.subject,
    source: "公開資訊觀測站重大訊息",
    pubDate: new Date(`${a.date}T00:00:00+08:00`).toISOString(),
    sourceId: "official-announcement" as const,
    authority: "official" as const,
    symbols: [symbol],
  }));
}

/** 美股 Google News 每個語言版各抓幾則：搜尋結果常混進報價頁（頁面層會過濾掉，見 newsExtras.isNonNewsTitle），多抓一些過濾後才夠看。 */
const US_GOOGLE_PER_LOCALE = 8;

/** 個股的多來源新聞（官方重大訊息＋Google News＋鉅亨網＋Yahoo 股市；美股＝Google 中英＋Finnhub）。 */
export async function fetchStockNewsSources(symbol: string, market: "TW" | "US", query: string, limit = 12): Promise<AggregateResult> {
  const adapters: NewsSourceAdapter[] =
    market === "TW"
      ? [
          { id: "official-announcement", authority: "official", load: () => officialAnnouncements(symbol) },
          { id: "google-news", authority: "media", load: () => fetchNews(query, 8) },
          { id: "cnyes", authority: "media", load: () => fetchCnyesSymbolNews(symbol, 6) },
          { id: "yahoo-tw", authority: "media", load: () => fetchYahooTwStockRss(symbol, 6) },
        ]
      : [
          { id: "google-news", authority: "media", load: () => fetchNewsMulti(query, US_GOOGLE_PER_LOCALE, ["zh-TW", "en-US"]) },
          { id: "finnhub", authority: "media", load: () => fetchFinnhubCompanyNews(symbol, 4) },
        ];
  const r = await aggregateNews(adapters);
  return { ...r, items: r.items.slice(0, limit) };
}

/** 市場面的額外來源（新聞牆用）：鉅亨網台股／頭條＋Yahoo 股市台股大盤。 */
export async function fetchExtraMarketNews(): Promise<AggregateResult> {
  return aggregateNews([
    { id: "cnyes", authority: "media", load: () => fetchCnyesCategoryNews("tw_stock", 30) },
    { id: "cnyes", authority: "media", load: () => fetchCnyesCategoryNews("headline", 20) },
    { id: "yahoo-tw", authority: "media", load: () => fetchYahooTwMarketRss(30) },
  ]);
}
