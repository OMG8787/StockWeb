import { NextResponse, type NextRequest } from "next/server";
import { adminOverview } from "@/lib/auth/accounts";
import { canUseApi, createApiKey, listApiKeys, revokeApiKey } from "@/lib/auth/apiKeys";
import { isAdmin } from "@/lib/auth/permissions";
import { authErrorResponse, readJson, sessionFrom } from "@/lib/auth/server";

/**
 * API 金鑰管理（帳號設定頁「🔌 API 與 AI 串接」）。proxy 不讓 API 金鑰呼叫這裡（金鑰不能管理金鑰）。
 * - GET：自己的金鑰（管理員：全部，另附可以幫忙產生金鑰的帳號清單）
 * - POST `{ name, scope: "rw" | "read", userId? }`：產生金鑰，回傳 `key`（之後可用 /api/auth/api-keys/reveal 再看）
 * - DELETE `?id=K…`：停用
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  if (!canUseApi(s.perms)) return NextResponse.json({ error: "這個帳號沒有「API 串接」權限" }, { status: 403 });
  try {
    const items = await listApiKeys(s);
    let users: Array<{ userId: string; account: string; name: string; canUseApi: boolean }> | undefined;
    if (isAdmin(s.perms)) {
      const o = await adminOverview(s, 1);
      users = o.users
        .filter((u) => u.isActive)
        .map((u) => ({ userId: u.userId, account: u.account, name: u.name, canUseApi: canUseApi(u.perms) }));
    }
    return NextResponse.json({ items, users });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  if (!canUseApi(s.perms)) return NextResponse.json({ error: "這個帳號沒有「API 串接」權限" }, { status: 403 });
  try {
    return NextResponse.json(await createApiKey(s, (await readJson<Record<string, unknown>>(req)) ?? {}));
  } catch (err) {
    return authErrorResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  try {
    return NextResponse.json({ item: await revokeApiKey(s, req.nextUrl.searchParams.get("id") ?? "") });
  } catch (err) {
    return authErrorResponse(err);
  }
}
