import { gzipSync } from "node:zlib";
import { redis as durableKv } from "./kv";
import { peekCached, unpackEnvelope, writeCached } from "./cache";

/**
 * Vercel 與 GitHub Actions 兩邊都要讀寫的小份資料（2026-12-29 排程搬 GitHub 後）：
 * cache.ts 的通用快取在 Vercel 上是 Runtime Cache，GitHub 的程序看不到；這裡直接寫 Turso（kv.ts 分流：非 CACHE_ONLY 前綴一律進 Turso），
 * 兩邊共用同一份。超過 16K 字元的值壓縮成 `{ z: base64(gzip) }`（跟 cache.ts 同一種格式，讀取用同一支 unpackEnvelope）。
 * 沒設資料庫時（本機）退回通用快取，行為跟以前一樣。
 */
const COMPRESS_MIN_CHARS = 16_000;

export async function readDurable<T>(key: string): Promise<T | undefined> {
  if (!durableKv) return peekCached<T>(key);
  const raw = unpackEnvelope(await durableKv.get<unknown>(key));
  return raw == null ? undefined : (raw as T);
}

export async function writeDurable<T>(key: string, value: T, ttlMs: number): Promise<void> {
  if (!durableKv) return writeCached<T>(key, value, ttlMs);
  const json = JSON.stringify(value);
  const stored = json.length < COMPRESS_MIN_CHARS ? value : { z: gzipSync(json).toString("base64") };
  await durableKv.set(key, stored, { ex: Math.max(1, Math.round(ttlMs / 1000)) });
}
