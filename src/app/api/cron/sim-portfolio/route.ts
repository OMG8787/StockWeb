import { NextRequest, NextResponse } from "next/server";
import { runSimPortfolio } from "@/lib/simPortfolio/run";
import { runConservativePortfolio } from "@/lib/simPortfolio/runConservative";
import { parseSimProfile } from "@/lib/simPortfolio/profiles";

/**
 * AI 模擬投資組合的執行（見 lib/simPortfolio/run.ts）。平常由 /api/cron/warm-cache（cron-job.org 每 5 分鐘）順帶觸發；
 * 這支給手動觸發，行為完全相同：只在執行時點（08:30 盤前名單不成交；09:00～13:25 每 30 分鐘連續檢查；09:30、11:00、12:30 重點時點；14:35 結算與檢討）且這個時點今天還沒做過時才執行，
 * 不提供強制重跑（避免任何人重複觸發造成重複交易）。`?profile=conservative` 跑保守派、`?profile=muse` 跑 Muse 提案影子組合（預設積極派）。跟其他 cron 一樣：有設 CRON_SECRET 就要帶 Authorization: Bearer。
 */
export const maxDuration = 90;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const profile = parseSimProfile(req.nextUrl.searchParams.get("profile"));
  const result = profile === "aggressive" ? await runSimPortfolio() : await runConservativePortfolio({ profile });
  return NextResponse.json({ ok: result.status !== "failed", ...result }, { status: result.status === "failed" ? 503 : 200 });
}
