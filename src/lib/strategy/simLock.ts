import { randomUUID } from "node:crypto";
import { redis } from "@/lib/data/kv";

/**
 * 模擬倉（使用者自建策略的模擬帳戶）每倉一把互斥鎖（FBceffd94，2026-12-29）：
 * 手動 run、盤中自動檢查、收盤結算、手動下單都會「讀模擬倉 → 算 → 整列寫回＋新增交易紀錄」，
 * 兩個同時跑會各算一次、各記一組交易、後寫的蓋掉先寫的（12/29 13:00 價值倉／評分倉同一組買進記兩次、手動檢查紀錄被蓋掉）。
 *
 * 做法跟 AI 模擬組合的 withSimLock（simPortfolio/store.ts）一樣：kv SET NX＋TTL（有 Turso 時鎖鍵寫 Turso，跨實例原子），
 * 拿到鎖後呼叫端要「重新讀一次模擬倉」再算。沒有 kv（本機、測試）時用同一個程序內的鎖，行為一致。
 * 鎖的值是這次的隨機憑證，釋放時只刪自己的（逾時被別人接手後不會誤刪別人的鎖）。
 */
const LOCK_TTL_SECONDS = 300; // 一次執行最久約 300 秒（Vercel 上限），逾時自動釋放
const lockKey = (simId: string) => `strategy-sim:lock:${simId}`;
const local = new Map<string, { token: string; at: number; holder: string }>();

/** 拿不到鎖：API 回 409（lib/strategy/http.ts 的 handle() 轉換）。不繼承 StrategyError，避免鎖模組依賴 store。 */
export class SimBusyError extends Error {
  readonly status = 409;
  constructor(readonly holder: string, readonly since: string) {
    super(`這個模擬倉正在執行中（${holder}，${since} 開始），請等它做完再試；同一個模擬倉同一時間只會有一個執行，不會重複交易`);
  }
}

interface LockValue {
  token: string;
  holder: string;
  at: string;
}

const taipeiHms = (d = new Date()) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(11, 19);

async function tryAcquire(simId: string, holder: string): Promise<{ token: string } | { busy: LockValue | null }> {
  const token = randomUUID();
  const value: LockValue = { token, holder, at: taipeiHms() };
  if (!redis) {
    const cur = local.get(simId);
    if (cur && Date.now() - cur.at < LOCK_TTL_SECONDS * 1000) return { busy: { token: cur.token, holder: cur.holder, at: taipeiHms(new Date(cur.at)) } };
    local.set(simId, { token, at: Date.now(), holder });
    return { token };
  }
  const ok = await redis.set(lockKey(simId), JSON.stringify(value), { nx: true, ex: LOCK_TTL_SECONDS });
  if (ok === "OK") return { token };
  const raw = await redis.get<string | LockValue>(lockKey(simId)).catch(() => null);
  const busy = typeof raw === "string" ? (JSON.parse(raw) as LockValue) : raw;
  return { busy: busy ?? null };
}

async function release(simId: string, token: string): Promise<void> {
  if (!redis) {
    if (local.get(simId)?.token === token) local.delete(simId);
    return;
  }
  try {
    const raw = await redis.get<string | LockValue>(lockKey(simId));
    const cur = typeof raw === "string" ? (JSON.parse(raw) as LockValue) : raw;
    if (!cur || cur.token === token) await redis.del(lockKey(simId));
  } catch {
    // 釋放失敗：TTL 到期會自動解開
  }
}

/**
 * 拿到這個模擬倉的鎖才執行 fn；拿不到就每 pollMs 再試，最多等 waitMs，仍拿不到丟 SimBusyError
 * （手動 run 轉成 409、自動檢查略過留給下一輪）。holder 是給後到者看的說明，例如「13:00 自動檢查」「手動執行」。
 */
export async function withStrategySimLock<T>(
  simId: string,
  holder: string,
  fn: () => Promise<T>,
  opts: { waitMs?: number; pollMs?: number } = {},
): Promise<T> {
  const waitMs = opts.waitMs ?? 0;
  const pollMs = opts.pollMs ?? 1000;
  const until = Date.now() + waitMs;
  for (;;) {
    const r = await tryAcquire(simId, holder);
    if ("token" in r) {
      try {
        return await fn();
      } finally {
        await release(simId, r.token);
      }
    }
    if (Date.now() + pollMs > until) throw new SimBusyError(r.busy?.holder ?? "另一個執行", r.busy?.at ?? "稍早");
    await new Promise((res) => setTimeout(res, pollMs));
  }
}

/** 測試用：清掉程序內的鎖 */
export function resetSimLocksForTests(): void {
  local.clear();
}
