import type { SetOpts } from "./tursoKv";
import { CACHE_TIER, isCacheOnlyKey } from "./kvRouting";

/**
 * 有 Turso 時 kv.ts 匯出的 redis：依鍵分流（規則見 kvRouting.ts，唯一來源）。
 * - 永久資料、鎖、計數 → durable（TursoKv）
 * - 快取鍵 → cache（RuntimeKv）；cache.ts 透過 cacheTierOf() 直接拿 cache 層
 *
 * 過渡期回讀 Upstash（TURSO_UPSTASH_FALLBACK=1，預設關）：durable 讀不到時，用 onMiss 把該鍵從 Upstash 整個複製過來再讀一次。
 * 只用在單一指令的讀取（get／hget／hmget／hgetall／lrange／smembers），pipeline 不走（避免一次打很多 Upstash 指令）。
 */

/** durable／cache 兩邊都要有的指令（TursoKv 與 RuntimeKv 都符合；hdel 只有 durable 會用到） */
type Backend = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, opts?: SetOpts): Promise<"OK" | null>;
  del(...keys: string[]): Promise<number>;
  mget(...keys: string[]): Promise<unknown[]>;
  expire(key: string, seconds: number): Promise<number>;
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  incrby(key: string, n: number): Promise<number>;
  hget(key: string, field: string): Promise<unknown>;
  hmget(key: string, ...fields: string[]): Promise<unknown>;
  hset(key: string, values: Record<string, unknown>): Promise<number>;
  hsetnx(key: string, field: string, value: unknown): Promise<number>;
  hincrby(key: string, field: string, n: number): Promise<number>;
  hgetall(key: string): Promise<unknown>;
  sadd(key: string, ...members: unknown[]): Promise<number>;
  smembers(key: string): Promise<unknown>;
  rpush(key: string, ...values: unknown[]): Promise<number>;
  lrange(key: string, start: number, stop: number): Promise<unknown[]>;
  pipeline(): { exec<R extends unknown[] = unknown[]>(): Promise<R> };
};

type DurableBackend = Backend & { hdel(key: string, ...fields: string[]): Promise<number> };

interface PipelineLike {
  exec<R extends unknown[] = unknown[]>(): Promise<R>;
  [cmd: string]: unknown;
}

/** 讀不到時的回補：回傳 true＝有從別處補進 durable，可以再讀一次 */
export type MissHandler = (key: string) => Promise<boolean>;

/** silent：結果不放進回傳陣列（混合鍵的 del 拆成兩段時，快取那段） */
type Op = { cmd: string; args: unknown[]; cacheOnly: boolean; silent?: boolean };

const PIPE_CMDS = ["get", "set", "del", "expire", "incr", "hget", "hmget", "hset", "hsetnx", "hincrby", "hgetall", "sadd", "smembers", "rpush", "lrange"] as const;

export class RoutedKv {
  readonly [CACHE_TIER]: Backend;

  constructor(
    private durable: DurableBackend,
    private cache: Backend,
    private onMiss: MissHandler | null = null,
  ) {
    this[CACHE_TIER] = cache;
  }

  private pick(key: string): Backend {
    return isCacheOnlyKey(key) ? this.cache : this.durable;
  }

  /** durable 讀取＋（開啟時）讀不到就回補一次 */
  private async read<V>(key: string, run: (b: Backend) => Promise<V>, empty: (v: V) => boolean): Promise<V> {
    const b = this.pick(key);
    const v = await run(b);
    if (b !== this.durable || !this.onMiss || !empty(v)) return v;
    return (await this.onMiss(key)) ? run(b) : v;
  }

