import { redis } from "@/lib/data/kv";
import { getSystemSettings } from "@/lib/systemSettings";

/**
 * 回報觸發自動修改（2026-12-22 使用者決定「回報觸發＋每日巡檢」）：
 * AI 代理回報問題後，若系統管理員打開了「自動修改發布」，通知 GitHub 啟動 .github/workflows/auto-fix.yml。
 * 20 分鐘內只觸發一次（Redis nx 鎖）——多筆回報合併成同一次修改。需要環境變數：
 *   GITHUB_DISPATCH_TOKEN（fine-grained PAT，只給這個 repo 的 Contents: Read and write）、GITHUB_REPO（例：OMG8787/StockWeb）。
 * 任何失敗都只記 log、不影響回報本身（每日巡檢會補漏）。
 */
export const AUTO_FIX_LOCK_KEY = "autofix:dispatch-lock:v1";
export const AUTO_FIX_LOCK_SEC = 20 * 60;

export type DispatchOutcome = "disabled" | "not-configured" | "locked" | "dispatched" | "failed";

export async function maybeDispatchAutoFix(): Promise<DispatchOutcome> {
  try {
    if (!(await getSystemSettings()).autoFixEnabled) return "disabled";
    const token = process.env.GITHUB_DISPATCH_TOKEN;
    const repo = process.env.GITHUB_REPO;
    if (!token || !repo || !redis) return "not-configured";
    const got = await redis.set(AUTO_FIX_LOCK_KEY, new Date().toISOString(), { ex: AUTO_FIX_LOCK_SEC, nx: true });
    if (!got) return "locked";
    const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "stockweb-auto-fix",
      },
      body: JSON.stringify({ event_type: "agent-issue" }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status !== 204) {
      console.warn("[autoFix] dispatch 失敗", res.status);
      await redis.del(AUTO_FIX_LOCK_KEY).catch(() => 0);
      return "failed";
    }
    return "dispatched";
  } catch (err) {
    console.warn("[autoFix] dispatch 例外", (err as Error).message);
    return "failed";
  }
}
