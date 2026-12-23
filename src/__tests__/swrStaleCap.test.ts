import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-23 盤中即時性量測抓到的兩個快取問題（cache.ts）：
 * ① 收盤後寫入的即時報價寬限期 3 天，隔天盤中（寬限期應只有 5 分鐘）照樣被當舊值回 → 讀取時改用 min(寫入時寬限期, 過期＋現在寬限期)。
 * ② 某台 instance 重抓失敗時一直回自己的舊值，即使共用快取（Redis）已有別台寫入的新值 → 失敗時改用較新的共用值。
 */

// 假的共用快取：只實作 cache.ts 用到的 get／set／del。
const store = new Map<string, unknown>();
vi.mock("@/lib/data/kv", () => ({
  kvEnabled: true,
  redis: {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: unknown, opts?: { nx?: boolean }) => {
      if (opts?.nx && store.has(k)) return null;
      store.set(k, v);
      return "OK";
    },
    del: async (k: string) => (store.delete(k) ? 1 : 0),
  },
}));

const { cachedWithDegradedNullTtl } = await import("@/lib/data/degradedCache");

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
let seq = 0;
const nextKey = () => `swr-cap-test:${++seq}`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  store.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("① 寬限期以讀取當下的規則為準", () => {
  it("寫入時寬限 3 天、讀取時寬限 5 分鐘：過期 10 分鐘的舊值不再回，改同步重抓", async () => {
    const key = nextKey();
    await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 1, { staleWhileRevalidateMs: 3 * DAY });
    await vi.advanceTimersByTimeAsync(10 * MIN);
    const load = vi.fn(async () => 2);
    const v = await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, load, { staleWhileRevalidateMs: 5 * MIN, revalidateWaitMs: 0 });
    expect(v).toBe(2);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("寬限期固定（寫入與讀取都 5 分鐘）：過期 2 分鐘仍先回舊值、背景重抓（行為不變）", async () => {
    const key = nextKey();
    await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 1, { staleWhileRevalidateMs: 5 * MIN });
    await vi.advanceTimersByTimeAsync(2 * MIN);
    const v = await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 2, { staleWhileRevalidateMs: 5 * MIN, revalidateWaitMs: 0 });
    expect(v).toBe(1);
  });
});

describe("② 重抓失敗時改用共用快取裡較新的值", () => {
  it("本機舊值 1、別台已把 2 寫進 Redis（也過期了）、本機重抓失敗 → 回 2，不是 1", async () => {
    const key = nextKey();
    const opts = { staleWhileRevalidateMs: 5 * MIN, revalidateWaitMs: 1_500 };
    await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 1, opts);
    await vi.advanceTimersByTimeAsync(30_000);
    // 模擬別台 instance：Redis 裡換成較新的值（比本機的過期時間晚 30 秒，現在也已過期）
    const now = Date.now();
    store.set(key, { v: 2, e: now - 1_000, w: now - 26_000, s: now - 1_000 + 5 * MIN });
    const v = await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => null, opts);
    expect(v).toBe(2);
  });

  it("Redis 裡的值沒有比較新 → 照舊回本機舊值", async () => {
    const key = nextKey();
    const opts = { staleWhileRevalidateMs: 5 * MIN, revalidateWaitMs: 1_500 };
    await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 1, opts);
    await vi.advanceTimersByTimeAsync(30_000);
    const v = await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => null, opts);
    expect(v).toBe(1);
  });
});
