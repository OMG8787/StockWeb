import { describe, expect, it } from "vitest";
import { dayDataTtl } from "./marketHistory";

// 2026-12-23 三大法人合計：當天 15 時後抓到初版 −32.0 億被快取 7 天，證交所隔天為 −49.49 億
describe("dayDataTtl：當天資料不可當定稿長快取", () => {
  it("資料日是今天 → 1 小時", () => {
    expect(dayDataTtl("2026-12-23", "2026-12-23")).toBe(60 * 60_000);
  });
  it("之前的交易日 → 7 天", () => {
    expect(dayDataTtl("2026-12-22", "2026-12-23")).toBe(7 * 24 * 60 * 60_000);
  });
});
