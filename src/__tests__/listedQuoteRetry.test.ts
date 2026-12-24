import { describe, expect, it, vi } from "vitest";
import { LISTED_RETRY_DEADLINE_MS, retryListedOnce } from "@/lib/data/quote";

describe("已知上市櫃股票報價：MIS 偶發失敗再試一次", () => {
  it("第一次逾時／斷線、第二次成功 → 回第二次的結果", async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce("ok");
    await expect(retryListedOnce(run)).resolves.toBe("ok");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("第一次就耗掉太久（超過期限）→ 不再重試，免得超過 9 秒總時限", async () => {
    let t = 0;
    const run = vi.fn(async () => {
      t += LISTED_RETRY_DEADLINE_MS + 1;
      throw new Error("slow");
    });
    await expect(retryListedOnce(run, () => t)).rejects.toThrow("slow");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
