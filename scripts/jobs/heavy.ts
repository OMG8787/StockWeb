/**
 * GitHub Actions 跑的重工作（.github/workflows/heavy-jobs.yml；2026-12-29 起，為了省 Vercel Active CPU，見 src/lib/offload.ts）。
 * 直接呼叫網站同一套函式、讀寫同一個 Turso 資料庫（單一來源：歷年回測＝historyTest.runMissingHistory、雙榜＝dualBoard/job.runDualBoardDue）。
 *
 * 用法：npx tsx --conditions=react-server scripts/jobs/heavy.ts <history|dual-board|all>
 * 需要環境變數：TURSO_DATABASE_URL、TURSO_AUTH_TOKEN、AUTH_STORE=redis（帳號資料表也在 Turso）。
 * 公開 repo 的執行紀錄所有人看得到：這裡只印筆數與狀態，不印帳號、策略內容或資料。
 *
 * 本機不要拿 .env.local（正式站資料庫）跑；要試就用 TURSO_DATABASE_URL=file:<暫存檔> 指到空的本機資料庫。
 */
import { runMissingHistory } from "@/lib/strategy/historyTest";
import { listAllStrategyGroups } from "@/lib/strategy/store";
import { runDualBoardDue } from "@/lib/dualBoard/job";

/** 整個工作的時間上限（workflow timeout 30 分，留 5 分收尾） */
const JOB_BUDGET_MS = 25 * 60_000;
/** 雙榜一次 runDualBoardDue 只算一批，這裡連續呼叫直到算完或沒有進度；最多幾輪 */
const DUAL_BOARD_MAX_ROUNDS = 40;

const started = Date.now();
const timeLeft = () => JOB_BUDGET_MS - (Date.now() - started);

async function history(): Promise<void> {
  const groups = await listAllStrategyGroups();
  const total = groups.reduce((n, g) => n + g.strategies.length, 0);
  let ran = 0;
  for (const g of groups) {
    if (timeLeft() < 3 * 60_000) {
      console.log("歷年回測：時間快到，剩下的下次排程再補");
      break;
    }
    // 一個帳號一次最多補 10 個；runMissingHistory 自己會跳過已有結果、執行中、剛失敗的
    ran += await runMissingHistory(g.strategies, g.indicators, { max: 10 });
  }
  console.log(`歷年回測：${groups.length} 個帳號、${total} 個策略，這次補跑 ${ran} 個`);
}

async function dualBoard(): Promise<void> {
  let last = "";
  for (let i = 0; i < DUAL_BOARD_MAX_ROUNDS && timeLeft() > 2 * 60_000; i++) {
    const msg = await runDualBoardDue();
    console.log(`雙榜第 ${i + 1} 輪：${msg}`);
    if (msg.startsWith("略過") || msg.startsWith("失敗") || msg === last) break;
    last = msg;
  }
}

async function main() {
  const mode = process.argv[2] ?? "all";
  if (!["history", "dual-board", "all"].includes(mode)) throw new Error(`不認得的工作：${mode}（history｜dual-board｜all）`);
  if (!process.env.TURSO_DATABASE_URL) throw new Error("沒有設定 TURSO_DATABASE_URL");
  const failures: string[] = [];
  // 雙榜有時段（交易日 16:50～隔天 08:00），先跑它；歷年回測沒有時段
  if (mode !== "history") await dualBoard().catch((e) => failures.push(`雙榜：${e instanceof Error ? e.message : e}`));
  if (mode !== "dual-board") await history().catch((e) => failures.push(`歷年回測：${e instanceof Error ? e.message : e}`));
  console.log(`完成，耗時 ${Math.round((Date.now() - started) / 1000)} 秒`);
  if (failures.length) {
    for (const f of failures) console.error(f);
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
