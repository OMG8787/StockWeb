import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Quote } from "@/lib/data/types";

/**
 * 2026-12-28 Muse 回報（FBd9975957…）：5388 09:20 回證交所即時 107.00（09:20:02），09:24 再查卻回
 * Yahoo 延遲價 110.50（09:02:22），報價時間倒退 18 分鐘且沒有任何標示。
 * ① SWR 背景重算拿到延遲備援、舊值卻比較新 → 保留舊值（keepNewerQuote＋cache reconcile）
 * ② 延遲／盤中過時的報價標 stale、資料年齡、交易日是否今天（annotateQuoteFreshness）
 * ③ 成交入口（liveQuoteOnly）不拿 stale 報價成交
 */

const store = new Map<string, unknown>();
vi.mock("@/lib/data/kv", () => ({
  kvEnabled: true,
  redis: {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: unknown) => {
      store.set(k, v);
      return "OK";
    },
    del: async (k: string) => (store.delete(k) ? 1 : 0),
  },
}));

const { cachedWithDegradedNullTtl } = await import("@/lib/data/degradedCache");
const { keepNewerQuote, annotateQuoteFreshness, liveQuoteOnly, QUOTE_STALE_FETCH_AGE_SEC } = await import("@/lib/data/quote");

const MIN = 60_000;
// 2026-12-28（週一，交易日）09:20:30 台北
const T0 = Date.parse("2026-12-28T09:20:30+08:00");

function q(over: Partial<Quote>): Quote {
  return {
    symbol: "5388",
    market: "TW",
    name: "中磊",
    price: 107,
    change: -2.5,
    changePercent: -2.28,
    open: 109,
    high: 110,
    low: 106.5,
    prevClose: 109.5,
    volume: 1000,
    currency: "TWD",
    updatedAt: new Date(T0).toISOString(),
    tradeDate: "2026-12-28",
    tradeTime: "2026-12-28T09:20:02+08:00",
    ...over,
  };
}
const live = q({});
const yahoo = q({ price: 110.5, tradeTime: "2026-12-28T09:02:22+08:00", delayedSource: "yahoo", priceNote: "Yahoo" });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  store.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("① 報價時間不倒退", () => {
  it("keepNewerQuote：延遲價比舊即時價舊 → 留舊值；延遲價比較新 → 採用；官方即時價一律採用", () => {
    expect(keepNewerQuote(yahoo, live)).toBe(live);
    const newerYahoo = { ...yahoo, tradeTime: "2026-12-28T09:21:00+08:00" };
    expect(keepNewerQuote(newerYahoo, live)).toBe(newerYahoo);
    const olderLive = q({ tradeTime: "2026-12-28T09:10:00+08:00" });
    expect(keepNewerQuote(olderLive, live)).toBe(olderLive);
    expect(keepNewerQuote(null, live)).toBeNull();
    expect(keepNewerQuote(yahoo, null)).toBe(yahoo);
    // 開盤前 Yahoo 還停在上一個交易日（Muse 回報 0050 第一次 tradeDate=12-24）：不會贏今天的即時價
    expect(keepNewerQuote({ ...yahoo, tradeDate: "2026-12-24", tradeTime: "2026-12-24T13:30:00+08:00" }, live)).toBe(live);
  });

  it("SWR 背景重算：證交所失敗退到 Yahoo，連查 5 次 tradeTime 都不倒退", async () => {
    const key = "quote-mono-test:5388";
    const opts = { staleWhileRevalidateMs: 5 * MIN, revalidateWaitMs: 2_000, reconcile: keepNewerQuote };
    await cachedWithDegradedNullTtl<Quote>(key, 60_000, 1_000, async () => live, opts);
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(61_000);
      const v = await cachedWithDegradedNullTtl<Quote>(key, 60_000, 1_000, async () => yahoo, opts);
      times.push(Date.parse(v!.tradeTime!));
    }
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    expect(times.at(-1)).toBe(Date.parse(live.tradeTime!));
  });

  it("沒傳 reconcile：行為跟原本一樣（新抓的非 null 值照常蓋掉舊值）", async () => {
    const key = "quote-mono-test:plain";
    const opts = { staleWhileRevalidateMs: 5 * MIN, revalidateWaitMs: 2_000 };
    await cachedWithDegradedNullTtl<Quote>(key, 60_000, 1_000, async () => live, opts);
    await vi.advanceTimersByTimeAsync(61_000);
    const v = await cachedWithDegradedNullTtl<Quote>(key, 60_000, 1_000, async () => yahoo, opts);
    expect(v!.delayedSource).toBe("yahoo");
  });
});

describe("② 新鮮度標示", () => {
  it("延遲備援：stale＝true、附原因與資料年齡（秒）", () => {
    const a = annotateQuoteFreshness(yahoo, new Date(T0));
    expect(a.stale).toBe(true);
    expect(a.staleReason).toContain("延遲");
    expect(a.dataAgeSec).toBe(Math.round((T0 - Date.parse(yahoo.tradeTime!)) / 1000));
    expect(a.tradeDateIsToday).toBe(true);
  });

  it("盤中剛抓到的即時價：stale＝false；同一筆超過門檻沒更新 → stale＝true", () => {
    expect(annotateQuoteFreshness(live, new Date(T0)).stale).toBe(false);
    const later = new Date(T0 + (QUOTE_STALE_FETCH_AGE_SEC + 10) * 1000);
    const a = annotateQuoteFreshness(live, later);
    expect(a.stale).toBe(true);
    expect(a.staleReason).toContain("沒更新成功");
  });

  it("收盤後：舊的抓取時間不標 stale（盤後行為不變）；tradeDate 非今天另外標示", () => {
    const evening = new Date("2026-12-28T20:00:00+08:00");
    expect(annotateQuoteFreshness(live, evening).stale).toBe(false);
    const preOpen = new Date("2026-12-28T08:40:00+08:00");
    const y = annotateQuoteFreshness(q({ tradeDate: "2026-12-24", tradeTime: "2026-12-24T13:30:00+08:00", updatedAt: new Date(preOpen).toISOString() }), preOpen);
    expect(y.tradeDateIsToday).toBe(false);
    expect(y.stale).toBe(false);
  });

  it("不改快取裡的原物件、美股不加標示", () => {
    const a = annotateQuoteFreshness(live, new Date(T0));
    expect(a).not.toBe(live);
    expect("stale" in live).toBe(false);
    const us = { ...live, market: "US" as const };
    expect(annotateQuoteFreshness(us, new Date(T0))).toBe(us);
  });
});

describe("③ 成交入口不拿過時報價", () => {
  it("liveQuoteOnly：stale 或 delayedSource 都當抓不到", () => {
    expect(liveQuoteOnly(annotateQuoteFreshness(live, new Date(T0 + 10 * MIN)))).toBeNull();
    expect(liveQuoteOnly(annotateQuoteFreshness(live, new Date(T0)))).not.toBeNull();
    expect(liveQuoteOnly(yahoo)).toBeNull();
  });
});
