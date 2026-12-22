import { NextResponse, type NextRequest } from "next/server";
import { taipeiNow } from "@/lib/auth/accounts";
import { isAdmin } from "@/lib/auth/permissions";
import { readJson, sessionFrom } from "@/lib/auth/server";
import { getSystemSettings, saveSystemSettings, type SystemSettings } from "@/lib/systemSettings";

/**
 * 全站系統開關（帳號設定頁「🛠 系統開關」）：只有系統管理員（proxy 已用「系統管理」權限擋；API 金鑰不能呼叫 /api/admin）。
 * GET 讀、POST { apiKeysEnabled?, autoFixEnabled? } 存。
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return NextResponse.json({ error: "只有系統管理員能查看" }, { status: 403 });
  return NextResponse.json({ settings: await getSystemSettings(0) });
}

export async function POST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return NextResponse.json({ error: "只有系統管理員能切換系統開關" }, { status: 403 });
  const b = (await readJson<Partial<SystemSettings>>(req)) ?? {};
  try {
    return NextResponse.json({ settings: await saveSystemSettings(b, s.name, taipeiNow()) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 503 });
  }
}
