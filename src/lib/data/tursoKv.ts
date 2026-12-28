import type { Client, InStatement, InValue, ResultSet, Row } from "@libsql/client";
import { decodeDefault, decodeHgetallValue, decodeHmget, encodeValue } from "./upstashCodec";

/**
 * 用 Turso（libSQL／SQLite）實作本站用到的 Redis 指令（2026-12-28：Upstash 免費每月 50 萬指令用完，
 * 使用者同意永久資料改放 Turso）。語意對齊 Redis／@upstash/redis：
 *
 * - 一張表 `kv(k 鍵, t 型別, v 值, x 到期毫秒)`：
 *   - string：v＝原始字串（跟 Redis 裡存的一樣，見 upstashCodec.ts）。
 *   - hash：v＝JSON 物件 { 欄位: 原始字串 }。
 *   - list：v＝JSON 陣列 [原始字串…]（依序）。
 *   - set：v＝JSON 陣列（不重複，順序不保證，跟 Redis 一樣）。
 *   選「一鍵一列」而不是「一個欄位一列」：Turso 免費額度以「讀／寫幾列」計，帳號資料表 tbl:v1:* 每次
 *   hgetall 整包讀，一鍵一列只算 1 列；hash 欄位的增改用 SQLite JSON 函式在同一條 SQL 內完成，仍是原子操作。
 * - TTL：x 是到期時間（毫秒），x ≤ 現在就當不存在；所有寫入指令在同一條 SQL 裡把「已到期的舊列」當成空的
 *   （CASE WHEN 已到期 …），讀取時用 WHERE 過濾；每 CLEANUP_EVERY 次寫入順便刪一批到期列。
 * - 原子性：set nx、incr、hsetnx、hincrby 都是單一條 UPSERT（SQLite 單一語句天生原子）；需要「先讀舊值算回傳值」
 *   的（hset、hdel、sadd）用 batch 的 write 交易，一次往返。
 * - pipeline：所有指令合併成一個 batch（一次 HTTP 往返）依序執行，回傳各指令結果陣列。
 * - 型別不符（例如對字串鍵做 hset）跟 Redis 一樣丟 WRONGTYPE 錯誤。
 * - 數字參數用 BigInt 綁定：libSQL 會把 JS number 當浮點數，CAST 成文字會變 "2.0"。
 */

export type SetOpts = { ex?: number; px?: number; nx?: boolean };

export type KvType = "string" | "hash" | "list" | "set";

interface Plan<R = unknown> {
  stmts: InStatement[];
  /** 需要 write 交易（寫入，或多條語句要一致） */
  write: boolean;
  pick: (rs: ResultSet[]) => R;
}

export const KV_SCHEMA: string[] = [
  "CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, t TEXT NOT NULL, v TEXT NOT NULL, x INTEGER)",
  "CREATE INDEX IF NOT EXISTS kv_x ON kv(x) WHERE x IS NOT NULL",
];

/** 每台伺服器每寫入這麼多次，就順便刪一批到期列（讀取本來就會過濾，清理只為省空間） */
const CLEANUP_EVERY = 200;
const CLEANUP_BATCH = 500;
/** json_insert 一次最多帶幾個值（SQLite 函式參數上限 127） */
const RPUSH_CHUNK = 60;

const LIVE = "(x IS NULL OR x > :now)";
/** 衝突時舊列已到期 */
const EXP = "(kv.x IS NOT NULL AND kv.x <= :now)";
const KEEP_X = `x = CASE WHEN ${EXP} THEN NULL ELSE kv.x END`;

export class WrongTypeError extends Error {
  constructor() {
    super("WRONGTYPE Operation against a key holding the wrong kind of value");
  }
}

const big = (n: number) => BigInt(Math.trunc(n));
const str = (v: unknown) => (v == null ? null : String(v));
const rows = (r: ResultSet): Row[] => r.rows;

function checkType(row: Row | undefined, t: KvType): boolean {
  if (!row) return false;
  if (row.t !== t) throw new WrongTypeError();
  return true;
}

function parseJson<V>(text: unknown, fallback: V): V {
  if (typeof text !== "string") return fallback;
  try {
    return JSON.parse(text) as V;
  } catch {
    return fallback;
  }
}

/** Redis LRANGE 的索引規則 */
export function redisRange<V>(list: V[], start: number, stop: number): V[] {
  const len = list.length;
  const s = start < 0 ? Math.max(0, len + start) : start;
  const e = stop < 0 ? len + stop : Math.min(stop, len - 1);
  if (s > e || s >= len || e < 0) return [];
  return list.slice(s, e + 1);
}

