import { getMarketStatus, twClosedReason } from "@/lib/marketStatus";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { listAllAutoSims, saveSimCheckLog, type SimView } from "./store";
import { runSim, sharedIntradayCache, withFreshSim, type RunResult } from "./runner";
import { SimBusyError } from "./simLock";
import { currentSimPhase, planSimCheck, type SimCheck } from "./simSlots";
import { taipeiNow } from "@/lib/auth/accounts";

/**
 * 盤中型模擬倉的自動檢查（由 /api/cron/warm-cache 順帶呼叫，每 5 分鐘一次；時程規則見 simSlots.ts）：
 * 08:30～08:59 盤前觀察（不成交）、09:00～13:25 每 30 分鐘連續檢查（可成交）、10:00／11:30／13:00 重點時點一定完整掃描並記錄。
 * 每個模擬倉在鎖內重讀最新狀態後才決定要不要做、做哪種（手動 run 剛做過就不重複決策）；同一輪所有模擬倉共用同一份報價快照。
 * 不在窗口或休市就立刻略過、不碰資料庫。
 */
const BUDGET_MS = 100_000;
/** 自動檢查拿不到鎖（例如手動 run 正在跑）只等這麼久，之後略過留給下一輪 */
const AUTO_LOCK_WAIT_MS = 3_000;

export async function runIntradaySimChecks(now: Date = new Date()): Promise<string> {
  const closed = twClosedReason(now);
  if (closed) return `略過：${closed}`;
  const phase = currentSimPhase(now);
  if (!phase) return "略過：不在盤前或盤中檢查時段";
  if (phase === "continuous" && getMarketStatus("TW", now) !== "open") return "略過：台股未開盤";
  const day = taipeiDayKey(now);
  const sims = (await listAllAutoSims()).filter((s) => s.schedule === "intraday");
  // 先用剛讀到的列表粗篩（省得每個都拿鎖）；真正要做什麼在鎖內用最新資料再判斷一次
  const todo = sims.filter((s) => planSimCheck(s.checkLog, day, now));
  if (todo.length === 0) return `略過：${sims.length} 個盤中型模擬倉都不需要檢查（距上次檢查未滿間隔）`;
  const started = Date.now();
  const cache = sharedIntradayCache(); // 所有模擬倉共用：同一檔股票同一輪只抓一次、看到同一份報價
  let ok = 0;
  const errors: string[] = [];
  const notes: string[] = [];
  for (const sim of todo) {
    if (Date.now() - started > BUDGET_MS) {
      errors.push(`${sim.name}：時間不夠，留給下一次`);
      continue;
    }
    try {
      const res = await checkOne(sim, day, now, cache, started + BUDGET_MS);
      if (res?.ran) ok++;
      if (res) notes.push(`${sim.name}：${res.note}`);
    } catch (err) {
      if (err instanceof SimBusyError) notes.push(`${sim.name}：${err.holder}進行中，這次略過、下一輪再試`);
      else errors.push(`${sim.name}：${(err as Error).message}`);
    }
  }
  return `${phase === "preopen" ? "盤前" : "盤中"}檢查 ${ok}/${todo.length} 個模擬倉${errors.length ? `；${errors.join("；")}` : ""}｜${notes.slice(0, 3).join("｜")}`;
}

async function checkOne(simHint: SimView, day: string, now: Date, cache: ReturnType<typeof sharedIntradayCache>, deadline: number): Promise<RunResult | null> {
  return withFreshSim(simHint.id, null, "自動檢查", AUTO_LOCK_WAIT_MS, async (sim) => {
    const plan = planSimCheck(sim.checkLog, day, now);
    if (!plan) return null; // 鎖內重讀後發現剛有別的執行做過
    if (plan.kind === "preopen") return runSim(sim, { mode: "preopen", slot: "0830", deadline });
    if (plan.kind === "key" && plan.reuseFrom) {
      // 重點時點：前 2 分鐘內剛檢查過（例如操作員手動 run），記一筆沿用、不重複決策
      const prev = sim.checkLog.filter((c) => c.day === day && c.at === plan.reuseFrom).at(-1);
      const note = `${day} 盤中檢查 ${plan.slot.label}：${plan.reuseFrom} 剛做過檢查（不到 2 分鐘），沿用那次結果、不重複決策`;
      const entry: SimCheck = { day, slot: plan.slot.id, at: taipeiNow().slice(11, 16), scanned: prev?.scanned ?? 0, buys: 0, sells: 0, trades: [], note };
      await saveSimCheckLog(sim, [...sim.checkLog, entry], note);
      return { simId: sim.id, ran: true, note, trades: 0, slot: plan.slot.id };
    }
    return runSim(sim, { cache, deadline, mode: "intraday", slot: plan.kind === "key" ? plan.slot.id : "cont" });
  });
}
