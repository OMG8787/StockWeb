import { NextResponse, type NextRequest } from "next/server";
import { canUseApi, revealApiKey } from "@/lib/auth/apiKeys";
import { authErrorResponse, readJson, sessionFrom } from "@/lib/auth/server";

/**
 * 顯示 API 金鑰全文（帳號設定頁金鑰清單的「顯示」）。POST `{ id: "K…" }` → `{ key, item }`。
 * 只限本人或管理員登入網站操作；proxy 不讓 API 金鑰呼叫 /api/auth/（金鑰不能拿來看金鑰）。
 */
export async function POST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  if (!canUseApi(s.perms)) return NextResponse.json({ error: "這個帳號沒有「API 串接」權限" }, { status: 403 });
  try {
    const body = (await readJson<{ id?: unknown }>(req)) ?? {};
    const res = NextResponse.json(await revealApiKey(s, String(body.id ?? "")));
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    return authErrorResponse(err);
  }
}
