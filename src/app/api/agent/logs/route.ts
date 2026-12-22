import { NextResponse, type NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth/permissions";
import { sessionFrom } from "@/lib/auth/server";
import { LOG_KINDS, queryLogs, type LogKind } from "@/lib/archive/logsQuery";
import { isDay } from "@/lib/archive/keys";

/**
 * 紀錄查詢（唯讀）：GET /api/agent/logs?kind=api|versions|feedback|history|discrepancy|usage&from=&to=&limit=
 * 登入或 API 金鑰可讀；API 呼叫紀錄、回饋一般帳號只看自己的，管理員與本機腳本（服務金鑰）看全部。
 * **全站沒有任何刪除紀錄的 API**（2026-12-22 使用者：「API 沒有刪除功能所以不能刪除紀錄」）。
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  const p = req.nextUrl.searchParams;
  const kind = p.get("kind") ?? "";
  if (!(LOG_KINDS as readonly string[]).includes(kind)) {
    return NextResponse.json({ error: `kind 必須是：${LOG_KINDS.join("、")}` }, { status: 400 });
  }
  const from = p.get("from") ?? undefined;
  const to = p.get("to") ?? undefined;
  if ((from && !isDay(from)) || (to && !isDay(to)) || (from && to && from > to)) {
    return NextResponse.json({ error: "from／to 必須是 YYYY-MM-DD，且 from ≤ to" }, { status: 400 });
  }
  const limit = Math.min(Math.max(Math.floor(Number(p.get("limit") ?? "100")) || 100, 1), 1000);
  const viewer = !s || isAdmin(s.perms) ? { all: true } : { all: false, uid: s.uid, account: s.acc };
  try {
    const r = await queryLogs(kind as LogKind, { from, to, limit }, viewer);
    return NextResponse.json({ kind, count: r.items.length, source: r.source, ...(r.note ? { note: r.note } : {}), items: r.items });
  } catch (err) {
    console.error("[agent/logs]", err);
    return NextResponse.json({ error: "紀錄暫時讀不到" }, { status: 503 });
  }
}