/** 「hash／list／set 寫入」共用的 UPSERT：沒有就插入 init；有且型別對（或已到期）就用 update 表示式改 v */
function upsertTyped(t: KvType, update: string, init: string, returning: string): string {
  return (
    `INSERT INTO kv(k,t,v,x) VALUES(:k,'${t}',${init},NULL) ON CONFLICT(k) DO UPDATE SET ` +
    `v = CASE WHEN ${EXP} THEN excluded.v ELSE ${update} END, ${KEEP_X}, t='${t}' ` +
    `WHERE kv.t='${t}' OR ${EXP} RETURNING ${returning}`
  );
}

const rowStmt = (key: string, now: number): InStatement => ({ sql: `SELECT t, v FROM kv WHERE k = :k AND ${LIVE}`, args: { k: key, now } });

/** 這個 hash 目前有幾個欄位落在 fields 裡（hset／hdel 的回傳值用） */
const hashCountStmt = (key: string, fields: string[], now: number): InStatement => ({
  sql:
    `SELECT t, CASE WHEN t = 'hash' THEN (SELECT count(*) FROM json_each(kv.v) WHERE key IN (SELECT value FROM json_each(:fields))) ELSE 0 END AS c ` +
    `FROM kv WHERE k = :k AND ${LIVE}`,
  args: { k: key, fields: JSON.stringify(fields), now },
});

