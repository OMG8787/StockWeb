import { after } from "next/server";

/**
 * GET /api/action-brief 回應的總時限：超過就回 503＋中文原因，名單照樣在背景算完（after），下一次就讀得到。
 * 2026-12-28 Muse 回報（FBd3a9d6…）：開盤 09:21、09:23 連兩次逾時、沒有任何原因。有舊名單時
 * getActionList 最多等 ACTION_LIST_REVALIDATE_WAIT_MS 就先回舊版，這道總時限只擋「完全沒有名單、
 * 要現場從頭算」的情況（例如當天第一次、部署後快取 key 升版）。
 */
export const ACTION_BRIEF_RESPONSE_BUDGET_MS = 25_000;
export const ACTION_BRIEF_BUSY_MESSAGE = "今日建議名單正在重新計算（開盤尖峰或今天第一次產生），約 1 分鐘後再試";

/** 在時限內等 task；逾時回 "timeout"，task 交給 after() 在背景跑完（不在 Next 請求範圍內時忽略）。 */
export async function raceBudget<T>(task: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([task, new Promise<"timeout">((resolve) => (timer = setTimeout(() => resolve("timeout"), ms)))]);
  clearTimeout(timer);
  if (result === "timeout") {
    const settled = task.catch(() => undefined);
    try {
      after(settled);
    } catch {
      // outside a Next request scope — the promise still runs to completion
    }
  }
  return result;
}
