import { NextResponse, type NextRequest } from "next/server";
import { withCommLog } from "@/lib/archive/commLog";
import { canUseApi } from "@/lib/auth/apiKeys";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import { invalidateDailyBoard } from "@/lib/dailyBoard/read";
import { normalizeMuseNote, readMuseNote, writeMuseNote } from "@/lib/dailyBoard/note";

/**
 * 小奧寫入每日布告欄的自訂段落（FBab8f87）：POST { text, slot? } 覆寫最新一份；GET 讀目前這份。
 * GET /api/agent/daily-board 的 format=text 會在系統清單後面接「■ 小奧最新名單（slot 班，更新時間）」，json 多 museNote 欄位。
 * 權限同 daily-board：「API 串接」或管理員；服務金鑰也可以。
 */
function denied(req: NextRequest) {
  const s = sessionFrom(req);
  return s && !canUseApi(s.perms) ? NextResponse.json({ error: "🔐 寫入每日布告欄需要「API 串接」權限" }, { status: 403 }) : null;
}

async function handleGET(req: NextRequest) {
  const no = denied(req);
  if (no) return no;
  try {
    return NextResponse.json({ note: await readMuseNote() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return authErrorResponse(err);
  }
}

async function handlePOST(req: NextRequest) {
  const no = denied(req);
  if (no) return no;
  try {
    const input = await req.json().catch(() => ({}));
    const ok = normalizeMuseNote(input ?? {});
    if (typeof ok === "string") return NextResponse.json({ error: ok }, { status: 400 });
    const note = { ...ok, updatedAt: new Date().toISOString(), by: sessionFrom(req)?.acc ?? "service" };
    await writeMuseNote(note);
    invalidateDailyBoard();
    return NextResponse.json({ ok: true, note });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export const GET = withCommLog(handleGET);
export const POST = withCommLog(handlePOST);
