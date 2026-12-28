import type { KvType, TursoKv } from "./tursoKv";

/**
 * Upstash → Turso 搬一個鍵的唯一做法（搬移工具 scripts/migrate-redis-to-turso.ts 與過渡期回讀共用）。
 * Upstash 用 automaticDeserialization:false 讀出「Redis 裡的原始字串」，原樣寫進 Turso 的 kv 表，
 * 之後 TursoKv 讀出時套 upstashCodec.ts 的規則，各模組拿到的值跟以前從 Upstash 讀到的逐值相同。
 */

/** 需要的 Upstash 指令（@upstash/redis 以 automaticDeserialization:false 建立） */
export interface RawRedis {
  type(key: string): Promise<string>;
  pttl(key: string): Promise<number>;
  get(key: string): Promise<unknown>;
  hgetall(key: string): Promise<unknown>;
  lrange(key: string, start: number, stop: number): Promise<unknown>;
  smembers(key: string): Promise<unknown>;
}

export interface RawItem {
  key: string;
  t: KvType;
  /** 寫進 Turso kv.v 的文字：string＝原始字串；hash＝JSON 物件；list／set＝JSON 陣列 */
  v: string;
  /** 到期時間（毫秒）；null＝不過期 */
  expiresAt: number | null;
}

const TYPE_MAP: Record<string, KvType> = { string: "string", hash: "hash", list: "list", set: "set" };

/** Upstash hgetall（不反序列化）回的是 [欄位, 值, 欄位, 值…]；也接受物件 */
export function hashToJson(raw: unknown): string {
  if (Array.isArray(raw)) {
    const o: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) o[String(raw[i])] = String(raw[i + 1]);
    return JSON.stringify(o);
  }
  if (raw && typeof raw === "object") {
    return JSON.stringify(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])));
  }
  return "{}";
}

const listToJson = (raw: unknown) => JSON.stringify(Array.isArray(raw) ? raw.map(String) : []);

/**
 * 讀一個 Upstash 鍵（已知型別就省一個 TYPE 指令）。不存在或型別不支援（zset、stream）回 null。
 * 指令數：PTTL＋讀取＝2（不知道型別再加 TYPE＝3）。
 */
export async function readUpstashKey(r: RawRedis, key: string, knownType?: string, now = Date.now()): Promise<RawItem | null> {
  const type = knownType ?? (await r.type(key));
  const t = TYPE_MAP[type];
  if (!t) return null;
  const [pttl, raw] = await Promise.all([
    r.pttl(key),
    t === "string" ? r.get(key) : t === "hash" ? r.hgetall(key) : t === "list" ? r.lrange(key, 0, -1) : r.smembers(key),
  ]);
  if (pttl === -2 || raw == null) return null; // 讀的途中到期或被刪
  const v = t === "string" ? String(raw) : t === "hash" ? hashToJson(raw) : listToJson(raw);
  return { key, t, v, expiresAt: pttl > 0 ? now + pttl : null };
}

/** 兩邊內容是否相同（比對用；set 不看順序、hash 不看欄位順序；TTL 容許 rttMs 的誤差，不過期要兩邊都不過期） */
export function sameItem(a: RawItem, b: { t: KvType; v: string; x: number | null }, ttlSlackMs = 120_000): boolean {
  if (a.t !== b.t) return false;
  if ((a.expiresAt == null) !== (b.x == null)) return false;
  if (a.expiresAt != null && b.x != null && Math.abs(a.expiresAt - b.x) > ttlSlackMs) return false;
  if (a.t === "string" || a.t === "list") return a.v === b.v;
  try {
    if (a.t === "set") {
      const x = (JSON.parse(a.v) as string[]).slice().sort();
      const y = (JSON.parse(b.v) as string[]).slice().sort();
      return JSON.stringify(x) === JSON.stringify(y);
    }
    const x = JSON.parse(a.v) as Record<string, string>;
    const y = JSON.parse(b.v) as Record<string, string>;
    const kx = Object.keys(x).sort();
    return JSON.stringify(kx) === JSON.stringify(Object.keys(y).sort()) && kx.every((k) => x[k] === y[k]);
  } catch {
    return false;
  }
}

/** 過渡期回讀：每台伺服器記住查過的鍵，同一鍵不重複打 Upstash；Upstash 出錯（例如超量）就暫停 10 分鐘 */
const MISS_MEMO_MAX = 5_000;
const PAUSE_MS = 10 * 60_000;

export function makeUpstashFallback(r: RawRedis, turso: TursoKv): (key: string) => Promise<boolean> {
  const checked = new Set<string>();
  let pausedUntil = 0;
  return async (key) => {
    if (checked.has(key) || Date.now() < pausedUntil) return false;
    if (checked.size >= MISS_MEMO_MAX) checked.clear();
    checked.add(key);
    try {
      const item = await readUpstashKey(r, key);
      if (!item) return false;
      // 只在 Turso 還沒有這個鍵時寫入（原子），避免蓋掉已經在 Turso 更新過的資料
      await turso.putRaw([item], true);
      return true;
    } catch (e) {
      pausedUntil = Date.now() + PAUSE_MS;
      console.error("[turso] 回讀 Upstash 失敗，暫停 10 分鐘：", (e as Error).message);
      return false;
    }
  };
}