/** 各指令的 plan（純 SQL＋怎麼解讀結果；pipeline 與單一指令共用） */
export const plans = {
  get(key: string, now: number): Plan {
    return {
      stmts: [rowStmt(key, now)],
      write: false,
      pick: ([r]) => {
        const row = rows(r)[0];
        return checkType(row, "string") ? decodeDefault(str(row.v)) : null;
      },
    };
  },
  mget(keys: string[], now: number): Plan<unknown[]> {
    const args: Record<string, InValue> = { now };
    keys.forEach((k, i) => (args[`k${i}`] = k));
    const inList = keys.map((_, i) => `:k${i}`).join(",");
    return {
      stmts: [{ sql: `SELECT k, t, v FROM kv WHERE k IN (${inList}) AND ${LIVE}`, args }],
      write: false,
      pick: ([r]) => {
        const m = new Map(rows(r).map((row) => [String(row.k), row]));
        return keys.map((k) => {
          const row = m.get(k);
          return row && row.t === "string" ? decodeDefault(str(row.v)) : null;
        });
      },
    };
  },
  set(key: string, value: unknown, opts: SetOpts, now: number): Plan<"OK" | null> {
    const ms = opts.px ?? (opts.ex != null ? opts.ex * 1000 : null);
    const x = ms == null ? null : big(now + ms);
    const base = `INSERT INTO kv(k,t,v,x) VALUES(:k,'string',:v,:x) ON CONFLICT(k) DO UPDATE SET t='string', v=excluded.v, x=excluded.x`;
    const sql = opts.nx ? `${base} WHERE ${EXP} RETURNING 1` : base;
    return {
      stmts: [{ sql, args: opts.nx ? { k: key, v: encodeValue(value), x, now } : { k: key, v: encodeValue(value), x } }],
      write: true,
      pick: ([r]) => (!opts.nx || rows(r).length > 0 ? "OK" : null),
    };
  },
  del(keys: string[], now: number): Plan<number> {
    if (keys.length === 0) return { stmts: [], write: false, pick: () => 0 };
    const args: Record<string, InValue> = {};
    keys.forEach((k, i) => (args[`k${i}`] = k));
    return {
      stmts: [{ sql: `DELETE FROM kv WHERE k IN (${keys.map((_, i) => `:k${i}`).join(",")}) RETURNING x`, args }],
      write: true,
      pick: ([r]) => rows(r).filter((row) => row.x == null || Number(row.x) > now).length,
    };
  },
  expire(key: string, seconds: number, now: number): Plan<number> {
    const stmt: InStatement =
      seconds <= 0
        ? { sql: `DELETE FROM kv WHERE k = :k AND ${LIVE} RETURNING 1`, args: { k: key, now } }
        : { sql: `UPDATE kv SET x = :nx WHERE k = :k AND ${LIVE} RETURNING 1`, args: { k: key, now, nx: big(now + seconds * 1000) } };
    return { stmts: [stmt], write: true, pick: ([r]) => (rows(r).length > 0 ? 1 : 0) };
  },
  incrby(key: string, n: number, now: number): Plan<number> {
    const sql =
      `INSERT INTO kv(k,t,v,x) VALUES(:k,'string',CAST(:n AS TEXT),NULL) ON CONFLICT(k) DO UPDATE SET ` +
      `v = CASE WHEN ${EXP} THEN excluded.v ELSE CAST(CAST(kv.v AS INTEGER) + :n AS TEXT) END, ${KEEP_X}, t='string' ` +
      `WHERE ${EXP} OR (kv.t='string' AND CAST(CAST(kv.v AS INTEGER) AS TEXT) = kv.v) RETURNING v`;
    return {
      stmts: [{ sql, args: { k: key, n: big(n), now } }],
      write: true,
      pick: ([r]) => {
        const row = rows(r)[0];
        if (!row) throw new Error("ERR value is not an integer or out of range（或型別不符）");
        return Number(row.v);
      },
    };
  },

  // ---------- hash ----------
  hget(key: string, field: string, now: number): Plan {
    return {
      stmts: [
        {
          sql: `SELECT t, CASE WHEN t = 'hash' THEN (SELECT value FROM json_each(kv.v) WHERE key = :f) END AS fv FROM kv WHERE k = :k AND ${LIVE}`,
          args: { k: key, f: field, now },
        },
      ],
      write: false,
      pick: ([r]) => {
        const row = rows(r)[0];
        return checkType(row, "hash") ? decodeDefault(str(row.fv)) : null;
      },
    };
  },
  hmget(key: string, fields: string[], now: number): Plan<Record<string, unknown> | null> {
    return {
      stmts: [rowStmt(key, now)],
      write: false,
      pick: ([r]) => {
        const row = rows(r)[0];
        const h = checkType(row, "hash") ? parseJson<Record<string, string>>(row.v, {}) : {};
        return decodeHmget(fields, fields.map((f) => (Object.prototype.hasOwnProperty.call(h, f) ? h[f] : null)));
      },
    };
  },
  hgetall(key: string, now: number): Plan<Record<string, unknown> | null> {
    return {
      stmts: [rowStmt(key, now)],
      write: false,
      pick: ([r]) => {
        const row = rows(r)[0];
        const h = checkType(row, "hash") ? parseJson<Record<string, string>>(row.v, {}) : {};
        const entries = Object.entries(h);
        if (entries.length === 0) return null;
        return Object.fromEntries(entries.map(([f, v]) => [f, decodeHgetallValue(v)]));
      },
    };
  },
  hset(key: string, values: Record<string, unknown>, now: number): Plan<number> {
    const enc = Object.fromEntries(Object.entries(values).map(([f, v]) => [f, encodeValue(v)]));
    const fields = Object.keys(enc);
    return {
      stmts: [
        hashCountStmt(key, fields, now),
        { sql: upsertTyped("hash", "json_patch(kv.v, excluded.v)", ":obj", "1"), args: { k: key, obj: JSON.stringify(enc), now } },
      ],
      write: true,
      pick: ([before, after]) => {
        if (rows(after).length === 0) throw new WrongTypeError();
        const row = rows(before)[0];
        return fields.length - (row && row.t === "hash" ? Number(row.c) : 0);
      },
    };
  },
  hsetnx(key: string, field: string, value: unknown, now: number): Plan<number> {
    const sql =
      `INSERT INTO kv(k,t,v,x) VALUES(:k,'hash',json_object(:f,:v),NULL) ON CONFLICT(k) DO UPDATE SET ` +
      `v = CASE WHEN ${EXP} THEN excluded.v ELSE json_patch(kv.v, excluded.v) END, ${KEEP_X}, t='hash' ` +
      `WHERE ${EXP} OR (CASE WHEN kv.t='hash' THEN NOT EXISTS (SELECT 1 FROM json_each(kv.v) WHERE key = :f) ELSE 0 END) RETURNING 1`;
    return {
      stmts: [{ sql, args: { k: key, f: field, v: encodeValue(value), now } }],
      write: true,
      pick: ([r]) => (rows(r).length > 0 ? 1 : 0),
    };
  },
  hincrby(key: string, field: string, n: number, now: number): Plan<number> {
    const update =
      "json_patch(kv.v, json_object(:f, CAST(coalesce(CAST((SELECT value FROM json_each(kv.v) WHERE key = :f) AS INTEGER), 0) + :n AS TEXT)))";
    return {
      stmts: [
        {
          sql: upsertTyped("hash", update, "json_object(:f, CAST(:n AS TEXT))", "(SELECT value FROM json_each(v) WHERE key = :f) AS nv"),
          args: { k: key, f: field, n: big(n), now },
        },
      ],
      write: true,
      pick: ([r]) => {
        const row = rows(r)[0];
        if (!row) throw new WrongTypeError();
        return Number(row.nv);
      },
    };
  },
  hdel(key: string, fields: string[], now: number): Plan<number> {
    if (fields.length === 0) return { stmts: [], write: false, pick: () => 0 };
    const nulls = JSON.stringify(Object.fromEntries(fields.map((f) => [f, null])));
    return {
      stmts: [
        hashCountStmt(key, fields, now),
        { sql: `UPDATE kv SET v = json_patch(v, :nulls) WHERE k = :k AND t = 'hash' AND ${LIVE}`, args: { k: key, nulls, now } },
        // Redis：hash 刪到沒有欄位，整個鍵就不存在
        { sql: `DELETE FROM kv WHERE k = :k AND t = 'hash' AND v = '{}'`, args: { k: key } },
      ],
      write: true,
      pick: ([before]) => {
        const row = rows(before)[0];
        return checkType(row, "hash") ? Number(row.c) : 0;
      },
    };
  },

  // ---------- list ----------
  rpush(key: string, values: unknown[], now: number): Plan<number> {
    const enc = values.map(encodeValue);
    const chunks: string[][] = [];
    for (let i = 0; i < enc.length; i += RPUSH_CHUNK) chunks.push(enc.slice(i, i + RPUSH_CHUNK));
    const stmts: InStatement[] = chunks.map((part) => {
      const args: Record<string, InValue> = { k: key, now, arr: JSON.stringify(part) };
      part.forEach((v, i) => (args[`a${i}`] = v));
      const update = `json_insert(kv.v, ${part.map((_, i) => `'$[#]', :a${i}`).join(", ")})`;
      return { sql: upsertTyped("list", update, ":arr", "json_array_length(v) AS n"), args };
    });
    return {
      stmts,
      write: true,
      pick: (rs) => {
        const row = rows(rs[rs.length - 1])[0];
        if (!row) throw new WrongTypeError();
        return Number(row.n);
      },
    };
  },
  lrange(key: string, start: number, stop: number, now: number): Plan<unknown[]> {
    return {
      stmts: [rowStmt(key, now)],
      write: false,
      pick: ([r]) => {
        const row = rows(r)[0];
        const list = checkType(row, "list") ? parseJson<string[]>(row.v, []) : [];
        return redisRange(list, start, stop).map((v) => decodeDefault(v));
      },
    };
  },

  // ---------- set ----------
  sadd(key: string, members: unknown[], now: number): Plan<number> {
    const enc = [...new Set(members.map(encodeValue))];
    const update = "(SELECT json_group_array(value) FROM (SELECT value FROM json_each(kv.v) UNION SELECT value FROM json_each(excluded.v)))";
    return {
      stmts: [
        { sql: `SELECT t, CASE WHEN t = 'set' THEN json_array_length(v) ELSE 0 END AS n FROM kv WHERE k = :k AND ${LIVE}`, args: { k: key, now } },
        { sql: upsertTyped("set", update, ":arr", "json_array_length(v) AS n"), args: { k: key, arr: JSON.stringify(enc), now } },
      ],
      write: true,
      pick: ([before, after]) => {
        const a = rows(after)[0];
        if (!a) throw new WrongTypeError();
        const b = rows(before)[0];
        return Number(a.n) - (b && b.t === "set" ? Number(b.n) : 0);
      },
    };
  },
  smembers(key: string, now: number): Plan<unknown[]> {
    return {
      stmts: [rowStmt(key, now)],
      write: false,
      pick: ([r]) => {
        const row = rows(r)[0];
        return (checkType(row, "set") ? parseJson<string[]>(row.v, []) : []).map((v) => decodeDefault(v));
      },
    };
  },
};

