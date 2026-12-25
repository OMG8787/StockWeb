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

describe("③ 上一個交易時段的舊值不當可回的舊值（staleFloorMs＝最近一次開盤）", () => {
  it("前一晚寫入、今天開盤後才過期以外的值：收盤後讀取不回昨天的價，改同步重抓", async () => {
    const key = nextKey();
    await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 11800, { staleWhileRevalidateMs: 3 * DAY });
    await vi.advanceTimersByTimeAsync(12 * 60 * MIN); // 隔天
    const floor = Date.now() - 8 * 60 * MIN; // 今天開盤在 8 小時前，舊值在那之前就過期
    const load = vi.fn(async () => 10620);
    const v = await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, load, { staleWhileRevalidateMs: 3 * DAY, revalidateWaitMs: 0, staleFloorMs: floor });
    expect(v).toBe(10620);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("同一個交易時段收盤後寫入的值（週末讀）：照樣先回舊值、背景更新", async () => {
    const key = nextKey();
    const floor = Date.now() - 5 * 60 * MIN; // 開盤在寫入之前
    await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 1, { staleWhileRevalidateMs: 3 * DAY });
    await vi.advanceTimersByTimeAsync(DAY);
    const v = await cachedWithDegradedNullTtl<number>(key, 25_000, 1_000, async () => 2, { staleWhileRevalidateMs: 3 * DAY, revalidateWaitMs: 0, staleFloorMs: floor });
    expect(v).toBe(1);
  });
});

describe("lastSessionOpenMs：最近一次開盤時間", async () => {
  const { lastSessionOpenMs } = await import("@/lib/marketStatus");
  it("台股：平日盤後＝今天 09:00；平日開盤前＝前一個交易日；週六＝週五（跳過休市日）", () => {
    expect(new Date(lastSessionOpenMs("TW", new Date("2026-12-23T08:56:00Z"))).toISOString()).toBe("2026-12-23T01:00:00.000Z");
    expect(new Date(lastSessionOpenMs("TW", new Date("2026-12-23T00:30:00Z"))).toISOString()).toBe("2026-12-22T01:00:00.000Z");
    expect(new Date(lastSessionOpenMs("TW", new Date("2026-12-21T00:30:00Z"))).toISOString()).toBe("2026-12-18T01:00:00.000Z");
    // 12/26（六）往回：12/25 行憲紀念日休市，所以是 12/24
    expect(new Date(lastSessionOpenMs("TW", new Date("2026-12-26T04:00:00Z"))).toISOString()).toBe("2026-12-24T01:00:00.000Z");
  });
  it("美股：用紐約時間 09:30", () => {
    expect(new Date(lastSessionOpenMs("US", new Date("2026-12-23T21:30:00Z"))).toISOString()).toBe("2026-12-23T14:30:00.000Z");
  });
});
