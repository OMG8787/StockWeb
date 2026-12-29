import { NextResponse, type NextRequest } from "next/server";
import { runClosingSims } from "@/lib/strategy/simClose";
import { HEAVY_JOBS_ON_VERCEL } from "@/lib/offload";

/**
 * 每個交易日收盤、法人資料公布後（vercel.json：台北 16:40）依策略自動交易所有開著自動交易的模擬倉。
 * 每個模擬倉一天只跑一次（runSim 會略過今天已跑過的），所以重複觸發無害。
 * 有設 CRON_SECRET 時要帶 Authorization: Bearer <secret>（Vercel Cron 會自動帶）。
 */
export const maxDuration = 300;
/** 留時間寫回試算表，不要剛好卡在 Vercel 上限 */
const BUDGET_MS = 270_000;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // 2026-12-29 起由 GitHub Actions 跑（lib/offload.ts）；Vercel Cron 照樣會打這支，只回一句、不計算
  if (!HEAVY_JOBS_ON_VERCEL) return NextResponse.json({ ok: true, skipped: "收盤型模擬倉改由 GitHub Actions 結算（scripts/jobs/market-loop.ts）" });
  try {
    return NextResponse.json({ ok: true, ...(await runClosingSims(BUDGET_MS)) });
  } catch (err) {
    // 例如帳號資料庫讀不到 Sims 表
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 503 });
  }
}
