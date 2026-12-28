import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TursoKv, WrongTypeError, redisRange } from "./tursoKv";

// 用本機 libSQL 檔案（file:）測 TursoKv 每個指令的 Redis 語意；不連任何遠端資料庫。
const dir = mkdtempSync(path.join(os.tmpdir(), "tursokv-"));
let n = 0;
let client: Client;
let kv: TursoKv;
let url = "";

beforeEach(() => {
  url = `file:${path.join(dir, `t${n++}.db`).replace(/\\/g, "/")}`;
  client = createClient({ url });
  kv = new TursoKv(client);
  vi.useRealTimers();
});

afterAll(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows 可能還鎖著檔案，暫存檔留給系統清
  }
});

describe("字串", () => {
  it("get／set 與 Upstash 相同的自動反序列化", async () => {
    await kv.set("a", { x: 1, s: "y" });
    await kv.set("n", 123);
    await kv.set("z", "0050");
    await kv.set("f", "1.50");
    await kv.set("s", "hello");
    await kv.set("b", true);
    expect(await kv.get("a")).toEqual({ x: 1, s: "y" });
    expect(await kv.get("n")).toBe(123);
    expect(await kv.get("z")).toBe("0050");
    expect(await kv.get("f")).toBe("1.50");
    expect(await kv.get("s")).toBe("hello");
    expect(await kv.get("b")).toBe(true);
    expect(await kv.get("none")).toBeNull();
    expect(await kv.mget("a", "none", "n")).toEqual([{ x: 1, s: "y" }, null, 123]);
  });

  it("set nx：不存在才寫；到期後可再搶", async () => {
    expect(await kv.set("lock", 1, { nx: true, px: 200 })).toBe("OK");
    expect(await kv.set("lock", 2, { nx: true, px: 200 })).toBeNull();
    expect(await kv.get("lock")).toBe(1);
    await new Promise((r) => setTimeout(r, 250));
    expect(await kv.get("lock")).toBeNull();
    expect(await kv.set("lock", 3, { nx: true, ex: 60 })).toBe("OK");
    expect(await kv.get("lock")).toBe(3);
  });

  it("TTL：ex 到期視為不存在；一般 set 會清掉 TTL；expire／del 回傳值", async () => {
    await kv.set("t", "v", { px: 100 });
    expect(await kv.get("t")).toBe("v");
    await new Promise((r) => setTimeout(r, 150));
    expect(await kv.get("t")).toBeNull();
    expect(await kv.expire("t", 10)).toBe(0);
    expect(await kv.del("t")).toBe(0);

    await kv.set("p", "v", { px: 100 });
    await kv.set("p", "w");
    await new Promise((r) => setTimeout(r, 150));
    expect(await kv.get("p")).toBe("w");

    expect(await kv.expire("p", 1)).toBe(1);
    expect(await kv.del("p", "nope")).toBe(1);
    await kv.set("q", "1");
    expect(await kv.expire("q", 0)).toBe(1);
    expect(await kv.get("q")).toBeNull();
  });

  it("incr／decr／incrby：原子、保留 TTL、到期後從 0 開始", async () => {
    expect(await kv.incr("c")).toBe(1);
    expect(await kv.incrby("c", 5)).toBe(6);
    expect(await kv.decr("c")).toBe(5);
    expect(await kv.get("c")).toBe(5);
    await kv.expire("c", 1);
    expect(await kv.incr("c")).toBe(6);
    const row = await kv.getRaw(["c"]);
    expect(row.get("c")?.x).not.toBeNull();
    await kv.set("e", 1, { px: 50 });
    await new Promise((r) => setTimeout(r, 80));
    expect(await kv.incr("e")).toBe(1);
    await kv.set("txt", "abc");
    await expect(kv.incr("txt")).rejects.toThrow();
  });

  it("並行 incr 不會遺失（20 個同時送）", async () => {
    // 兩個 client 連同一個檔案，模擬兩台伺服器
    const other = new TursoKv(createClient({ url }));
    await kv.set("warm", 1);
    await other.get("warm");
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? kv : other).incr("cc")));
    expect(new Set(results).size).toBe(20);
    expect(await kv.get("cc")).toBe(20);
  });

  it("並行 set nx 只有一個搶到", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => kv.set("only", i, { nx: true, ex: 60 })));
    expect(results.filter((r) => r === "OK")).toHaveLength(1);
  });
});

