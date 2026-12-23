import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 2026-12-23：上游回應卡住（標頭到了、內容不來）時，單檔報價要在總時限內回 null，不能一路等到 Vercel 504。 */
vi.mock("@/lib/data/kv", () => ({ kvEnabled: false, redis: null }));
vi.mock("@/lib/data/us", () => ({ fetchUsQuote: () => new Promise(() => undefined) }));

const { getQuote, QUOTE_LOAD_BUDGET_MS } = await import("@/lib/data/quote");

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("單檔報價總時限", () => {
  it("上游永遠不回：總時限一到就回 null（資料暫缺）", async () => {
    let settled: unknown = "pending";
    const p = getQuote("ZZZQ", "US").then((v) => (settled = v));
    await vi.advanceTimersByTimeAsync(QUOTE_LOAD_BUDGET_MS - 100);
    expect(settled).toBe("pending");
    await vi.advanceTimersByTimeAsync(200);
    await p;
    expect(settled).toBeNull();
  });
});
