import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { describe, expect, it } from "vitest";
import { TursoKv } from "./tursoKv";
import { hashToJson, makeUpstashFallback, readUpstashKey, sameItem, type RawRedis } from "./redisToTurso";

/** 模擬 automaticDeserialization:false 的 Upstash：回 Redis 原始字串 */
function fakeRaw(): RawRedis & { calls: number; fail: boolean } {
  const db: Record<string, { type: string; v: unknown; pttl: number }> = {
    s: { type: "string", v: '{"a":1}', pttl: -1 },
    n: { type: "string", v: "0050", pttl: 5000 },
    h: { type: "hash", v: ["f1", '{"x":1}', "f2", "1.5"], pttl: -1 },
    l: { type: "list", v: ["1", '{"b":2}'], pttl: -1 },
    st: { type: "set", v: ["a", "b"], pttl: -1 },
    z: { type: "zset", v: [], pttl: -1 },
  };
  const self = {
    calls: 0,
    fail: false,
    async type(k: string) {
      self.calls++;
      if (self.fail) throw new Error("ERR max requests limit exceeded. Limit: 500000");
      return db[k]?.type ?? "none";
    },
    async pttl(k: string) {
      self.calls++;
      return db[k] ? db[k].pttl : -2;
    },
    async get(k: string) {
      self.calls++;
      return db[k]?.v ?? null;
    },
    async hgetall(k: string) {
      self.calls++;
      return db[k]?.v ?? [];
    },
    async lrange(k: string) {
      self.calls++;
      return db[k]?.v ?? [];
    },
    async smembers(k: string) {
      self.calls++;
      return db[k]?.v ?? [];
    },
  };
  return self;
}

const newTurso = () => new TursoKv(createClient({ url: `file:${path.join(mkdtempSync(path.join(os.tmpdir(), "r2t-")), "kv.db").replace(/\\/g, "/")}` }));

describe("Upstash → Turso 搬一個鍵", () => {
  it("各型別原樣搬過去，TursoKv 讀出跟 Upstash 自動反序列化相同", async () => {
    const r = fakeRaw();
    const t = newTurso();
    const now = Date.now();
    const items = (await Promise.all(["s", "n", "h", "l", "st", "z", "none"].map((k) => readUpstashKey(r, k, undefined, now)))).filter((x) => x != null);
    expect(items.map((i) => i!.key)).toEqual(["s", "n", "h", "l", "st"]);
    expect(items.find((i) => i!.key === "n")!.expiresAt).toBe(now + 5000);
    await t.putRaw(items as never);
    expect(await t.get("s")).toEqual({ a: 1 });
    expect(await t.get("n")).toBe("0050");
    expect(await t.hgetall("h")).toEqual({ f1: { x: 1 }, f2: "1.5" });
    expect(await t.lrange("l", 0, -1)).toEqual([1, { b: 2 }]);
    expect(((await t.smembers<string[]>("st")) as string[]).sort()).toEqual(["a", "b"]);
    // 比對：一致
    const have = await t.getRaw(items.map((i) => i!.key));
    for (const it of items) expect(sameItem(it!, have.get(it!.key)!)).toBe(true);
    // 重跑（冪等）＋onlyIfAbsent 不覆蓋 Turso 的新資料
    await t.set("s", "turso-new");
    await t.putRaw(items as never, true);
    expect(await t.get("s")).toBe("turso-new");
  });

  it("hashToJson 接受陣列或物件", () => {
    expect(JSON.parse(hashToJson(["a", "1", "b", "x"]))).toEqual({ a: "1", b: "x" });
    expect(JSON.parse(hashToJson({ a: 1, b: "x" }))).toEqual({ a: "1", b: "x" });
  });

  it("過渡期回讀：讀不到才去 Upstash 補；同一鍵只查一次；Upstash 超量就暫停", async () => {
    const r = fakeRaw();
    const t = newTurso();
    const onMiss = makeUpstashFallback(r, t);
    expect(await onMiss("h")).toBe(true);
    expect(await t.hget("h", "f1")).toEqual({ x: 1 });
    const before = r.calls;
    expect(await onMiss("h")).toBe(false);
    expect(r.calls).toBe(before);
    r.fail = true;
    expect(await onMiss("s")).toBe(false);
    r.fail = false;
    expect(await onMiss("l")).toBe(false); // 暫停中
  });
});
