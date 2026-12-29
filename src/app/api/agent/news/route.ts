import { withCommLog } from "@/lib/archive/commLog";
import { NextResponse, type NextRequest } from "next/server";
import { NEWS_SENTIMENTS, type NewsSentiment } from "@/lib/agentApi/newsCheck";
import { NEWS_CHANNELS, NEWS_MAX_PER_POST, NewsInputError, addNews, listNews, newsTimeline, parseNewsBatch, parseTimelineDays, parseNewsInput, type NewsChannel } from "@/lib/agentApi/newsStore";
import { RESEARCH_SLOTS } from "@/lib/agentApi/researchStore";
import { canUseApi } from "@/lib/auth/apiKeys";
import { PERM, hasPerm } from "@/lib/auth/permissions";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";

/**
 * AI 代理寫入的新聞（Muse 排程查新聞寫進來）＋程式比對結果（lib/agentApi/newsCheck.ts）。
 * - POST { items: [...] }：要有「API 串接」權限（或管理員）；最多 NEWS_MAX_PER_POST 筆、同網址去重。
 * - GET：有「行情瀏覽」權限即可查；本機腳本（服務金鑰）也可以。?channel=news|social 只看新聞或社群貼文。
 * - 社群貼文（channel=social）寫入時會比對同代號 72 小時內有沒有官方／媒體新聞佐證（newsCorroborate.ts）。
 */
export const maxDuration = 60;

async function handlePOST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  if (!canUseApi(s.perms)) return NextResponse.json({ error: "🔐 寫入新聞需要「API 串接」權限" }, { status: 403 });
  const b = ((await req.json().catch(() => null)) ?? {}) as { items?: unknown; runId?: unknown; slot?: unknown };
  const raw = Array.isArray(b.items) ? b.items : [];
  if (!raw.length) return NextResponse.json({ error: "缺少 items（陣列）" }, { status: 400 });
  if (raw.length > NEWS_MAX_PER_POST) return NextResponse.json({ error: `一次最多 ${NEWS_MAX_PER_POST} 筆，請分批` }, { status: 400 });
  try {
    const inputs = raw.map((x, i) => parseNewsInput(x, i));
    const batch = parseNewsBatch(b, RESEARCH_SLOTS);
    return NextResponse.json(await addNews(inputs, { uid: s.uid, account: s.acc, name: s.name }, batch));
  } catch (err) {
    if (err instanceof NewsInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    return authErrorResponse(err);
  }
}

export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !hasPerm(s.perms, [PERM.NEWS])) return NextResponse.json({ error: "🔐 需要「重大新聞與研究」權限" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  // 公告時間軸（2026-12-29 FB901fe1ed）：?symbol=0631.HK&timeline=30
  const timelineDays = parseTimelineDays(p.get("timeline"));
  if (timelineDays != null) {
    const sym = (p.get("symbol") ?? "").trim();
    if (!sym) return NextResponse.json({ error: "timeline 要搭配 symbol，例如 ?symbol=0631.HK&timeline=30" }, { status: 400 });
    try {
      return NextResponse.json(await newsTimeline(sym, timelineDays));
    } catch (err) {
      return authErrorResponse(err);
    }
  }
  const since = p.get("since") ?? "";
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) return NextResponse.json({ error: "since 格式是 YYYY-MM-DD" }, { status: 400 });
  const sentiment = p.get("sentiment");
  if (sentiment && !(NEWS_SENTIMENTS as readonly string[]).includes(sentiment)) {
    return NextResponse.json({ error: "sentiment 必須是 positive、negative 或 neutral" }, { status: 400 });
  }
  const limit = Math.min(Math.max(Math.floor(Number(p.get("limit") ?? "50")) || 50, 1), 500);
  const channel = p.get("channel");
  if (channel && !(NEWS_CHANNELS as readonly string[]).includes(channel)) return NextResponse.json({ error: "channel 必須是 news 或 social" }, { status: 400 });
  const slot = p.get("slot") ?? "";
  if (slot && !(RESEARCH_SLOTS as readonly string[]).includes(slot)) return NextResponse.json({ error: `slot 必須是 ${RESEARCH_SLOTS.join("、")} 其中之一` }, { status: 400 });
  try {
    return NextResponse.json(
      await listNews({
        symbol: p.get("symbol") ?? undefined,
        since: since || undefined,
        flagged: p.get("flagged") === "1",
        sentiment: (sentiment as NewsSentiment) || undefined,
        channel: (channel as NewsChannel) || undefined,
        batch: p.get("batch") || undefined,
        slot: slot || undefined,
        limit,
      }),
    );
  } catch (err) {
    return authErrorResponse(err);
  }
}

// 代理與開發者的溝通紀錄（lib/archive/commLog.ts）
export const POST = withCommLog(handlePOST);
