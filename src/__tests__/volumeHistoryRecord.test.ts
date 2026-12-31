import { afterEach, describe, expect, it, vi } from "vitest";
import type { Quote } from "@/lib/data/types";

// 成交量歷史存資料庫（durable，GitHub Actions 與 Vercel 共用）；收盤後才記（開盤前的報價表還是昨天的量）
const store = new Map<string, unknown>();
vi.mock("@/lib/data/durable", () => ({
  readDurable: async (k: string) => store.get(k),
  writeDurable: async (k: string, v: unknown) => void store.set(k, v),
}));
vi.mock("@/lib/data/cache", async (orig) => ({ ...(await orig<typeof import("@/lib/data/cache")>()), peekCached: async () => undefined }));

import { getVolumeHistory, maybeRecordDailyVolumeSnapshot } from "@/lib/data/volumeHistory";

const quotes = new Map<string, Quote>([["2330", { symbol: "2330", volume: 1234 } as Quote]]);
afterEach(() => {
  vi.useRealTimers();
  store.clear();
});

describe("每日成交量快照", () => {
  it("台北開盤前（市場狀態也是休市）不記，收盤後記一次", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-04T00:10:00Z")); // 台北 08:10
    await maybeRecordDailyVolumeSnapshot("TW", quotes);
    expect(store.size).toBe(0);
    vi.setSystemTime(new Date("2027-01-04T06:00:00Z")); // 台北 14:00
    await maybeRecordDailyVolumeSnapshot("TW", quotes);
    const h = await getVolumeHistory("TW");
    expect(h?.lastRecordedDate).toBe("2027-01-04");
    expect(h?.bySymbol["2330"]).toEqual([1234]);
  });
});
