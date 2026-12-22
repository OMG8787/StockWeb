import { NextResponse, type NextRequest } from "next/server";
import { runArchive, archiveUsage } from "@/lib/archive/archiveJob";
import { archiveStatus } from "@/lib/archive/gasClient";
import { taipeiDayKey } from "@/lib/pollingSchedule";

export const maxDuration = 120;

/**
 * 每日歸檔（GitHub Actions .github/workflows/archive.yml 每天台北 01:30 呼叫；Vercel Hobby 的 cron 已用滿兩個）。
 * 把昨天與前天的 API 紀錄、資料差異、回饋、歷史數據摘要寫進紀錄庫，並記錄當天資料庫用量。
 * 一定要設定 CRON_SECRET 並帶 Authorization: Bearer（沒設定就拒絕，因為這支會寫入紀錄庫）。
 * ?days=YYYY-MM-DD,YYYY-MM-DD 可手動指定補歸檔的日子（重跑安全：紀錄庫依 Uid 去重）。
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "伺服器沒有設定 CRON_SECRET" }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const daysParam = req.nextUrl.searchParams.get("days");
  const days = daysParam ? daysParam.split(",").map((d) => d.trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 14) : undefined;
  try {
    const r = await runArchive({ days });
    if (!r.configured) return NextResponse.json({ ok: true, configured: false, note: "尚未設定 ARCHIVE_GAS_URL／ARCHIVE_GAS_SECRET，紀錄只留在 Redis" });
    let usage: string;
    try {
      const st = await archiveStatus();
      await archiveUsage(taipeiDayKey(), st?.usedCells ?? null, st?.percent ?? null);
      usage = "ok";
    } catch (err) {
      usage = `失敗：${(err as Error).message}`;
    }
    const errors = r.results.flatMap((x) => x.errors);
    return NextResponse.json({ ok: errors.length === 0, results: r.results, usage }, { status: errors.length ? 502 : 200 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
