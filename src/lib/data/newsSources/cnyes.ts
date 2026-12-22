import { cached, fetchWithTimeout } from "../cache";
import type { SourcedNews } from "./types";

/**
 * 鉅亨網新聞（免金鑰、免費的公開 JSON；2026-12-22 實測 200，category/tw_stock 與個股 symbolNews 都可用）：
 * - 分類：https://api.cnyes.com/media/api/v1/newslist/category/{tw_stock|headline|wd_stock}?limit=N
 * - 個股：https://api.cnyes.com/media/api/v1/newslist/TWS:{代號}:STOCK/symbolNews?limit=N
 * 每則有 newsId、title、publishAt（epoch 秒）、market[].code（相關代號）。連結＝https://news.cnyes.com/news/id/{newsId}。
 */

interface CnyesRow {
  newsId?: number;
  title?: string;
  publishAt?: number;
  market?: Array<{ code?: string }> | null;
  stock?: string[] | null;
}

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", Accept: "application/json" };
const TTL_MS = 5 * 60_000;
const TIMEOUT_MS = 5000;

/** 純函式（有測試）：鉅亨網清單 JSON → 統一格式。 */
export function parseCnyesList(json: unknown, limit = 20): SourcedNews[] {
  const rows = ((json as { items?: { data?: CnyesRow[] } })?.items?.data ?? []) as CnyesRow[];
  const out: SourcedNews[] = [];
  for (const r of rows) {
    if (!r.title || !r.newsId || !Number.isFinite(r.publishAt)) continue;
    const symbols = [...new Set([...(r.market ?? []).map((m) => m?.code ?? ""), ...(r.stock ?? [])].filter((c) => /^[0-9A-Z]{4,6}$/.test(c)))];
    out.push({
      title: r.title.trim(),
      source: "鉅亨網",
      pubDate: new Date((r.publishAt as number) * 1000).toISOString(),
      link: `https://news.cnyes.com/news/id/${r.newsId}`,
      sourceId: "cnyes",
      authority: "media",
      ...(symbols.length ? { symbols } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetchWithTimeout(url, TIMEOUT_MS, { headers: UA });
  return res.json();
}

export function fetchCnyesSymbolNews(symbol: string, limit = 6): Promise<SourcedNews[]> {
  return cached(`news:cnyes:sym:v1:${symbol}:${limit}`, TTL_MS, async () =>
    parseCnyesList(await getJson(`https://api.cnyes.com/media/api/v1/newslist/TWS:${encodeURIComponent(symbol)}:STOCK/symbolNews?limit=${limit}`), limit)
  );
}

export function fetchCnyesCategoryNews(category: "tw_stock" | "headline" | "wd_stock", limit = 30): Promise<SourcedNews[]> {
  return cached(`news:cnyes:cat:v1:${category}:${limit}`, TTL_MS, async () =>
    parseCnyesList(await getJson(`https://api.cnyes.com/media/api/v1/newslist/category/${category}?limit=${limit}`), limit)
  );
}
