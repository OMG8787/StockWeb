import { redis } from "./kv";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import type { FieldVerdict } from "./consensus";

/**
 * 資料差異紀錄（多方比對發現「不一致」時寫入）：Redis list `data:discrepancy:v1:<台北日期>`，
 * 每筆一個 JSON：{ at, symbol, field, values: [{ source, label, value, tradeDate, asOf }], adopted, adoptedSource, reason }。
 * agent C 的歸檔工作會把它搬進試算表。
 * - 保存 DISCREPANCY_TTL_DAYS 天（歸檔後 Redis 只是暫存）。
 * - 同一天同一檔同一欄位只記一次（`data:discrepancy:seen:v1:<日期>:<代號>:<欄位>` SET NX），避免輪詢一直重複寫。
 * - 每天最多 DISCREPANCY_DAILY_CAP 筆，超過就不再寫（防止上游大規模異常時吃爆 Redis 指令額度）。
 * fail open：寫不進去不影響任何回應。
 */

export const DISCREPANCY_KEY_PREFIX = "data:discrepancy:v1:";
export const DISCREPANCY_TTL_DAYS = 45;
export const DISCREPANCY_DAILY_CAP = 2000;

export interface DiscrepancyRecord {
  at: string;
  symbol: string;
  field: FieldVerdict["field"];
  values: FieldVerdict["values"];
  adopted: number | null;
  adoptedSource: FieldVerdict["adoptedSource"];
  reason: string;
}

export function discrepancyKey(day: string = taipeiDayKey()): string {
  return `${DISCREPANCY_KEY_PREFIX}${day}`;
}

/** 把不一致的欄位寫進當天的差異紀錄；回傳實際寫入幾筆。 */
export async function logDiscrepancies(symbol: string, verdicts: FieldVerdict[], now: Date = new Date()): Promise<number> {
  const bad = verdicts.filter((v) => v.status === "mismatch");
  if (!redis || bad.length === 0) return 0;
  const day = taipeiDayKey(now);
  const key = discrepancyKey(day);
  let written = 0;
  for (const v of bad) {
    try {
      const fresh = await redis.set(`data:discrepancy:seen:v1:${day}:${symbol}:${v.field}`, 1, { nx: true, ex: 2 * 86_400 });
      if (fresh !== "OK") continue;
      const countKey = `data:discrepancy:count:v1:${day}`;
      const n = await redis.incr(countKey);
      if (n === 1) await redis.expire(countKey, 2 * 86_400);
      if (n > DISCREPANCY_DAILY_CAP) break;
      const rec: DiscrepancyRecord = {
        at: now.toISOString(),
        symbol,
        field: v.field,
        values: v.values,
        adopted: v.adopted,
        adoptedSource: v.adoptedSource,
        reason: v.reason,
      };
      const len = await redis.rpush(key, JSON.stringify(rec));
      if (len === 1) await redis.expire(key, DISCREPANCY_TTL_DAYS * 86_400);
      written++;
    } catch {
      // fail open
    }
  }
  return written;
}

/** 讀某天的差異紀錄（API／歸檔用）。 */
export async function readDiscrepancies(day: string = taipeiDayKey(), limit = 200): Promise<DiscrepancyRecord[]> {
  if (!redis) return [];
  try {
    const raw = await redis.lrange<unknown>(discrepancyKey(day), -limit, -1);
    return raw
      .map((r) => {
        if (r && typeof r === "object") return r as DiscrepancyRecord;
        try {
          return JSON.parse(String(r)) as DiscrepancyRecord;
        } catch {
          return null;
        }
      })
      .filter((r): r is DiscrepancyRecord => r !== null);
  } catch {
    return [];
  }
}
