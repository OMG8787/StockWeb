import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-28 Muse 回報（FBd3a9d6…）：開盤 09:21、09:23 GET /api/action-brief 連兩次逾時。
 * ① 名單過期時：有舊名單就最多等 ACTION_LIST_REVALIDATE_WAIT_MS，來不及先回舊版（SWR，同 getActionList 的選項）
 * ② 完全沒有名單要現場算：超過 ACTION_BRIEF_RESPONSE_BUDGET_MS 回 "timeout"（route 轉 503＋中文原因）
 */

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

const { cachedWithDegradedPredicate } = await import("@/lib/data/degradedCache");
const { raceBudget, ACTION_BRIEF_RESPONSE_BUDGET_MS, ACTION_BRIEF_BUSY_MESSAGE } = await import("@/lib/ai/actionBriefBudget");
const { ACTION_LIST_TTL_MS, ACTION_LIST_SWR_MS, ACTION_LIST_REVALIDATE_WAIT_MS, ACTION_BRIEF_QUOTE_WAIT_MS } = await import("@/lib/ai/actionBrief");

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  store.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Layer = { listAt: string; degradedReasons: string[] };
const isDegraded = (l: Layer) => l.degradedReasons.length > 0;
const opts = { staleWhileRevalidateMs: ACTION_LIST_SWR_MS, revalidateWaitMs: ACTION_LIST_REVALIDATE_WAIT_MS };

describe("① 名單過期、重算很慢：先回舊名單", () => {
  it("過期 30 分鐘、重算要 60 秒 → 15 秒後回舊名單（附舊的 listAt），重算在背景完成後下次拿到新名單", async () => {
    const key = "action-list-test:1";
    await cachedWithDegradedPredicate<Layer>(key, ACTION_LIST_TTL_MS, 60_000, isDegraded, async () => ({ listAt: "old", degradedReasons: [] }), opts);
    await vi.advanceTimersByTimeAsync(40 * 60_000);
    const slow = () => new Promise<Layer>((r) => setTimeout(() => r({ listAt: "new", degradedReasons: [] }), 60_000));
    const pending = cachedWithDegradedPredicate<Layer>(key, ACTION_LIST_TTL_MS, 60_000, isDegraded, slow, opts);
    await vi.advanceTimersByTimeAsync(ACTION_LIST_REVALIDATE_WAIT_MS + 10);
    expect((await pending).listAt).toBe("old");
    await vi.advanceTimersByTimeAsync(60_000);
    const next = await cachedWithDegradedPredicate<Layer>(key, ACTION_LIST_TTL_MS, 60_000, isDegraded, slow, opts);
    expect(next.listAt).toBe("new");
  });
});

describe("② 回應總時限", () => {
  it("來得及 → 回結果；來不及 → timeout（route 回 503＋中文原因）", async () => {
    const fast = raceBudget(new Promise((r) => setTimeout(() => r("ok"), 1_000)), ACTION_BRIEF_RESPONSE_BUDGET_MS);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(fast).resolves.toBe("ok");
    const slow = raceBudget(new Promise((r) => setTimeout(() => r("late"), 60_000)), ACTION_BRIEF_RESPONSE_BUDGET_MS);
    await vi.advanceTimersByTimeAsync(ACTION_BRIEF_RESPONSE_BUDGET_MS + 1);
    await expect(slow).resolves.toBe("timeout");
    expect(ACTION_BRIEF_RESPONSE_BUDGET_MS).toBeLessThan(30_000);
    expect(ACTION_BRIEF_BUSY_MESSAGE).toMatch(/重新計算/);
    await vi.advanceTimersByTimeAsync(60_000);
  });

  it("名單等待＋現價等待在總時限內", () => {
    expect(ACTION_LIST_REVALIDATE_WAIT_MS + ACTION_BRIEF_QUOTE_WAIT_MS).toBeLessThan(ACTION_BRIEF_RESPONSE_BUDGET_MS);
  });
});
