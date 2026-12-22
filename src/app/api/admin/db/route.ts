import { NextResponse, type NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth/permissions";
import { sessionFrom } from "@/lib/auth/server";
import { archiveBackup, archiveConfigured } from "@/lib/archive/gasClient";
import { readDbStatus } from "@/lib/archive/usage";

/**
 * 資料庫用量與備份（帳號設定頁「🗄 資料庫用量與備份」）：只有系統管理員（proxy 擋 /api/admin；API 金鑰不能呼叫）。
 * GET＝Redis 用量（Upstash 免費方案上限）＋紀錄庫試算表用量與上次備份；POST＝立即備份紀錄庫（複製整份試算表到雲端硬碟）。
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return NextResponse.json({ error: "只有系統管理員能查看" }, { status: 403 });
  return NextResponse.json(await readDbStatus());
}

export async function POST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return NextResponse.json({ error: "只有系統管理員能備份" }, { status: 403 });
  if (!archiveConfigured()) return NextResponse.json({ error: "尚未設定紀錄庫（ARCHIVE_GAS_URL／ARCHIVE_GAS_SECRET）" }, { status: 503 });
  try {
    return NextResponse.json({ backup: await archiveBackup() });
  } catch (err) {
    return NextResponse.json({ error: `備份失敗：${(err as Error).message}` }, { status: 502 });
  }
}
