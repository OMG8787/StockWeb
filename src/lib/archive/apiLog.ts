import { redis } from "@/lib/data/kv";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { APILOG_KEEP_DAYS, APILOG_PREFIX } from "./keys";

/**
 * API 金鑰呼叫紀錄（2026-12-22 使用者：「API 使用等紀錄也需要…不能刪除紀錄」）。
 * proxy 放行時用 event.waitUntil 寫進 Redis（不能讓請求等試算表）；每日歸檔工作再整批寫進紀錄庫。
 * 沒有任何刪除函式——Redis 的 14 天只是暫存，到期前一定已歸檔進試算表。
 */
export interface ApiLogEntry {
  /** 台北日期 */
  day: string;
  /** UTC ISO 時間 */
  at: string;
  keyLast4: string;
  account: string;
  userId: string;
  method: string;
  path: string;
  /** 查詢字串摘要（去掉可能含祕密的參數，最多 200 字） */
  query: string;
  ip: string;
  ua: string;
}

const SECRET_PARAM = /^(key|token|secret|password|pass|apikey|api_key|authorization)$/i;

export function summarizeQuery(search: string): string {
  const sp = new URLSearchParams(search);
  const parts: string[] = [];
  sp.forEach((v, k) => parts.push(`${k}=${SECRET_PARAM.test(k) ? "••••" : v}`));
  return parts.join("&").slice(0, 200);
}

export function buildApiLogEntry(input: {
  keyLast4: string;
  account: string;
  userId: string;
  method: string;
  path: string;
  search: string;
  ip: string;
  ua: string;
  now?: Date;
}): ApiLogEntry {
  const now = input.now ?? new Date();
  return {
    day: taipeiDayKey(now),
    at: now.toISOString(),
    keyLast4: input.keyLast4,
    account: input.account,
    userId: input.userId,
    method: input.method,
    path: input.path.slice(0, 200),
    query: summarizeQuery(input.search),
    ip: input.ip.slice(0, 64),
    ua: input.ua.slice(0, 160),
  };
}

/** 寫一筆（一個 pipeline：rpush＋expire，Redis 失敗只吞掉、不影響呼叫）。 */
export async function recordApiCall(entry: ApiLogEntry): Promise<void> {
  if (!redis) return;
  const key = `${APILOG_PREFIX}${entry.day}`;
  try {
    await redis.pipeline().rpush(key, JSON.stringify(entry)).expire(key, APILOG_KEEP_DAYS * 86_400).exec();
  } catch (err) {
    console.warn("[apilog] 寫入失敗", (err as Error).message);
  }
}

export async function readApiLogDay(day: string): Promise<ApiLogEntry[]> {
  if (!redis) return [];
  const raw = await redis.lrange<ApiLogEntry | string>(`${APILOG_PREFIX}${day}`, 0, -1).catch(() => []);
  return raw
    .map((x) => {
      if (typeof x !== "string") return x;
      try {
        return JSON.parse(x) as ApiLogEntry;
      } catch {
        return null;
      }
    })
    .filter((x): x is ApiLogEntry => !!x && typeof x === "object");
}
