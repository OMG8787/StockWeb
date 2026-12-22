import { NextResponse, type NextRequest } from "next/server";
import { taipeiNow } from "@/lib/auth/accounts";
import { isAdmin } from "@/lib/auth/permissions";
import { readJson, sessionFrom } from "@/lib/auth/server";
import { saveAiOrderConfig, sanitizeOrderEntries } from "@/lib/ai/aiOrder";
import { aiOrderOverview, testOrderEntry } from "@/lib/ai/aiOrderAdmin";

export const maxDuration = 60;

/**
 * 🤖 AI 排序（/admin 分頁）：只有系統管理員（proxy 已用「系統管理」權限擋；API 金鑰不能呼叫 /api/admin）。
 * GET：目前順序與狀態。POST：
 *   { action: "save", entries: [{ provider, model?, key? }, …] } 存自訂順序
 *   { action: "auto" } 回到自動排序
 *   { action: "test", entry: { provider, model?, key? } } 測試這一項（每把金鑰各 1 次免費額度）
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return NextResponse.json({ error: "只有系統管理員能查看" }, { status: 403 });
  return NextResponse.json(await aiOrderOverview());
}

export async function POST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !isAdmin(s.perms)) return NextResponse.json({ error: "只有系統管理員能調整 AI 排序" }, { status: 403 });
  const b = (await readJson<{ action?: string; entries?: unknown; entry?: unknown }>(req)) ?? {};
  try {
    if (b.action === "test") {
      const [entry] = sanitizeOrderEntries([b.entry]);
      if (!entry) return NextResponse.json({ error: "要測試的項目格式不對" }, { status: 400 });
      return NextResponse.json({ results: await testOrderEntry(entry) });
    }
    if (b.action === "save" || b.action === "auto") {
      await saveAiOrderConfig({ mode: b.action === "save" ? "custom" : "auto", entries: b.entries }, s.name, taipeiNow());
      return NextResponse.json(await aiOrderOverview());
    }
    return NextResponse.json({ error: "不認得的動作" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