describe("hash", () => {
  it("hset／hget／hmget／hgetall 與 Upstash 回傳格式相同", async () => {
    expect(await kv.hset("h", { a: { x: 1 }, b: 2, c: "0050", d: "1.5", "e.f\"g": "q" })).toBe(5);
    expect(await kv.hset("h", { a: "new", z: 1 })).toBe(1);
    expect(await kv.hget("h", "a")).toBe("new");
    expect(await kv.hget("h", "b")).toBe(2);
    expect(await kv.hget("h", "e.f\"g")).toBe("q");
    expect(await kv.hget("h", "none")).toBeNull();
    expect(await kv.hget("nokey", "a")).toBeNull();
    // hgetall：不是安全整數的數字字串維持字串（1.5）
    expect(await kv.hgetall("h")).toEqual({ a: "new", b: 2, c: "0050", d: "1.5", "e.f\"g": "q", z: 1 });
    // hmget：回物件；全部沒有回 null
    expect(await kv.hmget("h", "b", "none")).toEqual({ b: 2, none: null });
    expect(await kv.hmget("h", "x", "y")).toBeNull();
    expect(await kv.hgetall("nokey")).toBeNull();
  });

  it("hsetnx 原子、hincrby、hdel 刪光就刪鍵", async () => {
    expect(await kv.hsetnx("h", "f", { v: 1 })).toBe(1);
    expect(await kv.hsetnx("h", "f", { v: 2 })).toBe(0);
    expect(await kv.hget("h", "f")).toEqual({ v: 1 });
    const many = await Promise.all(Array.from({ length: 8 }, (_, i) => kv.hsetnx("h2", "only", i)));
    expect(many.filter((x) => x === 1)).toHaveLength(1);

    expect(await kv.hincrby("h", "n", 3)).toBe(3);
    expect(await kv.hincrby("h", "n", -1)).toBe(2);
    expect(await kv.hget("h", "n")).toBe(2);
    expect(await Promise.all(Array.from({ length: 10 }, () => kv.hincrby("h", "m", 1)))).toHaveLength(10);
    expect(await kv.hget("h", "m")).toBe(10);

    expect(await kv.hdel("h", "f", "nope")).toBe(1);
    expect(await kv.hdel("h", "n", "m")).toBe(2);
    expect(await kv.hgetall("h")).toBeNull();
    expect(await kv.getRaw(["h"])).toEqual(new Map());
  });

  it("hash 到期後寫入當成新的；保留既有 TTL", async () => {
    await kv.hset("h", { a: 1 });
    await kv.expire("h", 1);
    await kv.hset("h", { b: 2 });
    expect((await kv.getRaw(["h"])).get("h")?.x).not.toBeNull();
    await client.execute("UPDATE kv SET x = 1 WHERE k = 'h'");
    expect(await kv.hgetall("h")).toBeNull();
    expect(await kv.hset("h", { c: 3 })).toBe(1);
    expect(await kv.hgetall("h")).toEqual({ c: 3 });
    expect((await kv.getRaw(["h"])).get("h")?.x).toBeNull();
  });

  it("型別不符丟 WRONGTYPE", async () => {
    await kv.set("s", "x");
    await expect(kv.hset("s", { a: 1 })).rejects.toBeInstanceOf(WrongTypeError);
    await expect(kv.hget("s", "a")).rejects.toBeInstanceOf(WrongTypeError);
    await kv.hset("h", { a: 1 });
    await expect(kv.get("h")).rejects.toBeInstanceOf(WrongTypeError);
    expect(await kv.mget("h")).toEqual([null]);
  });
});

