import { NextResponse, type NextRequest } from "next/server";
import { adminLink, listLinks, removeLink, requestLink, respondLink, setAllowOperate } from "@/lib/auth/accountLinks";
import { AuthError } from "@/lib/auth/accounts";
import { authErrorResponse, readJson, sessionFrom } from "@/lib/auth/server";
import type { SessionPayload } from "@/lib/auth/sessionCookie";

/**
 * 帳號連結管理（帳號設定頁「🔗 連結帳號」）。在 /api/auth/ 底下＝API 金鑰不能呼叫，要本人登入操作。
 * - GET：我的連結
 * - POST { action: "request", account }｜{ action: "accept"｜"reject"｜"remove", id }｜{ action: "allow", id, allow }｜{ action: "admin", accountA, accountB }
 */
async function run(req: NextRequest, fn: (s: SessionPayload) => Promise<unknown>) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  try {
    await fn(s);
    return NextResponse.json({ items: await listLinks(s.uid) });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export const GET = (req: NextRequest) => run(req, async () => undefined);

export const POST = (req: NextRequest) =>
  run(req, async (s) => {
    const b = (await readJson<Record<string, unknown>>(req)) ?? {};
    const str = (k: string) => String(b[k] ?? "").trim();
    switch (b.action) {
      case "request": return requestLink(s, str("account"));
      case "accept": return respondLink(s, str("id"), true);
      case "reject": return respondLink(s, str("id"), false);
      case "remove": return removeLink(s, str("id"));
      case "allow": return setAllowOperate(s, str("id"), b.allow === true);
      case "admin": return adminLink(s, str("accountA"), str("accountB"));
      default: throw new AuthError("action 不正確");
    }
  });
