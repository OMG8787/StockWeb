/**
 * 哪些鍵「不寫 Turso、只放快取」的唯一來源（2026-12-28 改用 Turso 時訂定）。
 *
 * 為什麼要分：Turso 免費方案以「每月讀／寫幾列」計（讀 5 億列、寫 1,000 萬列，https://turso.tech/pricing ），
 * 報價、名單、圖表這類有 TTL、被淘汰也能重算的快取寫入量最大，放進 Turso 只是消耗額度；
 * 永久紀錄（評等、預測帳本、模擬組合、帳號資料表、布告欄、回饋…）、鎖與計數（要跨實例原子）才放 Turso。
 *
 * 規則：
 * 1. lib/data/cache.ts 的通用快取（cached()／readThroughSwr()／peekCached()／writeCached() 與它的 SWR 鎖）
 *    整層走快取：cache.ts 用 cacheTierOf(redis) 取得快取層，所以它的鍵不用在這裡逐一列出。
 * 2. 其他模組直接用 redis 時，鍵開頭符合 CACHE_ONLY_PREFIXES 的也走快取。
 * 3. 其餘一律寫 Turso（寧可多耗一點額度，也不要把永久資料放進會被淘汰的快取）。
 *
 * 快取層＝Vercel Runtime Cache（runtimeKv.ts；所有實例共用、免費方案也有、可能被淘汰）。
 * 沒設 Turso 時完全不經過這裡的分流（kv.ts 照舊用 Upstash／Runtime Cache），行為不變。
 */

export const CACHE_ONLY_PREFIXES: readonly string[] = [
  // 試算表帳號資料庫的共用讀取暫存（只有 GasStore 用，2 秒）
  "gas-table:v1:",
  // Adanos 情緒快照（有 TTL，被淘汰就重抓；配額另有 adanos:quota 計數，留在 Turso）
  "adanos:snap:",
  // 投信月前十大「抓失敗」的短期標記
  "trust-holdings:fail:",
  // warm-cache 呼叫紀錄（只保留最近 20 筆給管理頁看）
  "warm-cache:log:",
];

export function isCacheOnlyKey(key: string): boolean {
  return CACHE_ONLY_PREFIXES.some((p) => key.startsWith(p));
}

/** 分流後的 kv 物件上，掛著「快取層」的位置（cache.ts 用） */
export const CACHE_TIER = Symbol.for("stockweb.kv.cacheTier");

/** 取得某個 kv 的快取層：有 Turso 分流時回快取層，否則回原物件（沒設 Turso 時就是原本的 redis，行為不變） */
export function cacheTierOf<T>(kv: T): T {
  if (kv && typeof kv === "object" && CACHE_TIER in kv) return (kv as Record<symbol, unknown>)[CACHE_TIER] as T;
  return kv;
}
