import { describe, expect, it, vi } from "vitest";

/** 2026-12-23：今日建議時段切換後第一次要等 AI 41 秒 → 沒有任何版本時先回 placeholder、AI 背景寫。 */
vi.mock("@/lib/data/kv", () => ({ kvEnabled: false, redis: null }));
const { slotCached } = await import("@/lib/ai/slotCache");

const slot = { key: "t1" } as unknown as Parameters<typeof slotCached>[1];
type V = { usedAi: boolean; text: string };

describe("slotCached placeholder", () => {
  it("沒有任何版本：馬上回 placeholder，背景寫好後下一次拿到 AI 版", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const load = vi.fn(async (): Promise<V> => {
      await gate;
      return { usedAi: true, text: "AI" };
    });
    const first = await slotCached<V>("slot-ph-test-a", slot, load, { placeholder: () => ({ usedAi: false, text: "程式版" }) });
    expect(first.text).toBe("程式版");
    release();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    const second = await slotCached<V>("slot-ph-test-a", slot, load, { placeholder: () => ({ usedAi: false, text: "程式版" }) });
    expect(second.text).toBe("AI");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("沒給 placeholder：維持原本行為（現場等）", async () => {
    const v = await slotCached<V>("slot-ph-test-b", slot, async () => ({ usedAi: true, text: "AI" }));
    expect(v.text).toBe("AI");
  });
});