  get<V = unknown>(key: string): Promise<V | null> {
    return this.read(key, (b) => b.get(key) as Promise<V | null>, (v) => v == null);
  }
  async mget<V extends unknown[] = unknown[]>(...keys: string[]): Promise<V> {
    const cacheKeys = keys.filter(isCacheOnlyKey);
    const durableKeys = keys.filter((k) => !isCacheOnlyKey(k));
    const [c, d] = await Promise.all([
      cacheKeys.length ? this.cache.mget(...cacheKeys) : Promise.resolve([]),
      durableKeys.length ? this.durable.mget(...durableKeys) : Promise.resolve([]),
    ]);
    const m = new Map<string, unknown>();
    cacheKeys.forEach((k, i) => m.set(k, c[i]));
    durableKeys.forEach((k, i) => m.set(k, d[i]));
    return keys.map((k) => m.get(k) ?? null) as V;
  }
  set(key: string, value: unknown, opts?: SetOpts): Promise<"OK" | null> {
    return this.pick(key).set(key, value, opts);
  }
  async del(...keys: string[]): Promise<number> {
    const cacheKeys = keys.filter(isCacheOnlyKey);
    const durableKeys = keys.filter((k) => !isCacheOnlyKey(k));
    const [c, d] = await Promise.all([
      cacheKeys.length ? this.cache.del(...cacheKeys) : 0,
      durableKeys.length ? this.durable.del(...durableKeys) : 0,
    ]);
    return c + d;
  }
  expire(key: string, seconds: number): Promise<number> {
    return this.pick(key).expire(key, seconds);
  }
  incr(key: string): Promise<number> {
    return this.pick(key).incr(key);
  }
  decr(key: string): Promise<number> {
    return this.pick(key).decr(key);
  }
  incrby(key: string, n: number): Promise<number> {
    return this.pick(key).incrby(key, n);
  }
  hget<V = unknown>(key: string, field: string): Promise<V | null> {
    return this.read(key, (b) => b.hget(key, field) as Promise<V | null>, (v) => v == null);
  }
  hmget(key: string, ...fields: string[]): Promise<unknown> {
    return this.read(key, (b) => b.hmget(key, ...fields), (v) => v == null);
  }
  hset(key: string, values: Record<string, unknown>): Promise<number> {
    return this.pick(key).hset(key, values);
  }
  hsetnx(key: string, field: string, value: unknown): Promise<number> {
    return this.pick(key).hsetnx(key, field, value);
  }
  hincrby(key: string, field: string, n: number): Promise<number> {
    return this.pick(key).hincrby(key, field, n);
  }
  hgetall<V extends Record<string, unknown> = Record<string, unknown>>(key: string): Promise<V | null> {
    return this.read(key, (b) => b.hgetall(key) as Promise<V | null>, (v) => v == null);
  }
  hdel(key: string, ...fields: string[]): Promise<number> {
    if (isCacheOnlyKey(key)) throw new Error(`hdel 不支援快取鍵：${key}`);
    return this.durable.hdel(key, ...fields);
  }
  sadd(key: string, ...members: unknown[]): Promise<number> {
    return this.pick(key).sadd(key, ...members);
  }
  smembers<V = string[]>(key: string): Promise<V> {
    return this.read(key, (b) => b.smembers(key) as Promise<V>, (v) => Array.isArray(v) && v.length === 0);
  }
  rpush(key: string, ...values: unknown[]): Promise<number> {
    return this.pick(key).rpush(key, ...values);
  }
  lrange<V = unknown>(key: string, start: number, stop: number): Promise<V[]> {
    return this.read(key, (b) => b.lrange(key, start, stop) as Promise<V[]>, (v) => v.length === 0);
  }

  /**
   * 依序執行：連續的 durable 指令合併成一個 Turso batch（一次往返），快取指令個別執行；
   * 整體順序不變，回傳各指令結果陣列。
   */
  pipeline(): PipelineLike {
    const ops: Op[] = [];
    const p: PipelineLike = {
      exec: async <R extends unknown[] = unknown[]>() => {
        const out: unknown[] = [];
        let i = 0;
        while (i < ops.length) {
          if (ops[i].cacheOnly) {
            const op = ops[i++];
            const r = await (this.cache as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[op.cmd](...op.args);
            if (!op.silent) out.push(r);
            continue;
          }
          const seg = this.durable.pipeline() as unknown as Record<string, (...a: unknown[]) => unknown> & PipelineLike;
          while (i < ops.length && !ops[i].cacheOnly) {
            const op = ops[i++];
            seg[op.cmd](...op.args);
          }
          out.push(...(await seg.exec()));
        }
        return out as R;
      },
    };
    for (const cmd of PIPE_CMDS) {
      p[cmd] = (...args: unknown[]) => {
        // del 可以帶多個鍵：混合時快取那段先刪（不算進回傳），回傳值以 durable 那段為準
        const keys = cmd === "del" ? (args as string[]) : [args[0] as string];
        const cacheOnly = keys.length > 0 && keys.every(isCacheOnlyKey);
        if (cmd === "del" && !cacheOnly) {
          const ck = keys.filter(isCacheOnlyKey);
          if (ck.length) ops.push({ cmd: "del", args: ck, cacheOnly: true, silent: true });
          ops.push({ cmd: "del", args: keys.filter((k) => !isCacheOnlyKey(k)), cacheOnly: false });
        } else {
          ops.push({ cmd, args, cacheOnly });
        }
        return p;
      };
    }
    return p;
  }
}
