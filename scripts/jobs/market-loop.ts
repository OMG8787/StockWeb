/**
 * GitHub Actions 跑的每 5 分鐘排程迴圈（.github/workflows/market-jobs.yml；2026-12-29 起取代 cron-job.org → Vercel warm-cache 的排程工作，
 * 省 Vercel Active CPU，見 src/lib/offload.ts）。一個 workflow 執行跑一班（最長 5 小時 50 分，GitHub 單一工作上限 6 小時）：
 *   - 每 5 分鐘（對齊整 5 分）呼叫一次 lib/cronJobs.ts 的全部排程工作（各自判斷時點、冪等＋鎖，跟原本 warm-cache 完全同一份清單）；
 *   - 交易日 16:40 後呼叫一次 runClosingSims（收盤型模擬倉自動交易＋盤中型收盤結算，原本是 Vercel Cron）。
 * 班表：早班 07:50 起到 13:40、午班接著跑到 18:45；18:45～07:30 之間被叫起來（22:00、23:00 融資警示）只跑一輪就結束。
 * 同一時間只會有一班（workflow concurrency），重複觸發無害。
 *
 * 用法：npx tsx --conditions=react-server scripts/jobs/market-loop.ts [--once]
 * 環境變數同 heavy.ts（TURSO_DATABASE_URL、TURSO_AUTH_TOKEN、AUTH_STORE=redis；AI 金鑰可選）。
 * 公開 repo 的執行紀錄所有人看得到：只印工作名稱、成功／失敗與耗時，不印內容。
 */
import { SCHEDULED_JOBS } from "@/lib/cronJobs";
import { runClosingSims } from "@/lib/strategy/simClose";
import { refreshDailyBoardSnapshot } from "@/lib/dailyBoard/read";

const TICK_MS = 5 * 60_000;
/** 一班最長跑多久（GitHub 單一工作上限 6 小時，留 10 分鐘給安裝與收尾） */
const SHIFT_MS = 350 * 60_000;
/** 每一輪最多等多久（還沒跑完的留在背景，下一輪照樣開始；各工作自己有鎖，不會重複成交） */
const TICK_WAIT_MS = 4 * 60_000;
const LOOP_FROM_MIN = 7 * 60 + 30;
const LOOP_UNTIL_MIN = 18 * 60 + 45;
const CLOSING_SIMS_FROM_MIN = 16 * 60 + 40;
const CLOSING_SIMS_BUDGET_MS = 20 * 60_000;

function taipei(now = new Date()): { day: string; minutes: number; weekday: number } {
  const t = new Date(now.getTime() + 8 * 3600_000);
  return { day: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes(), weekday: t.getUTCDay() };
}
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 120);

async function runTick(): Promise<void> {
  const t0 = Date.now();
  const results = await Promise.race([
    Promise.allSettled(
      SCHEDULED_JOBS.map(async (job) => {
        const s = Date.now();
        try {
          await job.run();
          return `${job.label} ✓ ${Date.now() - s}ms`;
        } catch (e) {
          return `${job.label} ✗ ${short(e)}`;
        }
      }),
    ),
    sleep(TICK_WAIT_MS).then(() => null),
  ]);
  const { minutes } = taipei();
  if (!results) console.log(`[${hm(minutes)}] 這一輪超過 ${TICK_WAIT_MS / 60_000} 分鐘還沒全部完成，留在背景繼續`);
  else console.log(`[${hm(minutes)}] ${results.map((r) => (r.status === "fulfilled" ? r.value : `✗ ${short(r.reason)}`)).join("｜")}（${Date.now() - t0}ms）`);
  // 每日布告欄清單快照：排程工作跑完才算，讓 API 讀到的是這一輪交易後的狀態（lib/dailyBoard/read.ts）
  const s = Date.now();
  await refreshDailyBoardSnapshot()
    .then(() => console.log(`daily board snapshot ✓ ${Date.now() - s}ms`))
    .catch((e) => console.log(`daily board snapshot ✗ ${short(e)}`));
}

let closingDoneDay = "";
let closingRunning: Promise<void> | null = null;
function maybeClosingSims(): void {
  const { day, minutes, weekday } = taipei();
  if (weekday === 0 || weekday === 6 || minutes < CLOSING_SIMS_FROM_MIN || closingDoneDay === day || closingRunning) return;
  closingRunning = runClosingSims(CLOSING_SIMS_BUDGET_MS)
    .then((r) => {
      const failed = r.results.filter((x) => "error" in x).length;
      console.log(`收盤型模擬倉：${r.count} 個，失敗或延後 ${failed} 個`);
      if (failed === 0) closingDoneDay = day;
    })
    .catch((e) => console.log(`收盤型模擬倉 ✗ ${short(e)}`))
    .finally(() => {
      closingRunning = null;
    });
}

async function main() {
  if (!process.env.TURSO_DATABASE_URL) throw new Error("沒有設定 TURSO_DATABASE_URL");
  const start = taipei();
  const once = process.argv.includes("--once") || start.minutes < LOOP_FROM_MIN || start.minutes >= LOOP_UNTIL_MIN;
  const endAt = Math.min(Date.now() + SHIFT_MS, Date.now() + (LOOP_UNTIL_MIN - start.minutes) * 60_000);
  console.log(once ? `[${hm(start.minutes)}] 單輪執行` : `[${hm(start.minutes)}] 開始一班，最晚 ${hm(taipei(new Date(endAt)).minutes)} 結束`);
  for (;;) {
    maybeClosingSims();
    await runTick();
    if (once) break;
    const next = Math.ceil((Date.now() + 1000) / TICK_MS) * TICK_MS + 15_000; // 對齊整 5 分後 15 秒
    if (next >= endAt) break;
    await sleep(next - Date.now());
  }
  if (closingRunning) await closingRunning;
  console.log("這一班結束");
  process.exit(0);
}

main().catch((e) => {
  console.error(short(e));
  process.exit(1);
});
