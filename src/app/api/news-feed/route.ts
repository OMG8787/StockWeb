import { NextRequest, NextResponse } from "next/server";
import { getNewsFeed, NEWS_FEED_PAGE_SIZE, summarizeItems } from "@/lib/ai/newsfeed";
import { privateCache } from "@/lib/apiCache";
import { getFeedExtras, mergeFeedItems } from "@/lib/newsExtras";

// Building the pool fans out to a dozen+ Google News requests plus an AI
// classification call on a cache-cold generation — same reasoning as
// api/daily-brief's maxDuration bump.
export const maxDuration = 60;

const DEFAULT_LIMIT = NEWS_FEED_PAGE_SIZE;
const MAX_LIMIT = 50;

/**
 * Backs the infinite-scroll list on /news. `pinned` is only included on the
 * first page (offset 0) — later pages just page through `items`, which
 * already excludes whatever was pinned so nothing repeats. `?refresh=1`
 * forces the underlying feed to regenerate (see getNewsFeed/cache.ts
 * forceRefresh), the same manual escape hatch as /api/daily-brief.
 */
export async function GET(req: NextRequest) {
  const offset = Math.max(0, Number.parseInt(req.nextUrl.searchParams.get("offset") ?? "0", 10) || 0);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(req.nextUrl.searchParams.get("limit") ?? "", 10) || DEFAULT_LIMIT));
  const forceRefresh = req.nextUrl.searchParams.get("refresh") === "1";

  try {
    const [feed, extras] = await Promise.all([getNewsFeed(forceRefresh), getFeedExtras().catch(() => [])]);
    // 多來源（鉅亨網、Yahoo 股市）＋ Muse 寫入只在頁面這層合併，AI 用的 getNewsFeed 不變（見 lib/newsExtras.ts）。
    const all = mergeFeedItems(feed.items, extras);
    const page = await summarizeItems(all.slice(offset, offset + limit));
    return NextResponse.json({
      pinned: offset === 0 ? feed.pinned : [],
      items: page,
      hasMore: offset + limit < all.length,
      generatedAt: feed.generatedAt,
    }, { headers: forceRefresh ? undefined : privateCache(120, 600) }); // 新聞牆約每小時換一批；手動「重新整理」(refresh=1) 不快取
  } catch (err) {
    console.error("[api/news-feed] failed:", err);
    return NextResponse.json({ error: "新聞暫時無法取得" }, { status: 503 });
  }
}
