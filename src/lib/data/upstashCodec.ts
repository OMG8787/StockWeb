/**
 * 跟 @upstash/redis（1.38）一模一樣的「寫入序列化／讀出反序列化」規則（2026-12-28 改用 Turso 時抽出）。
 *
 * 正式站原本跑在 Upstash，各模組依賴它的自動反序列化（例：get 讀到 "123" 會變數字 123、"0050" 維持字串、
 * hgetall 的 "1.5" 維持字串）。TursoKv 存的是「跟 Redis 裡一樣的原始字串」，讀出時套用這裡的規則，
 * 所以換後端後各模組拿到的值跟以前逐值相同；搬移工具也直接把 Upstash 的原始字串原樣寫進 Turso。
 *
 * 對照 node_modules/@upstash/redis/chunk-*.mjs：defaultSerializer、parseRecursive／parseResponse、
 * hgetall 的 deserialize4、hmget 的 deserialize5。
 */

/** 寫入：字串／數字／布林原樣（數字變成字串），其他 JSON.stringify（同 defaultSerializer） */
export function encodeValue(v: unknown): string {
  switch (typeof v) {
    case "string":
      return v;
    case "number":
    case "boolean":
      return String(v);
    default:
      return JSON.stringify(v) ?? "null";
  }
}

/** 一般指令（get、hget、mget、lrange、smembers 的每個元素）的反序列化（同 parseResponse） */
export function decodeDefault(raw: string | null): unknown {
  if (raw == null) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === "number" && parsed.toString() !== raw) return raw;
    return parsed;
  } catch {
    return raw;
  }
}

/** hgetall 每個值：不是安全整數的數字字串維持字串，其他 JSON.parse（同 deserialize4） */
export function decodeHgetallValue(raw: string): unknown {
  try {
    const n = Number(raw);
    const notSafeInt = !Number.isNaN(n) && !Number.isSafeInteger(n);
    return notSafeInt ? raw : JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** hmget：全部欄位都沒有→null；否則 { 欄位: JSON.parse(值) }（同 deserialize5） */
export function decodeHmget(fields: string[], raws: Array<string | null>): Record<string, unknown> | null {
  if (raws.every((r) => r == null)) return null;
  const out: Record<string, unknown> = {};
  fields.forEach((f, i) => {
    const r = raws[i];
    try {
      out[f] = r == null ? null : JSON.parse(r);
    } catch {
      out[f] = r;
    }
  });
  return out;
}
