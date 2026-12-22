import { redis } from "@/lib/data/kv";
import { archiveStatus, type ArchiveStatus } from "./gasClient";

/**
 * 資料庫用量（2026-12-22 使用者：資料庫要「有紀錄資料庫用量、備份等能力」，參考 FonegleWeb 的 dbStatus）。
 * 上限依 Upstash 官方定價頁（https://upstash.com/pricing/redis）：Free 方案 250 MB 資料、每月 500K 指令、頻寬 10 GB。
 */
export const UPSTASH_FREE_LIMITS = { maxDataBytes: 250 * 1024 * 1024, commandsPerMonth: 500_000 } as const;

export interface RedisUsage {
  enabled: boolean;
  keys: number | null;
  usedBytes: number | null;
  limitBytes: number;
  percent: number | null;
  commandsPerMonthLimit: number;
  note?: string;
}

/** 從 INFO 回應取 used_memory（位元組）；格式不對回 null */
export function parseUsedMemory(info: unknown): number | null {
  if (typeof info !== "string") return null;
  const m = /used_memory:(\d+)/.exec(info);
  return m ? Number(m[1]) : null;
}

async function restInfo(): Promise<string | null> {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(["INFO"]), cache: "no-store", signal: AbortSignal.timeout(8000) });
    const j = (await res.json()) as { result?: unknown };
    return typeof j.result === "string" ? j.result : null;
  } catch {
    return null;
  }
}

export async function readRedisUsage(): Promise<RedisUsage> {
  const base = { limitBytes: UPSTASH_FREE_LIMITS.maxDataBytes, commandsPerMonthLimit: UPSTASH_FREE_LIMITS.commandsPerMonth };
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  if (!redis || !url) return { enabled: false, keys: null, usedBytes: null, percent: null, ...base, note: "沒有連接 Upstash Redis（本機開發或使用 Vercel Runtime Cache）" };
  let keys: number | null = null;
  try {
    keys = await (redis as unknown as { dbsize: () => Promise<number> }).dbsize();
  } catch {
    keys = null;
  }
  const usedBytes = parseUsedMemory(await restInfo());
  return {
    enabled: true,
    keys,
    usedBytes,
    percent: usedBytes == null ? null : Math.round((usedBytes / base.limitBytes) * 10000) / 100,
    ...base,
    ...(usedBytes == null ? { note: "取不到記憶體用量（INFO 指令不可用），只顯示鍵數" } : {}),
  };
}

export interface DbStatus {
  redis: RedisUsage;
  archive: { configured: boolean; status: ArchiveStatus | null; error?: string };
}

export async function readDbStatus(): Promise<DbStatus> {
  const rdb = await readRedisUsage();
  let status: ArchiveStatus | null = null;
  let error: string | undefined;
  const configured = Boolean(process.env.ARCHIVE_GAS_URL && process.env.ARCHIVE_GAS_SECRET);
  if (configured) {
    try {
      status = await archiveStatus();
    } catch (err) {
      error = (err as Error).message;
    }
  }
  return { redis: rdb, archive: { configured, status, ...(error ? { error } : {}) } };
}
