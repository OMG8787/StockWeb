/**
 * 排程工作在哪裡跑——唯一開關：策略自動歷年回測、雙榜，以及 lib/cronJobs.ts 的全部排程工作（模擬倉、AI 模擬組合、學習、警示…）。
 * 2026-12-29 Vercel Hobby 30 天 Active CPU 用到 98%（4 小時上限，超過整個團隊停用），改由 GitHub Actions 跑
 * （.github/workflows/heavy-jobs.yml → scripts/jobs/heavy.ts、market-jobs.yml → scripts/jobs/market-loop.ts；公開 repo 標準機器免費），直接讀寫同一個 Turso 資料庫。
 * Vercel 端（API 路由、warm-cache）只在 HEAVY_JOBS_ON_VERCEL=1 時才自己跑，當作 GitHub 排程壞掉時的退路。
 */
export const HEAVY_JOBS_ON_VERCEL = process.env.HEAVY_JOBS_ON_VERCEL === "1";