export class TursoKv {
  private ready: Promise<Client> | null = null;
  private writes = 0;

  /**
   * client 可以直接給，或給一個「第一次用到才建立」的函式（kv.ts 用：沒設 Turso 的部署完全不載入 @libsql/client）。
   */
  constructor(private client: Client | (() => Promise<Client>)) {}

  /** 取得連線並建表（每台伺服器第一次用到時跑一次；失敗下次重試） */
  private db(): Promise<Client> {
    if (!this.ready) {
      this.ready = (async () => {
        const c = typeof this.client === "function" ? await this.client() : this.client;
        await c.batch(KV_SCHEMA, "write");
        return c;
      })().catch((e) => {
        this.ready = null;
        throw e;
      });
    }
    return this.ready;
  }

  private cleanupStmt(now: number): InStatement | null {
    if (++this.writes % CLEANUP_EVERY !== 0) return null;
    return {
      sql: `DELETE FROM kv WHERE k IN (SELECT k FROM kv WHERE x IS NOT NULL AND x <= :now LIMIT ${CLEANUP_BATCH})`,
      args: { now: big(now) },
    };
  }

  /** 執行一組 plan（單一指令或 pipeline），只有一次往返 */
  private async run(list: Plan[]): Promise<unknown[]> {
    const client = await this.db();
    const stmts = list.flatMap((p) => p.stmts);
    let results: ResultSet[] = [];
    if (stmts.length === 0) {
      results = [];
    } else if (list.some((p) => p.write)) {
      const extra = this.cleanupStmt(Date.now());
      results = await client.batch(extra ? [...stmts, extra] : stmts, "write");
    } else if (stmts.length === 1) {
      results = [await client.execute(stmts[0])];
    } else {
      results = await client.batch(stmts, "read");
    }
    const out: unknown[] = [];
    let i = 0;
    for (const p of list) {
      out.push(p.pick(results.slice(i, i + p.stmts.length)));
      i += p.stmts.length;
    }
    return out;
  }

