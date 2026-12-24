import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore, setStoreForTests } from "@/lib/auth/store";
import { addNotices, listNotices } from "@/lib/strategy/noticeStore";

const a = { userId: "UA", account: "a" };
const b = { userId: "UB", account: "b" };

describe("通知紀錄", () => {
  beforeEach(() => setStoreForTests(new MemoryStore()));
  it("記下帳號、來源、規則；只看得到自己的；可依來源篩選", async () => {
    await addNotices(a, [{ title: "2330", body: "x", source: "策略訊號", rule: "AI 策略" }, { title: "響鈴", source: "亂寫" }, { title: " " }], "電腦");
    await addNotices(b, [{ title: "別人的", source: "鬧鐘" }], "電腦");
    const mine = await listNotices("UA", {});
    expect(mine).toHaveLength(2);
    expect(mine.find((n) => n.title === "2330")).toMatchObject({ account: "a", source: "策略訊號", rule: "AI 策略", device: "電腦" });
    expect(mine.find((n) => n.title === "響鈴")!.source).toBe("其他");
    expect(await listNotices("UA", { source: "策略訊號" })).toHaveLength(1);
  });
  it("格式不對回錯誤", async () => {
    await expect(addNotices(a, "x", "電腦")).rejects.toThrow("陣列");
    await expect(addNotices(a, Array(21).fill({ title: "t" }), "電腦")).rejects.toThrow("最多 20");
  });
});
