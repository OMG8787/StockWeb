import { runSmartListsDue } from "@/lib/strategy/smartList";
import { runServerAlertsDue } from "@/lib/strategy/serverAlerts";
import { runRecLedgerDaily } from "@/lib/ai/recLedger";
import { runDualBoardDue } from "@/lib/dualBoard/job";
import { runIntradaySimChecks } from "@/lib/strategy/simIntraday";
import { runLearningUpdate } from "@/lib/ai/learning/learningStore";
import { runSimPortfolio } from "@/lib/simPortfolio/run";
import { runConservativePortfolio } from "@/lib/simPortfolio/runConservative";
import { runLinkageForecastDaily } from "@/lib/global/linkageForecastJob";
import { takeActionSnapshotDue } from "@/lib/ai/actionSnapshot";
import { runRecPortfolioDue } from "@/lib/recPortfolio/job";

/**
 * 排程工作清單（唯一來源，2026-12-29 從 api/cron/warm-cache 搬出來）。每一項都自己判斷時點、冪等＋鎖，
 * 沒到時間立刻略過，所以每 5 分鐘呼叫一次全部就對了。
 * 平常由 GitHub Actions 跑（.github/workflows/market-jobs.yml → scripts/jobs/market-loop.ts，省 Vercel Active CPU）；
 * HEAVY_JOBS_ON_VERCEL=1 時 warm-cache 才在 Vercel 上一起跑（lib/offload.ts）。
 */
export interface ScheduledJob {
  label: string;
  run: () => Promise<unknown>;
}

const statusText = (r: { status: string; reason?: string }) => `${r.status}${r.reason ? `：${r.reason}` : ""}`;

export const SCHEDULED_JOBS: readonly ScheduledJob[] = [
  // AI 學習循環的每日工作（評等紀錄算獎勵、更新權重／相似案例／成績看板）：盤中與當天已做完時立刻略過，收盤後第一次才跑（learningStore.ts）
  { label: "learning (daily)", run: () => runLearningUpdate().then(statusText) },
  // 推薦紀錄（歷史回顧）：交易日 14:40 後一天一次——記 0050 收盤、技術訊號共振股進出、補收盤價（recLedger.ts）
  { label: "rec ledger daily", run: () => runRecLedgerDaily() },
  // AI模擬優化倉：新買賣貼到總布告欄、交易日收盤更新後一次收盤自我檢查（排在推薦紀錄之後，才看得到當天補好的收盤價；recPortfolio/job.ts）
  { label: "rec portfolio", run: () => runRecPortfolioDue() },
  // 小奧加權評分 × 本站評等雙榜：交易日 16:50 建股票池、之後每次算一批，沒算完延續到隔天 08:00；其餘時間立刻略過（dualBoard/job.ts）
  { label: "dual board", run: () => runDualBoardDue() },
  // 我的智能清單：每個帳號自己設定的兩個時間到了就依策略掃描全市場（smartList.ts）
  { label: "smart lists", run: () => runSmartListsDue() },
  // 伺服器警示：盤中每 5 分鐘、法人（16:00～18:30）與融資（21:30～23:30）公布後各一次（serverAlerts.ts）
  { label: "server alerts", run: () => runServerAlertsDue() },
  // 策略庫「盤中型」模擬倉：08:30 盤前觀察、09:00～13:25 每 30 分鐘連續檢查、10:00／11:30／13:00 重點時點（simIntraday.ts、simSlots.ts）
  { label: "strategy sims intraday", run: () => runIntradaySimChecks() },
  // 今日建議逐日存檔：交易日 09:05～13:30 第一次存一份、之後不改寫（actionSnapshot.ts，FBcb7e68）
  { label: "action snapshot", run: () => takeActionSnapshotDue() },
  // 跨指數連動預測帳本：台北 08:00～08:25 一天一次（linkageForecastJob.ts）
  { label: "linkage forecast daily", run: () => runLinkageForecastDaily() },
  // AI 模擬組合三派：08:30 盤前名單、09:00～13:25 每 30 分鐘連續檢查、重點時點 09:30／11:00／12:30、14:35 結算（rules.ts）
  { label: "sim portfolio", run: () => runSimPortfolio().then(statusText) },
  { label: "sim portfolio conservative", run: () => runConservativePortfolio().then(statusText) },
  { label: "sim portfolio muse", run: () => runConservativePortfolio({ profile: "muse" }).then(statusText) },
];