describe("list／set", () => {
  it("rpush 依序、lrange 索引規則同 Redis、保留 TTL", async () => {
    expect(await kv.rpush("l", { a: 1 }, "2")).toBe(2);
    expect(await kv.rpush("l", JSON.stringify({ b: 2 }))).toBe(3);
    expect(await kv.lrange("l", 0, -1)).toEqual([{ a: 1 }, 2, { b: 2 }]);
    expect(await kv.lrange("l", -2, -1)).toEqual([2, { b: 2 }]);
    expect(await kv.lrange("l", 1, 100)).toEqual([2, { b: 2 }]);
    expect(await kv.lrange("l", 5, 10)).toEqual([]);
    expect(await kv.lrange("none", 0, -1)).toEqual([]);
    const big = Array.from({ length: 130 }, (_, i) => i);
    expect(await kv.rpush("big", ...big)).toBe(130);
    expect(await kv.lrange("big", 0, -1)).toEqual(big);
    await kv.expire("l", 100);
    await kv.rpush("l", "x");
    expect((await kv.getRaw(["l"])).get("l")?.x).not.toBeNull();
  });

  it("redisRange 邊界", () => {
    const a = [0, 1, 2, 3];
    expect(redisRange(a, 0, -1)).toEqual(a);
    expect(redisRange(a, -100, 1)).toEqual([0, 1]);
    expect(redisRange(a, 2, 1)).toEqual([]);
    expect(redisRange(a, 0, -5)).toEqual([]);
    expect(redisRange([], 0, -1)).toEqual([]);
  });

  it("sadd 去重並回傳新增數、smembers", async () => {
    expect(await kv.sadd("s", "a", "b", "a")).toBe(2);
    expect(await kv.sadd("s", "b", "c")).toBe(1);
    expect(((await kv.smembers<string[]>("s")) as string[]).sort()).toEqual(["a", "b", "c"]);
    expect(await kv.smembers("none")).toEqual([]);
  });
});

describe("pipeline", () => {
  it("依序執行、回傳各指令結果、後面看得到前面的寫入", async () => {
    const out = await kv
      .pipeline()
      .set("a", { v: 1 }, { ex: 60 })
      .get("a")
      .incr("c")
      .incr("c")
      .hset("h", { f: 1 })
      .hsetnx("h", "f", 2)
      .hget("h", "f")
      .hmget("h", "f")
      .hincrby("h", "n", 5)
      .hgetall("h")
      .rpush("l", "x", "y")
      .lrange("l", 0, -1)
      .sadd("s", "m")
      .smembers("s")
      .expire("a", 10)
      .del("a")
      .get("a")
      .exec();
    expect(out).toEqual(["OK", { v: 1 }, 1, 2, 1, 0, 1, { f: 1 }, 5, { f: 1, n: 5 }, 2, ["x", "y"], 1, ["m"], 1, 1, null]);
  });

  it("空 pipeline 回空陣列；純讀取 pipeline 可用", async () => {
    expect(await kv.pipeline().exec()).toEqual([]);
    await kv.set("x", 1);
    expect(await kv.pipeline().get("x").get("y").exec()).toEqual([1, null]);
  });

  it("單一指令與 pipeline 都只有一次往返", async () => {
    await kv.set("warm", 1); // 建表
    const ex = vi.spyOn(client, "execute");
    const ba = vi.spyOn(client, "batch");
    await kv.pipeline().get("a").hset("h", { a: 1 }).rpush("l", 1).incr("c").exec();
    expect(ex.mock.calls.length + ba.mock.calls.length).toBe(1);
    ex.mockClear();
    ba.mockClear();
    await kv.hset("h", { b: 2 });
    expect(ex.mock.calls.length + ba.mock.calls.length).toBe(1);
  });
});
