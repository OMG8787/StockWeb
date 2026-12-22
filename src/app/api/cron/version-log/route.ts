import { NextResponse, type NextRequest } from "next/server";
import { addVersion, normalizeVersion } from "@/lib/archive/versionLog";

/**
 * 版本紀錄（GitHub Actions .github/workflows/version-log.yml 在每次 push 後呼叫；自動修改流程也會呼叫）。
 * POST { commit, title, body?, source?, issueIds?, testResult?, author? }，要帶 Authorization: Bearer <CRON_SECRET>。
 * 同一個 commit 只記一次；只增不刪。
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "伺服器沒有設定 CRON_SECRET" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const entry = normalizeVersion(b);
  if (!entry) return NextResponse.json({ error: "缺少 commit（7～40 位十六進位）或 title" }, { status: 400 });
  try {
    const r = await addVersion(entry);
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 503 });
  }
}
