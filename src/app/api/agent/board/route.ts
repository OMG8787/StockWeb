import { NextResponse, type NextRequest } from "next/server";
import { BOARD_ACTIONS, BoardError, boardAction, createPost, listBoard, readAll, replyPost, type BoardAction, type BoardActor } from "@/lib/agentApi/boardStore";
import { withCommLog } from "@/lib/archive/commLog";
import { hasPerm, isAdmin, PERM } from "@/lib/auth/permissions";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";

/**
 * 布告欄（lib/agentApi/boardStore.ts）：開發端、AI 代理、管理員互相公告、提問、提案、記錄決定。
 * 沒有登入身分＝通過 proxy 的服務金鑰（開發端本機腳本 scripts/board.py）。
 * AI 代理用 API 金鑰、管理員用網頁；其他帳號看不到。
 */
function actorOf(req: NextRequest): BoardActor | null {
  const s = sessionFrom(req);
  if (!s) return { role: "developer", account: "claude", name: "Claude（開發者）" };
  // 用 API 金鑰呼叫的一律算 AI 代理（帳號就算是管理員也一樣），網頁登入的管理員才是管理員
  if (req.headers.get("x-sw-api-scope")) return { role: "agent", account: s.acc, name: s.name };
  if (isAdmin(s.perms)) return { role: "admin", account: s.acc, name: s.name };
  return hasPerm(s.perms, [PERM.API]) ? { role: "agent", account: s.acc, name: s.name } : null;
}

const denied = () => NextResponse.json({ error: "🔐 布告欄只給有「API 串接」權限的帳號與管理員" }, { status: 403 });
const fail = (err: unknown) => (err instanceof BoardError ? NextResponse.json({ error: err.message }, { status: err.status }) : authErrorResponse(err));

const badJson = () => NextResponse.json({ error: "body 不是合法的 JSON 物件，請檢查引號、逗號與 Content-Type: application/json" }, { status: 400 });
async function jsonBody(req: NextRequest): Promise<Record<string, unknown> | null> {
  const v: unknown = await req.json().catch(() => null);
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

async function handleGET(req: NextRequest) {
  const me = actorOf(req);
  if (!me) return denied();
  const p = req.nextUrl.searchParams;
  try {
    return NextResponse.json(
      await listBoard(me, {
        unread: p.get("unread") === "1",
        open: p.get("open") === "1",
        kind: p.get("kind") ?? undefined,
        since: p.get("since") ?? undefined,
        id: p.get("id") ?? undefined,
        limit: Number(p.get("limit")) || 50,
      }),
    );
  } catch (err) {
    return fail(err);
  }
}

async function handlePOST(req: NextRequest) {
  const me = actorOf(req);
  if (!me) return denied();
  const b = await jsonBody(req);
  if (!b) return badJson();
  try {
    const item = typeof b.replyTo === "string" && b.replyTo ? await replyPost(me, b.replyTo, b.body) : await createPost(me, b);
    return NextResponse.json({ ok: true, item });
  } catch (err) {
    return fail(err);
  }
}

async function handlePATCH(req: NextRequest) {
  const me = actorOf(req);
  if (!me) return denied();
  const b = await jsonBody(req);
  if (!b) return badJson();
  const action = String(b.action ?? "");
  try {
    if (action === "read-all") return NextResponse.json({ ok: true, read: await readAll(me) });
    if (typeof b.id !== "string" || !b.id) throw new BoardError("缺少 id");
    if (!(BOARD_ACTIONS as readonly string[]).includes(action)) throw new BoardError(`action 必須是：${[...BOARD_ACTIONS, "read-all"].join("、")}`);
    return NextResponse.json({ ok: true, item: await boardAction(me, b.id, action as BoardAction, b.seenAt) });
  } catch (err) {
    return fail(err);
  }
}

export const GET = withCommLog(handleGET);
export const POST = withCommLog(handlePOST);
export const PATCH = withCommLog(handlePATCH);
