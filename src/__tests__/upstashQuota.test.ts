import { describe, expect, it, vi } from "vitest";

/**
 * 2026-12-27 Upstash 免費額度超標（指令 70 萬／50 萬、傳輸 8／10 GB）的減量措施：
 * ① 大的快取值 gzip 後才存 Redis，讀取自動解開，舊格式照常讀得到。
 * ② 報價類收盤後／週末 TTL 拉長到 10 分鐘，快開盤時不拉長。
 */

const store = new Map<string, unknown>();
vi.mock("@/lib/data/kv", () => ({
  kvEnabled: true,
  redis: {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: unknown) => {
      store.set(k, v);
      return "OK";
    },
    del: async (k: string) => (store.delete(k) ? 1 : 0),
  },
}));

const { cached, packEnvelope, unpackEnvelope } = await import("@/lib/data/cache");
const { sessionAwareQuoteTtl, OFF_SESSION_QUOTE_TTL_MS } = await import("@/lib/data/swrPolicy");

const big = Array.from({ length: 3000 }, (_, i) => ({ symbol: String(1000 + i), name: "測試股", price: 100 + i, changePercent: 1.23 }));

describe("快取壓縮", () => {
  it("小的值原樣存、大的值壓縮，解開後逐值相同", () => {
    const small = { v: [1, 2, 3], e: 123 };
    expect(packEnvelope(small)).toEqual(small);
    const env = { v: big, e: 456, w: 1, s: 789 };
    const packed = packEnvelope(env) as { z: string };
    expect(typeof packed.z).toBe("string");
    expect(packed.z.length).toBeLessThan(JSON.stringify(env).length / 3);
    expect(unpackEnvelope(packed)).toEqual(env);
    expect(unpackEnvelope(small)).toEqual(small);
    expect(unpackEnvelope({ z: "壞掉" })).toBeNull();
  });

  it("cached() 寫入壓縮值、另一個 instance（清掉記憶體後）讀回同一份", async () => {
    const key = "quota-test:big";
    const first = await cached(key, 60_000, async () => big);
    expect(first).toEqual(big);
    const raw = store.get(key) as { z?: string };
    expect(typeof raw.z).toBe("string");
    // 模擬別台 instance：直接從 Redis 讀（記憶體 key 不同，用 peek 的同一條路）
    const { peekCached } = await import("@/lib/data/cache");
    store.set("quota-test:copy", raw);
    expect(await peekCached("quota-test:copy")).toEqual(big);
  });
});

describe("報價收盤後 TTL", () => {
  // 台北時間 = UTC+8
  const tpe = (iso: string) => new Date(`${iso}+08:00`);
  it("台股盤中維持短 TTL、收盤後拉長、快開盤時不拉長", () => {
    expect(sessionAwareQuoteTtl("TW", 25_000, tpe("2026-12-28T10:00:00"))).toBe(25_000);
    expect(sessionAwareQuoteTtl("TW", 25_000, tpe("2026-12-28T16:00:00"))).toBe(OFF_SESSION_QUOTE_TTL_MS);
    expect(sessionAwareQuoteTtl("TW", 25_000, tpe("2026-12-27T11:00:00"))).toBe(OFF_SESSION_QUOTE_TTL_MS); // 週日
    expect(sessionAwareQuoteTtl("TW", 25_000, tpe("2026-12-28T08:25:00"))).toBe(25_000); // 08:30 開始即時時段
  });
  it("美股依美股時段", () => {
    expect(sessionAwareQuoteTtl("US", 120_000, tpe("2026-12-28T23:00:00"))).toBe(120_000); // 美東 10:00
    expect(sessionAwareQuoteTtl("US", 120_000, tpe("2026-12-28T12:00:00"))).toBe(OFF_SESSION_QUOTE_TTL_MS);
  });
});
