import { cached, fetchWithTimeout } from "../cache";
import type { SourcedNews } from "./types";

/**
 * Yahoo 奇摩股市 RSS（免金鑰、免費；2026-12-22 實測 200）：
 * - 個股：https://tw.stock.yahoo.com/rss?s={代號}
 * - 台股大盤：https://tw.stock.yahoo.com/rss?category=tw-market
 * 標題與內文用 CDATA 包，pubDate 是 RFC 822。
 */

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" };
const TTL_MS = 5 * 60_000;
const TIMEOUT_MS = 5000;

function unwrap(s: string | undefined): string {
  if (!s) return "";
  const m = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  const v = m ? m[1] : s;
  return v
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

/** 純函式（有測試）：Yahoo 股市 RSS → 統一格式。 */
export function parseYahooTwRss(xml: string, limit = 20): SourcedNews[] {
  const out: SourcedNews[] = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m: RegExpExecArray | null;
  while (out.length < limit && (m = re.exec(xml))) {
    const b = m[1];
    const title = unwrap(b.match(/<title>([\s\S]*?)<\/title>/)?.[1]);
    const pub = unwrap(b.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]);
    const link = unwrap(b.match(/<link>([\s\S]*?)<\/link>/)?.[1]);
    const t = Date.parse(pub);
    if (!title || !Number.isFinite(t)) continue;
    // 內文開頭常是「【財訊快報／編輯部】」這種媒體名，抓出來當 source；沒有就寫 Yahoo股市。
    const desc = unwrap(b.match(/<description>([\s\S]*?)<\/description>/)?.[1]);
    const media = /^【([^／】]{1,12})(?:／[^】]*)?】/.exec(desc)?.[1];
    out.push({
      title,
      source: media ? `${media}（Yahoo股市）` : "Yahoo股市",
      pubDate: new Date(t).toISOString(),
      link: link || undefined,
      sourceId: "yahoo-tw",
      authority: "media",
    });
  }
  return out;
}

async function getXml(url: string): Promise<string> {
  const res = await fetchWithTimeout(url, TIMEOUT_MS, { headers: UA });
  return res.text();
}

export function fetchYahooTwStockRss(symbol: string, limit = 6): Promise<SourcedNews[]> {
  return cached(`news:yahoo-tw:sym:v1:${symbol}:${limit}`, TTL_MS, async () =>
    parseYahooTwRss(await getXml(`https://tw.stock.yahoo.com/rss?s=${encodeURIComponent(symbol)}`), limit)
  );
}

export function fetchYahooTwMarketRss(limit = 30): Promise<SourcedNews[]> {
  return cached(`news:yahoo-tw:mkt:v1:${limit}`, TTL_MS, async () =>
    parseYahooTwRss(await getXml("https://tw.stock.yahoo.com/rss?category=tw-market"), limit)
  );
}