  private async one<R>(plan: Plan<R>): Promise<R> {
    return (await this.run([plan as Plan]))[0] as R;
  }

  // ---------- 對外指令（跟 Upstash 同名同參數、同回傳） ----------

  async get<V = unknown>(key: string): Promise<V | null> {
    return (await this.one(plans.get(key, Date.now()))) as V | null;
  }
  async mget<V extends unknown[] = unknown[]>(...keys: string[]): Promise<V> {
    if (keys.length === 0) return [] as unknown as V;
    return (await this.one(plans.mget(keys, Date.now()))) as V;
  }
  set(key: string, value: unknown, opts: SetOpts = {}): Promise<"OK" | null> {
    return this.one(plans.set(key, value, opts, Date.now()));
  }
  del(...keys: string[]): Promise<number> {
    return this.one(plans.del(keys, Date.now()));
  }
  expire(key: string, seconds: number): Promise<number> {
    return this.one(plans.expire(key, seconds, Date.now()));
  }
  incr(key: string): Promise<number> {
    return this.incrby(key, 1);
  }
  decr(key: string): Promise<number> {
    return this.incrby(key, -1);
  }
  incrby(key: string, n: number): Promise<number> {
    return this.one(plans.incrby(key, n, Date.now()));
  }
  async hget<V = unknown>(key: string, field: string): Promise<V | null> {
    return (await this.one(plans.hget(key, field, Date.now()))) as V | null;
  }
  hmget(key: string, ...fields: string[]): Promise<Record<string, unknown> | null> {
    return this.one(plans.hmget(key, fields, Date.now()));
  }
  async hgetall<V extends Record<string, unknown> = Record<string, unknown>>(key: string): Promise<V | null> {
    return (await this.one(plans.hgetall(key, Date.now()))) as V | null;
  }
  hset(key: string, values: Record<string, unknown>): Promise<number> {
    return this.one(plans.hset(key, values, Date.now()));
  }
  hsetnx(key: string, field: string, value: unknown): Promise<number> {
    return this.one(plans.hsetnx(key, field, value, Date.now()));
  }
  hincrby(key: string, field: string, n: number): Promise<number> {
    return this.one(plans.hincrby(key, field, n, Date.now()));
  }
  hdel(key: string, ...fields: string[]): Promise<number> {
    return this.one(plans.hdel(key, fields, Date.now()));
  }
  rpush(key: string, ...values: unknown[]): Promise<number> {
    return this.one(plans.rpush(key, values, Date.now()));
  }
  async lrange<V = unknown>(key: string, start: number, stop: number): Promise<V[]> {
    return (await this.one(plans.lrange(key, start, stop, Date.now()))) as V[];
  }
  sadd(key: string, ...members: unknown[]): Promise<number> {
    return this.one(plans.sadd(key, members, Date.now()));
  }
  async smembers<V = string[]>(key: string): Promise<V> {
    return (await this.one(plans.smembers(key, Date.now()))) as V;
  }

