import { after, type NextRequest } from "next/server";
import { handle } from "@/lib/strategy/http";
import { newRunId, runSimManual } from "@/lib/strategy/runner";
import { getSim, StrategyError } from "@/lib/strategy/store";

// 全市場模式要抓上百檔日K，給足時間（Vercel Hobby 上限內）
export const maxDuration = 300;
/** 等前一個執行（例如自動檢查）做完最多 60 秒；抓資料期限從請求開始算 230 秒，留時間寫回 */
const LOCK_WAIT_MS = 60_000;
const FETCH_DEADLINE_MS = 230_000;
/**
 * 回應等待上限（FB8ae9fd 需求 3、FB18150143 退回：手動 run 多次 client read timeout，不知道有沒有成交）：
 * 超過就先回 { pending: true, runId }，執行在背景跑完（after），之後用 GET ?runId= 查結果。
 */
const RUN_RESPONSE_WAIT_MS = 9_000;

/** 同一個伺服器實例上剛跑完的結果（GET ?runId= 先查這裡，查不到再看 checkLog），保留 30 分鐘 */
const recent = new Map<string, { at: number; userId: string; result?: unknown; error?: string }>();
const RECENT_KEEP_MS = 30 * 60_000;

/**
 * 立即依策略執行一次（收盤型以最新有收盤資料的交易日為準、同一交易日只執行一次；盤中型盤中用即時價、盤前 08:30～08:59 只列觀察名單）。
 * 同一個模擬倉同一時間只會有一個執行（鎖，FBceffd94）：前一個還沒做完就等它，等超過 60 秒回 409。
 * 9 秒內沒做完回 { pending: true, runId, statusUrl }，背景繼續執行。
 */
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  handle(req, async (o) => {
    const { id } = await params;
    const runId = newRunId();
    const now = Date.now();
    for (const [k, v] of recent) if (now - v.at > RECENT_KEEP_MS) recent.delete(k);
    const slot: { at: number; userId: string; result?: unknown; error?: string } = { at: now, userId: o.userId };
    recent.set(runId, slot);
    const p = runSimManual(o.userId, id, { waitMs: LOCK_WAIT_MS, deadline: now + FETCH_DEADLINE_MS, runId }).then(
      (r) => (slot.result = r),
      (e: unknown) => {
        slot.error = e instanceof Error ? e.message : String(e);
        throw e;
      },
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = await Promise.race([p.then(() => true), new Promise<false>((r) => (timer = setTimeout(() => r(false), RUN_RESPONSE_WAIT_MS)))]).finally(() => clearTimeout(timer));
    if (done) return slot.result;
    after(() => p.catch(() => {}));
    return {
      simId: id,
      pending: true,
      runId,
      statusUrl: `/api/strategy/sims/${id}/run?runId=${runId}`,
      note: `執行超過 ${RUN_RESPONSE_WAIT_MS / 1000} 秒，仍在背景執行；請用 GET ${`/api/strategy/sims/${id}/run?runId=${runId}`} 查結果（做完後 checkLog 也會有同一個 runId）`,
    };
  });

/** 查手動執行結果：done＝true 附 result（同一實例剛跑完的完整回應）或 checkLog 那一筆；還在跑或查不到回 done＝false。 */
export const GET = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  handle(req, async (o) => {
    const { id } = await params;
    const runId = req.nextUrl.searchParams.get("runId") ?? "";
    if (!/^RUN[0-9a-f]{12}$/.test(runId)) throw new StrategyError("請帶 runId（POST 回應裡的 runId）");
    const mem = recent.get(runId);
    if (mem && mem.userId === o.userId) {
      if (mem.error) return { simId: id, runId, done: true, error: mem.error };
      if (mem.result) return { simId: id, runId, done: true, result: mem.result };
    }
    const sim = await getSim(o.userId, id);
    const entry = sim.checkLog.filter((c) => c.runId === runId).at(-1);
    if (entry) return { simId: id, runId, done: true, checkLog: entry };
    return { simId: id, runId, done: false, note: "還在執行，或這次執行沒有寫檢查紀錄（收盤型看 lastRunNote）；稍後再查", lastRunNote: sim.lastRunNote };
  });
