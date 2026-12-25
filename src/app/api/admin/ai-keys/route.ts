import { NextResponse, type NextRequest } from "next/server";
import { isAdmin } from "@/lib/auth/permissions";
import { readJson, sessionFrom } from "@/lib/auth/server";
import { addAdminProviderKey, listAdminProviderKeys, moveAdminProviderKey, removeAdminProviderKey } from "@/lib/ai/adminProviderKeys";

/**
 * 管理頁新增的 AI 金鑰（/admin「🤖 AI 排序」；只有系統管理員，API 金鑰不能呼叫 /api/admin）。金鑰全文永遠不回傳。
 * GET：清單（末 4 碼）。POST：{ action: "add", provider, key, label? } ／ { action: "move", id, dir: -1|1 }。DELETE ?id=AK…
 */
const deny = () => NextResponse.json({ error: "只有系統管理員能管理 AI 金鑰" }, { status: 403 });
const fail = (err: unknown) => NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });

export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return deny();
  return NextResponse.json({ items: await listAdminProviderKeys() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return deny();
  const b = (await readJson<{ action?: string; provider?: unknown; key?: unknown; label?: unknown; id?: unknown; dir?: unknown }>(req)) ?? {};
  try {
    if (b.action === "add") return NextResponse.json({ item: await addAdminProviderKey({ provider: b.provider, key: b.key, label: b.label }, s.name) });
    if (b.action === "move") {
      await moveAdminProviderKey(String(b.id ?? ""), b.dir === -1 ? -1 : 1);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "未知的動作" }, { status: 400 });
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return deny();
  try {
    await removeAdminProviderKey(req.nextUrl.searchParams.get("id") ?? "");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err);
  }
}
