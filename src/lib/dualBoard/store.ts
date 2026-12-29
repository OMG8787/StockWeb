import { randomUUID } from "node:crypto";
import { redis } from "@/lib/data/kv";
import type { DualBoardDay, DualBoardSummary } from "./core";

/**
 * 雙榜的資料庫讀寫（Turso；鍵不在 kvRouting 的 CACHE_ONLY_PREFIXES 裡＝永久資料）。
 *  - dualboard:day:v1:<日期>：當天完整紀錄（股票池、逐檔兩邊分數與逐項命中），一天一筆、分批計算時覆寫同一筆，保留 180 天。
 *  - dualboard:sums:v1（hash，field＝日期）：計分用的精簡摘要（雙榜前 30＋收盤價），永久保留、只增不改舊日。
 *  - dualboard:latest:v1：最近一個建立的紀錄日。
 *  - dualboard:lock:v1：一次只有一個排程在算（180 秒自動解鎖）。
 */
const K = {
  day: (d: string) => `dualboard:day:v1:${d}`,
  sums: "dualboard:sums:v1",
  latest: "dualboard:latest:v1",
  lock: "dualboard:lock:v1",
};
const DAY_TTL_SECONDS = 180 * 86_400;
const LOCK_TTL_SECONDS = 180;

const parse = <T,>(raw: unknown): T | null => {
  if (raw == null) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  return raw as T;
};

export async function readLatestDate(): Promise<string | null> {
  if (!redis) return null;
  const raw = await redis.get<unknown>(K.latest);
  return typeof raw === "string" ? raw : raw == null ? null : String(raw);
}

export async function readDay(date: string): Promise<DualBoardDay | null> {
  if (!redis) return null;
  return parse<DualBoardDay>(await redis.get<unknown>(K.day(date)));
}

export async function writeDay(day: DualBoardDay, opts: { setLatest?: boolean } = {}): Promise<void> {
  if (!redis) return;
  const p = redis.pipeline();
  p.set(K.day(day.date), JSON.stringify(day), { ex: DAY_TTL_SECONDS });
  if (opts.setLatest) p.set(K.latest, day.date);
  await p.exec();
}

export async function writeSummary(s: DualBoardSummary): Promise<void> {
  if (!redis) return;
  await redis.hset(K.sums, { [s.date]: JSON.stringify(s) });
}

/** 全部每日摘要（舊到新） */
export async function readSummaries(): Promise<DualBoardSummary[]> {
  if (!redis) return [];
  const all = (await redis.hgetall<Record<string, unknown>>(K.sums)) ?? {};
  return Object.values(all)
    .map((v) => parse<DualBoardSummary>(v))
    .filter((x): x is DualBoardSummary => !!x && typeof x.date === "string")
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** 拿鎖：成功回 token，有人在算回 null */
export async function acquireLock(): Promise<string | null> {
  if (!redis) return null;
  const token = randomUUID();
  const ok = await redis.set(K.lock, token, { nx: true, ex: LOCK_TTL_SECONDS });
  return ok === "OK" ? token : null;
}

export async function releaseLock(token: string): Promise<void> {
  if (!redis) return;
  try {
    const cur = await redis.get<unknown>(K.lock);
    if (cur == null || String(cur) === token) await redis.del(K.lock);
  } catch {
    // 釋放失敗：TTL 到期自動解開
  }
}
