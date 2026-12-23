import { NextResponse, type NextRequest } from "next/server";
import { commActor, readCommDay } from "@/lib/archive/commLog";
import { isDay, shiftDay } from "@/lib/archive/keys";
import { isAdmin } from "@/lib/auth/permissions";
import { sessionFrom } from "@/lib/auth/server";

/**
 * 代理與開發者的溝通紀錄（唯讀；不列在 API 一覽，見 lib/archive/commLog.ts）。
 * 只給：管理員登入（不是透過 API 金鑰）或服務金鑰（開發者本機腳本）。API 金鑰在 proxy 就被擋（KEY_BLOCKED_PREFIXES）。
 * GET ?day=YYYY-MM-DD（預設今天，台北）&days=1～14（往前幾天）&actor=agent|claude&limit（預設 200，最多 2000）
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  const viaKey = !!req.headers.get("x-sw-api-scope");
  const service = commActor(req.headers) === "claude";
  if (!service && !(s && !viaKey && isAdmin(s.perms))) return NextResponse.json({ error: "找不到" }, { status: 404 });
  const p = req.nextUrl.searchParams;
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const day = isDay(p.get("day")) ? (p.get("day") as string) : today;
  const days = Math.min(14, Math.max(1, Number(p.get("days")) || 1));
  const actor = p.get("actor");
  const limit = Math.min(2000, Math.max(1, Number(p.get("limit")) || 200));
  const lists = await Promise.all(Array.from({ length: days }, (_, i) => readCommDay(shiftDay(day, -i))));
  const items = lists
    .flat()
    .filter((e) => !actor || e.actor === actor)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, limit);
  return NextResponse.json({ day, days, count: items.length, items });
}
