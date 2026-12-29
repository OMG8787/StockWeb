import { listAllAutoSims } from "./store";
import { DataCache, runSim, withFreshSim, type RunResult } from "./runner";
import { searchStocks } from "@/lib/data";

export type ClosingSimResult = RunResult | { simId: string; error: string };

/**
 * 收盤型模擬倉的每日自動交易＋盤中型的收盤結算（唯一來源，2026-12-29 從 api/cron/sims 搬出來）。
 * 每個模擬倉一天只跑一次（runSim 會略過今天已跑過的），重複呼叫無害。
 * 平常由 GitHub Actions 在交易日 16:40 後呼叫（scripts/jobs/market-loop.ts）；HEAVY_JOBS_ON_VERCEL=1 時由 Vercel Cron（vercel.json 16:40）呼叫。
 */
export async function runClosingSims(budgetMs: number): Promise<{ count: number; results: ClosingSimResult[] }> {
  const started = Date.now();
  // 順便觸發全市場報價表（收盤後會記一筆每日成交量，股票篩選的 5 日均量／當週／當月靠它累積）
  await searchStocks({ market: "TW", sortBy: "volume", sortDir: "desc" }).catch(() => []);
  const sims = await listAllAutoSims();
  const cache = new DataCache(new Set()); // 所有模擬倉共用：同一檔股票只抓一次
  const results: ClosingSimResult[] = [];
  for (const sim of sims) {
    if (Date.now() - started > budgetMs) {
      results.push({ simId: sim.id, error: "時間不夠，留給下一次排程" });
      continue;
    }
    try {
      // 每個模擬倉抓資料的期限＝整體剩餘時間，留 30 秒寫回；盤中型（schedule＝intraday）盤中已交易過，收盤只結算淨值。
      // 跟盤中檢查、手動 run 同一把鎖，鎖內重讀最新狀態（FBceffd94）；拿不到鎖最多等 20 秒，仍拿不到就留給下一次排程
      results.push(
        await withFreshSim(sim.id, null, "收盤結算", 20_000, (fresh) =>
          runSim(fresh, { cache, deadline: started + budgetMs - 30_000, mode: fresh.schedule === "intraday" ? "settle" : "close" }),
        ),
      );
    } catch (err) {
      results.push({ simId: sim.id, error: (err as Error).message });
    }
  }
  return { count: sims.length, results };
}