  /**
   * 搬移工具／過渡期回讀用：原樣寫入多個鍵（值已是 Redis 原始字串／JSON 文字），冪等，一次往返。
   * onlyIfAbsent：Turso 已有（且未到期）的鍵不覆蓋，避免蓋掉切換後在 Turso 寫入的新資料。
   */
  async putRaw(items: Array<{ key: string; t: KvType; v: string; expiresAt: number | null }>, onlyIfAbsent = false): Promise<void> {
    if (items.length === 0) return;
    const client = await this.db();
    const now = big(Date.now());
    const cond = onlyIfAbsent ? ` WHERE ${EXP}` : "";
    await client.batch(
      items.map((it): InStatement => {
        const args: Record<string, InValue> = { k: it.key, t: it.t, v: it.v, x: it.expiresAt == null ? null : big(it.expiresAt) };
        if (onlyIfAbsent) args.now = now;
        return { sql: `INSERT INTO kv(k,t,v,x) VALUES(:k,:t,:v,:x) ON CONFLICT(k) DO UPDATE SET t=excluded.t, v=excluded.v, x=excluded.x${cond}`, args };
      }),
      "write",
    );
  }

  /** 搬移工具用：讀原樣內容（比對用；已到期的視為沒有） */
  async getRaw(keys: string[]): Promise<Map<string, { t: KvType; v: string; x: number | null }>> {
    const out = new Map<string, { t: KvType; v: string; x: number | null }>();
    if (keys.length === 0) return out;
    const client = await this.db();
    const args: Record<string, InValue> = { now: big(Date.now()) };
    keys.forEach((k, i) => (args[`k${i}`] = k));
    const r = await client.execute({ sql: `SELECT k, t, v, x FROM kv WHERE k IN (${keys.map((_, i) => `:k${i}`).join(",")}) AND ${LIVE}`, args });
    for (const row of r.rows) out.set(String(row.k), { t: row.t as KvType, v: String(row.v), x: row.x == null ? null : Number(row.x) });
    return out;
  }

  /** 依序執行的 pipeline：全部指令合併成一次 batch（一次往返） */
  pipeline(): TursoPipeline {
    const queue: Plan[] = [];
    const push = (plan: Plan) => {
      queue.push(plan);
      return p;
    };
    const t = () => Date.now();
    const p: TursoPipeline = {
      get: (k) => push(plans.get(k, t())),
      set: (k, v, o = {}) => push(plans.set(k, v, o, t())),
      del: (...ks) => push(plans.del(ks, t())),
      expire: (k, s) => push(plans.expire(k, s, t())),
      incr: (k) => push(plans.incrby(k, 1, t())),
      hget: (k, f) => push(plans.hget(k, f, t())),
      hmget: (k, ...fs) => push(plans.hmget(k, fs, t())),
      hset: (k, v) => push(plans.hset(k, v, t())),
      hsetnx: (k, f, v) => push(plans.hsetnx(k, f, v, t())),
      hincrby: (k, f, n) => push(plans.hincrby(k, f, n, t())),
      hgetall: (k) => push(plans.hgetall(k, t())),
      sadd: (k, ...m) => push(plans.sadd(k, m, t())),
      smembers: (k) => push(plans.smembers(k, t())),
      rpush: (k, ...v) => push(plans.rpush(k, v, t())),
      lrange: (k, s, e) => push(plans.lrange(k, s, e, t())),
      exec: async <R extends unknown[] = unknown[]>() => (await this.run(queue)) as R,
    };
    return p;
  }
}

/** 跟 runtimeKv.ts 的 KvPipeline 同一組方法 */
export interface TursoPipeline {
  get(key: string): TursoPipeline;
  set(key: string, value: unknown, opts?: SetOpts): TursoPipeline;
  del(...keys: string[]): TursoPipeline;
  expire(key: string, seconds: number): TursoPipeline;
  incr(key: string): TursoPipeline;
  hget(key: string, field: string): TursoPipeline;
  hmget(key: string, ...fields: string[]): TursoPipeline;
  hset(key: string, values: Record<string, unknown>): TursoPipeline;
  hsetnx(key: string, field: string, value: unknown): TursoPipeline;
  hincrby(key: string, field: string, n: number): TursoPipeline;
  hgetall(key: string): TursoPipeline;
  sadd(key: string, ...members: unknown[]): TursoPipeline;
  smembers(key: string): TursoPipeline;
  rpush(key: string, ...values: unknown[]): TursoPipeline;
  lrange(key: string, start: number, stop: number): TursoPipeline;
  exec<R extends unknown[] = unknown[]>(): Promise<R>;
}
