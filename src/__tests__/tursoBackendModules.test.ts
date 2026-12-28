import { describe, expect, it, vi } from "vitest";

// 實際模組在 Turso 後端（本機 file: 資料庫＋RuntimeKv 快取層，跟正式站 kv.ts 的組法相同）下能正常運作。
const env = vi.hoisted(() => ({ url: "" }));
vi.mock("@/lib/data/kv", async () => {
  const { createClient } = await import("@libsql/client");
  const { TursoKv } = await import("@/lib/data/tursoKv");
  const { RoutedKv } = await import("@/lib/data/routedKv");
  const { RuntimeKv } = await import("@/lib/data/runtimeKv");
  const { mkdtempSync: mk } = await import("node:fs");
  const p = await import("node:path");
  const o = await import("node:os");
  env.url = `file:${p.join(mk(p.join(o.tmpdir(), "turso-mod-")), "kv.db").replace(/\\/g, "/")}`;
  const turso = new TursoKv(createClient({ url: env.url }));
  return { kvEnabled: true, kvBackend: "turso", redis: new RoutedKv(turso, new RuntimeKv()) };
});

vi.mock("@/lib/ai/stockRating", () => ({ getStockRating: async () => null }));

const { redis } = await import("@/lib/data/kv");
const { createClient } = await import("@libsql/client");
const { cacheTierOf, CACHE_ONLY_PREFIXES } = await import("@/lib/data/kvRouting");
const { savePrediction, listPredictions } = await import("@/lib/predictions/ledger");
const { readSimState, writeSimState, acquireSimLock, releaseSimLock } = await import("@/lib/simPortfolio/store");
const { recordActionListChange, readActionListLog } = await import("@/lib/ai/actionListLog");
const { RedisTableStore } = await import("@/lib/auth/redisStore");
const { MemoryStore, StoreUnavailableError, TABLE_KEYS } = await import("@/lib/auth/store");

/** 直接看 Turso 檔案裡有哪些鍵（確認分流） */
async function tursoKeys(): Promise<string[]> {
  const c = createClient({ url: env.url });
  const r = await c.execute("SELECT k FROM kv ORDER BY k");
  return r.rows.map((x) => String(x.k));
}

describe("Turso 後端下的實際模組", () => {
  it("預測帳本：一次寫入不可覆蓋、列表讀得回來", async () => {
    const p = {
      id: "m1",
      source: "muse" as const,
      kind: "stock" as const,
      date: "2026-12-28",
      createdAt: "2026-12-28T01:00:00Z",
      target: "2330",
      targetName: "台積電",
      expect: "up",
      horizon: 5,
      baseDate: "2026-12-28",
      expectedMove: 3,
      basis: "測試",
      hitRate: null,
      baseRate: null,
      sampleSize: null,
    };
    expect(await savePrediction(p)).toBe(true);
    expect(await savePrediction({ ...p, basis: "改過" })).toBe(false);
    const rows = await listPredictions({ from: "2026-12-01", to: "2026-12-31" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "m1", target: "2330", basis: "測試", expectedMove: 3, score: null });
    expect(await tursoKeys()).toEqual(expect.arrayContaining(["pred:v1:dates", "pred:v1:items:muse:2026-12-28", "pred:v1:open"]));
  });

  it("模擬組合：狀態讀寫、執行鎖只有一個搶到", async () => {
    const state = { cash: 1_000_000, positions: [{ symbol: "2330", shares: 1000 }], doneSlots: ["2026-12-28|0930"] } as never;
    await writeSimState(state, "conservative");
    expect(await readSimState("conservative")).toEqual(state);
    expect(await readSimState("aggressive")).toBeNull();
    const got = await Promise.all([acquireSimLock(), acquireSimLock(), acquireSimLock()]);
    expect(got.filter(Boolean)).toHaveLength(1);
    await releaseSimLock();
    expect(await acquireSimLock()).toBe(true);
  });

  it("AI 建議清單紀錄：list／hash 指令與 pipeline", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-28T02:00:00Z"));
    try {
      const pick = (symbol: string, name: string) => ({ symbol, name, label: "建議買進", confidence: "中", plan: "", reason: "", price: 100 });
      expect(await recordActionListChange({ picks: [pick("6278", "台表科"), pick("2542", "興富發")], mode: "today", now: new Date("2026-12-28T02:00:00Z") })).toBe(2);
      expect(await recordActionListChange({ picks: [pick("2542", "興富發")], mode: "today", now: new Date("2026-12-28T03:00:00Z") })).toBe(1);
      const log = await readActionListLog();
      expect(log.length).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("帳號資料表（RedisTableStore）在 Turso 上跟 MemoryStore 行為一致", async () => {
    const mem = new MemoryStore();
    const tur = new RedisTableStore(redis as never, TABLE_KEYS, (m) => new StoreUnavailableError(m, true));
    const batches = [
      [{ op: "append", table: "Users", row: { UserId: "U1", Account: "amy", Name: "艾咪" } }],
      [{ op: "append", table: "Users", row: { UserId: "U2", Account: "bob", Name: "鮑伯" } }],
      [{ op: "update", table: "Users", key: "U2", patch: { Name: "鮑伯二世" } }],
      [{ op: "update", table: "Users", key: "NOPE", patch: { Name: "x" } }],
      [{ op: "upsert", table: "Users", rows: [{ UserId: "U3", Account: "cat", Name: "凱特" }, { UserId: "U1", Account: "amy", Name: "艾咪改" }] }],
      [{ op: "delete", table: "Users", key: "U2" }],
      [{ op: "read", table: "Users" }],
    ] as const;
    for (const ops of batches) {
      const a = await mem.batch(ops as never);
      await new Promise((r) => setTimeout(r, 5));
      const b = await tur.batch(ops as never);
      expect(b).toEqual(a);
    }
  });

  it("分流：快取鍵不寫 Turso；通用快取層是 RuntimeKv", async () => {
    await redis!.set(`${CACHE_ONLY_PREFIXES[0]}Users`, { rows: [] }, { px: 2000 });
    expect(await redis!.get(`${CACHE_ONLY_PREFIXES[0]}Users`)).toEqual({ rows: [] });
    const keys = await tursoKeys();
    expect(keys.some((k) => k.startsWith(CACHE_ONLY_PREFIXES[0]))).toBe(false);
    expect(cacheTierOf(redis)).not.toBe(redis);
    // 混合 pipeline：順序與回傳值正確
    const out = await redis!.pipeline().set("route:a", 1).set(`${CACHE_ONLY_PREFIXES[1]}x`, 2).get("route:a").get(`${CACHE_ONLY_PREFIXES[1]}x`).del("route:a", `${CACHE_ONLY_PREFIXES[1]}x`).get("route:a").exec();
    expect(out).toEqual(["OK", "OK", 1, 2, 1, null]);
  });

  it("沒設 Turso 時（一般 redis 物件）cacheTierOf 回原物件，cache.ts 行為不變", async () => {
    const { RuntimeKv } = await import("@/lib/data/runtimeKv");
    const plain = new RuntimeKv();
    expect(cacheTierOf(plain)).toBe(plain);
    expect(cacheTierOf(null)).toBeNull();
  });
});
