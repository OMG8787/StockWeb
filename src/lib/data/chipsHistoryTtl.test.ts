import { describe, expect, it, vi } from "vitest";

// 12/24 MKT 發現：逐日法人／融資表連「資料日是今天」的初版也快取 7 天
const cached = vi.fn((_k: string, _ttl: number, load: () => Promise<unknown>) => load());
vi.mock("./cache", () => ({
  cached: (k: string, ttl: number, load: () => Promise<unknown>) => cached(k, ttl, load),
  mapWithConcurrency: vi.fn(),
  peekCached: vi.fn(),
  writeCached: vi.fn(),
  fetchWithTimeout: vi.fn(async () => ({ json: async () => ({ stat: "OK", date: "x", data: [] }) })),
}));

import { getTwInstiDayTable } from "./chipsHistory";

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date()).replace(/-/g, "");

describe("逐日法人表快取時間", () => {
  it("資料日是今天：1 小時；已收盤的日子：7 天；key 已升 v2", async () => {
    await getTwInstiDayTable("TWSE", today).catch(() => undefined);
    await getTwInstiDayTable("TWSE", "20261201").catch(() => undefined);
    const calls = cached.mock.calls.map((c) => [c[0], c[1]]);
    expect(calls).toContainEqual([`chips-history:insti:TWSE:${today}:v2`, 60 * 60_000]);
    expect(calls).toContainEqual(["chips-history:insti:TWSE:20261201:v2", 7 * 24 * 60 * 60_000]);
  });
});
