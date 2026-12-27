import { kvEnabled, redis } from "@/lib/data/kv";
import type { SimProfileId } from "./profiles";
import type { SimState } from "./types";

/**
 * AI 模擬投資組合的 Redis 存取（每個組合一個 JSON key，執行一次＝讀 1～2 次、寫 1 次；Upstash 免費每月 50 萬指令，
 * 一天 3 個時點只用到幾十個指令）。沒有 Redis 時整個功能停用（不能用記憶體假裝，換執行個體就不見）。
 *
 * 2026-12-28 加保守派（profiles.ts）：積極派沿用原本的 key（歷史不動），保守派另一組 key 與鎖。
 */
export const SIM_STATE_KEY = "sim-portfolio:v1:state";
/** 執行中鎖（同一時點只跑一次；跑完由 state.doneSlots 擋，鎖只防同時兩個請求）。 */
const SIM_LOCK_KEY = "sim-portfolio:v1:lock";
const SIM_LOCK_SECONDS = 240;

const STATE_KEY: Record<SimProfileId, string> = {
  aggressive: SIM_STATE_KEY,
  conservative: "sim-portfolio:conservative:v1:state",
};
const LOCK_KEY: Record<SimProfileId, string> = {
  aggressive: SIM_LOCK_KEY,
  conservative: "sim-portfolio:conservative:v1:lock",
};

export const simStoreEnabled = kvEnabled;

export async function readSimState(profile: SimProfileId = "aggressive"): Promise<SimState | null> {
  if (!redis) return null;
  const v = await redis.get<SimState | string>(STATE_KEY[profile]);
  if (v == null) return null;
  return typeof v === "string" ? (JSON.parse(v) as SimState) : v;
}

export async function writeSimState(state: SimState, profile: SimProfileId = "aggressive"): Promise<void> {
  if (!redis) throw new Error("沒有 Redis");
  await redis.set(STATE_KEY[profile], JSON.stringify(state));
  memo.set(profile, { at: Date.now(), state });
}

export async function acquireSimLock(profile: SimProfileId = "aggressive"): Promise<boolean> {
  if (!redis) return false;
  return (await redis.set(LOCK_KEY[profile], new Date().toISOString(), { nx: true, ex: SIM_LOCK_SECONDS })) === "OK";
}

export async function releaseSimLock(profile: SimProfileId = "aggressive"): Promise<void> {
  if (!redis) return;
  await redis.del(LOCK_KEY[profile]).catch(() => undefined);
}

/** 頁面讀取用的記憶體快取（每個執行個體、每個組合 60 秒，避免每次輪詢都打 Redis）。 */
const SIM_READ_MEMO_MS = 60_000;
const memo = new Map<SimProfileId, { at: number; state: SimState | null }>();

export async function readSimStateCached(profile: SimProfileId = "aggressive"): Promise<SimState | null> {
  const m = memo.get(profile);
  if (m && Date.now() - m.at < SIM_READ_MEMO_MS) return m.state;
  const state = await readSimState(profile);
  memo.set(profile, { at: Date.now(), state });
  return state;
}
