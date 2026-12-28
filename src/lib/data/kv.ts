import { Redis } from "@upstash/redis";
import { RuntimeKv } from "./runtimeKv";
import { DurableKv } from "./durableKv";
import { TursoKv } from "./tursoKv";
import { RoutedKv } from "./routedKv";
import { makeUpstashFallback, type RawRedis } from "./redisToTurso";

// Shared cache used so TTLs are actually shared across Vercel's serverless instances instead of
// each one keeping its own process-local copy (see cache.ts). Entirely optional: without it,
// callers fall back to the in-memory cache and the app behaves exactly as before.
//
// 來源優先順序（2026-10-08 使用者決定不用 Redis；2026-12-28 Upstash 免費額度用完、使用者同意改用 Turso）：
// 0. 有設定 Turso（TURSO_DATABASE_URL＋TURSO_AUTH_TOKEN；本機測試可只給 file: 網址）就用 Turso：
//    永久資料、鎖、計數寫 Turso，快取鍵走 Vercel Runtime Cache（分流規則唯一來源：kvRouting.ts）。
//    TURSO_UPSTASH_FALLBACK=1 時，Turso 讀不到的鍵回頭從 Upstash 複製（過渡期用，預設關）。
// 1. 有設定 Upstash Redis（KV_REST_API_URL／UPSTASH_REDIS_REST_URL）就用 Redis。
// 2. 在 Vercel 上（process.env.VERCEL）改用 Vercel Runtime Cache（免費方案也有、跨實例共用；
//    見 runtimeKv.ts——它是快取、可能被淘汰）；評等紀錄、學習紀錄、AI 模擬組合等永久紀錄
//    同時存 Google 試算表（durableKv.ts）。
// 3. 本機開發：都沒有（維持原本的純記憶體行為；要測可設 USE_RUNTIME_CACHE=1）。
const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
const tursoUrl = process.env.TURSO_DATABASE_URL;
const tursoToken = process.env.TURSO_AUTH_TOKEN;
const useTurso = Boolean(tursoUrl && (tursoToken || tursoUrl.startsWith("file:")));
const useRuntimeCache = !(url && token) && (Boolean(process.env.VERCEL) || process.env.USE_RUNTIME_CACHE === "1");

/** 本站用到的 Redis 指令子集（Upstash Redis、RuntimeKv、TursoKv 分流版都符合） */
export type KvClient = RuntimeKv;

export const kvBackend: "turso" | "redis" | "runtime-cache" | "none" = useTurso
  ? "turso"
  : url && token
    ? "redis"
    : useRuntimeCache
      ? "runtime-cache"
      : "none";
export const kvEnabled = kvBackend !== "none";

function createTursoKv(): KvClient {
  const config = { url: tursoUrl!, ...(tursoToken ? { authToken: tursoToken } : {}) };
  // 第一次用到才載入：遠端用純 HTTP 版（不需原生模組）；file: 本機測試才用含 SQLite 原生模組的完整版
  const turso = new TursoKv(async () =>
    tursoUrl!.startsWith("file:")
      ? (await import("@libsql/client")).createClient(config)
      : (await import("@libsql/client/http")).createClient(config),
  );
  const fallback =
    process.env.TURSO_UPSTASH_FALLBACK === "1" && url && token
      ? makeUpstashFallback(new Redis({ url, token, automaticDeserialization: false }) as unknown as RawRedis, turso)
      : null;
  return new RoutedKv(turso, new RuntimeKv(), fallback) as unknown as KvClient;
}

export const redis: KvClient | null =
  kvBackend === "turso"
    ? createTursoKv()
    : kvBackend === "redis"
    ? (new Redis({ url: url!, token: token! }) as unknown as KvClient)
    : kvBackend === "runtime-cache"
      ? // 有 Google 試算表時，永久紀錄類的鍵同時存試算表（durableKv.ts）；沒有就只有快取
        process.env.AUTH_GAS_URL
        ? new DurableKv()
        : new RuntimeKv()
      : null;
