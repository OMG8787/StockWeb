/**
 * 把 Upstash Redis 的全部鍵搬進 Turso（2026-12-28 Upstash 免費額度用完、使用者同意改用 Turso）。
 * 只讀 Upstash、不改 Upstash 的任何資料。細節與切換步驟見 docs/turso-setup.md。
 *
 * 用法（專案根目錄；.env.local 要有 KV_REST_API_URL／KV_REST_API_TOKEN（或 UPSTASH_REDIS_REST_*）與 TURSO_DATABASE_URL／TURSO_AUTH_TOKEN）：
 *   npx tsx --env-file=.env.local scripts/migrate-redis-to-turso.ts --dry-run   # 只 SCAN：列鍵數與型別、前綴統計（每 500 鍵約 1 個 Upstash 指令），不碰 Turso
 *   npx tsx --env-file=.env.local scripts/migrate-redis-to-turso.ts             # 搬移：Turso 已有的鍵不覆蓋（可重跑、冪等），最後逐鍵比對
 *   npx tsx --env-file=.env.local scripts/migrate-redis-to-turso.ts --force     # 已有的也覆蓋（切換前用；切換後別用，會蓋掉 Turso 的新資料）
 *   npx tsx --env-file=.env.local scripts/migrate-redis-to-turso.ts --verify    # 只比對兩邊內容，輸出差異數
 *   加 --restart 從頭掃（預設從上次中斷的 SCAN 位置續跑；進度存在 .cache/migrate-redis-to-turso.json）
 *
 * Upstash 指令用量：每個鍵＝PTTL＋讀取 2 個（比對再 2 個），SCAN 每批 1 個。
 * 遇到 Upstash 超量（ERR max requests limit exceeded）：--dry-run 立即停止；搬移時退避 30／60／120 秒各試一次，
 * 仍失敗就存好進度後結束（exit 2），等 Upstash 每月重置後再跑同一個指令接續。
 */
import fs from "node:fs";
import path from "node:path";
import { Redis } from "@upstash/redis";
import { createClient } from "@libsql/client";
import { TursoKv, type KvType } from "../src/lib/data/tursoKv";
import { readUpstashKey, sameItem, type RawItem, type RawRedis } from "../src/lib/data/redisToTurso";

const args = new Set(process.argv.slice(2));
const DRY = args.has("--dry-run");
const VERIFY_ONLY = args.has("--verify");
const FORCE = args.has("--force");
const SCAN_COUNT = 500;
const READ_BATCH = 50;
const PROGRESS = path.join(process.cwd(), ".cache", "migrate-redis-to-turso.json");
const BACKOFF_MS = [30_000, 60_000, 120_000];
const SUPPORTED = ["string", "hash", "list", "set"];

const uUrl = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const uToken = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
const tUrl = process.env.TURSO_DATABASE_URL;
const tToken = process.env.TURSO_AUTH_TOKEN;

const isQuotaError = (e: unknown) => /max requests limit exceeded|max daily request limit|rate limit/i.test(String((e as Error)?.message ?? e));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Progress {
  phase: "copy";
  cursor: string;
  scanned: number;
  copied: number;
  skipped: number;
  unsupported: number;
  startedAt: string;
}

function loadProgress(): Progress {
  if (!args.has("--restart")) {
    try {
      const p = JSON.parse(fs.readFileSync(PROGRESS, "utf8")) as Progress;
      if (p.phase === "copy" && p.cursor !== "0") return p;
    } catch {
      // 沒有進度檔就從頭
    }
  }
  return { phase: "copy", cursor: "0", scanned: 0, copied: 0, skipped: 0, unsupported: 0, startedAt: new Date().toISOString() };
}

function saveProgress(p: Progress) {
  fs.mkdirSync(path.dirname(PROGRESS), { recursive: true });
  fs.writeFileSync(PROGRESS, JSON.stringify(p, null, 2), "utf8");
}

/** Upstash 呼叫：超量時退避重試（--dry-run 不重試，直接停） */
async function withRetry<T>(what: string, fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!isQuotaError(e) || DRY || i >= BACKOFF_MS.length) throw e;
      console.error(`Upstash 超量（${what}），${BACKOFF_MS[i] / 1000} 秒後重試…`);
      await sleep(BACKOFF_MS[i]);
    }
  }
}

/** SCAN 一批（含型別）；相容 automaticDeserialization 開或關兩種回傳形狀 */
async function scanBatch(r: Redis, cursor: string): Promise<{ next: string; keys: Array<{ key: string; type: string }> }> {
  const res = (await withRetry("SCAN", () => r.scan(cursor, { count: SCAN_COUNT, withType: true }))) as unknown as [string | number, unknown[]];
  const [next, list] = res;
  const keys: Array<{ key: string; type: string }> = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item && typeof item === "object" && "key" in (item as object)) keys.push(item as { key: string; type: string });
    else if (typeof item === "string") keys.push({ key: item, type: String(list[++i]) });
  }
  return { next: String(next), keys };
}

const prefixOf = (k: string) => k.split(":").slice(0, 2).join(":");

