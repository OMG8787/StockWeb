import { kvBackend, redis } from "@/lib/data/kv";
import { archiveStatus, type ArchiveStatus } from "./gasClient";

/**
 * 資料庫用量（2026-12-22 使用者：資料庫要「有紀錄資料庫用量、備份等能力」，參考 FonegleWeb 的 dbStatus）。
 * 上限依 Upstash 官方定價頁（https://upstash.com/pricing/redis）：Free 方案 250 MB 資料、每月 500K 指令、頻寬 10 GB。
 */
export const UPSTASH_FREE_LIMITS = { maxDataBytes: 250 * 1024 * 1024, commandsPerMonth: 500_000 } as const;

export interface RedisUsage {
  /** 主資料庫是哪一個（2026-12-28 起是 turso） */
  backend?: "turso" | "redis";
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

/**
 * Turso 免費方案上限（官方定價頁 https://turso.tech/pricing ，2026-12-29 查證）：儲存 5 GB、每月讀 5 億列、寫 1,000 萬列。
 * 2026-12-28 起主資料庫是 Turso（kv.ts kvBackend＝turso）；每月讀寫列數只有 Turso 後台看得到。
 */
export const TURSO_FREE_LIMITS = { maxDataBytes: 5 * 1024 ** 3, rowsReadPerMonth: 500_000_000, rowsWrittenPerMonth: 10_000_000 } as const;

async function readTursoUsage(): Promise<RedisUsage> {
  const base = { limitBytes: TURSO_FREE_LIMITS.maxDataBytes, commandsPerMonthLimit: TURSO_FREE_LIMITS.rowsWrittenPerMonth };
  const url = process.env.TURSO_DATABASE_URL!;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  try {
    const mod = url.startsWith("file:") ? await import("@libsql/client") : await import("@libsql/client/http");
    const c = mod.createClient({ url, ...(authToken ? { authToken } : {}) });
    const [kv, pages] = await c.batch(["SELECT count(*) AS n FROM kv", "SELECT page_count * page_size AS b FROM pragma_page_count(), pragma_page_size()"], "read");
    const keys = Number(kv.rows[0]?.n ?? NaN);
    const usedBytes = Number(pages.rows[0]?.b ?? NaN);
    const ok = Number.isFinite(usedBytes);
    return {
      backend: "turso",
      enabled: true,
      keys: Number.isFinite(keys) ? keys : null,
      usedBytes: ok ? usedBytes : null,
      percent: ok ? Math.round((usedBytes / base.limitBytes) * 10000) / 100 : null,
      ...base,
    };
  } catch (err) {
    return { backend: "turso", enabled: true, keys: null, usedBytes: null, percent: null, ...base, note: `讀不到 Turso 用量：${(err as Error).message}` };
  }
}

export async function readRedisUsage(): Promise<RedisUsage> {
  if (kvBackend === "turso") return readTursoUsage();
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
    backend: "redis",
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