async function dryRun(r: Redis) {
  const byType = new Map<string, number>();
  const byPrefix = new Map<string, number>();
  let cursor = "0";
  let total = 0;
  let calls = 0;
  do {
    const { next, keys } = await scanBatch(r, cursor);
    calls++;
    cursor = next;
    for (const { key, type } of keys) {
      total++;
      byType.set(type, (byType.get(type) ?? 0) + 1);
      byPrefix.set(prefixOf(key), (byPrefix.get(prefixOf(key)) ?? 0) + 1);
    }
  } while (cursor !== "0");
  console.log(`鍵總數 ${total}（SCAN ${calls} 次）`);
  console.log("依型別：", Object.fromEntries([...byType].sort((a, b) => b[1] - a[1])));
  console.log("前綴前 40 名：");
  for (const [p, n] of [...byPrefix].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`  ${String(n).padStart(6)}  ${p}`);
  const unsupported = [...byType].filter(([t]) => !SUPPORTED.includes(t));
  if (unsupported.length) console.log("不支援的型別（不會搬）：", Object.fromEntries(unsupported));
  console.log(`預估搬移要用的 Upstash 指令：約 ${total * 2 + calls} 個（比對另加約 ${total * 2 + calls} 個）`);
}

async function readMany(r: Redis, keys: Array<{ key: string; type: string }>): Promise<{ items: RawItem[]; unsupported: number }> {
  const items: RawItem[] = [];
  let unsupported = 0;
  for (let i = 0; i < keys.length; i += READ_BATCH) {
    const part = keys.slice(i, i + READ_BATCH);
    const got = await withRetry("讀取", () => Promise.all(part.map(({ key, type }) => readUpstashKey(r as unknown as RawRedis, key, type))));
    got.forEach((it, j) => {
      if (it) items.push(it);
      else if (!SUPPORTED.includes(part[j].type)) unsupported++;
    });
  }
  return { items, unsupported };
}

async function copy(r: Redis, turso: TursoKv) {
  const p = loadProgress();
  if (p.cursor !== "0") console.log(`從上次的 SCAN 位置續跑（已掃 ${p.scanned}、已搬 ${p.copied}）`);
  do {
    const { next, keys } = await scanBatch(r, p.cursor);
    const { items, unsupported } = await readMany(r, keys);
    let toWrite = items;
    if (!FORCE) {
      const have = new Map<string, unknown>();
      for (let i = 0; i < items.length; i += 200) for (const [k, v] of await turso.getRaw(items.slice(i, i + 200).map((it) => it.key))) have.set(k, v);
      toWrite = items.filter((it) => !have.has(it.key));
      p.skipped += items.length - toWrite.length;
    }
    for (let i = 0; i < toWrite.length; i += 100) await turso.putRaw(toWrite.slice(i, i + 100), !FORCE);
    p.copied += toWrite.length;
    p.unsupported += unsupported;
    p.scanned += keys.length;
    p.cursor = next;
    saveProgress(p);
    console.log(`已掃 ${p.scanned}、寫入 ${p.copied}、Turso 已有略過 ${p.skipped}、不支援 ${p.unsupported}`);
  } while (p.cursor !== "0");
  console.log("搬移完成。");
}

async function verify(r: Redis, turso: TursoKv): Promise<number> {
  let cursor = "0";
  let total = 0;
  let missing = 0;
  let differ = 0;
  const samples: string[] = [];
  do {
    const { next, keys } = await scanBatch(r, cursor);
    cursor = next;
    const { items } = await readMany(r, keys);
    const have = await turso.getRaw(items.map((it) => it.key));
    for (const it of items) {
      total++;
      const t = have.get(it.key);
      if (!t) {
        missing++;
        if (samples.length < 20) samples.push(`缺少 ${it.key}（${it.t}）`);
      } else if (!sameItem(it, t)) {
        differ++;
        if (samples.length < 20) samples.push(`不同 ${it.key}（Upstash ${it.t}／Turso ${t.t as KvType}）`);
      }
    }
  } while (cursor !== "0");
  console.log(`比對 ${total} 個鍵：Turso 缺少 ${missing}、內容不同 ${differ}（差異數 ${missing + differ}）`);
  samples.forEach((s) => console.log("  " + s));
  if (differ) console.log("（切換後 Turso 已有新寫入時內容不同屬正常；切換前出現才要處理）");
  return missing + differ;
}

async function main() {
  if (!uUrl || !uToken) throw new Error("缺 Upstash 連線設定（KV_REST_API_URL／KV_REST_API_TOKEN 或 UPSTASH_REDIS_REST_URL／UPSTASH_REDIS_REST_TOKEN）");
  const r = new Redis({ url: uUrl, token: uToken, automaticDeserialization: false });
  if (DRY) return dryRun(r);
  if (!tUrl) throw new Error("缺 TURSO_DATABASE_URL");
  const turso = new TursoKv(createClient({ url: tUrl, ...(tToken ? { authToken: tToken } : {}) }));
  if (!VERIFY_ONLY) await copy(r, turso);
  const diffs = await verify(r, turso);
  process.exitCode = diffs ? 1 : 0;
}

main().catch((e) => {
  if (isQuotaError(e)) {
    console.error("Upstash 回超量錯誤，已停止（不再重試）。搬移模式的進度已存在 .cache，Upstash 每月重置後重跑同一個指令即可接續：", (e as Error).message);
    process.exit(2);
  }
  console.error(e);
  process.exit(1);
});
