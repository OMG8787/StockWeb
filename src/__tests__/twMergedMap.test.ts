/**
 * cachedTwMergedMap（twMergedMaps.ts）：上市或上櫃一邊抓失敗／空表時只快取 5 分鐘、恢復後補齊；正常時照原本 TTL。
 * 2026-12-28 根因：缺上市半邊的法人表被當正常結果快取 1 小時，2330 籌碼面寫「查無今日三大法人買賣超資料」。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cachedTwMergedMap, TW_MERGED_DEGRADED_TTL_MS } from "@/lib/data/twMergedMaps";

const HOUR = 60 * 60_000;
let n = 0;
const key = () => `test:tw-merged:${++n}`;
const map = (...ks: string[]) => new Map(ks.map((k) => [k, { v: k }]));

describe("cachedTwMergedMap", () => {
  afterEach(() => vi.useRealTimers());

  it("兩邊都有：合併、照正常 TTL 快取（不重抓）", async () => {
    const k = key();
    const twse = vi.fn(async () => map("2330"));
    const tpex = vi.fn(async () => map("5388"));
    const a = await cachedTwMergedMap(k, HOUR, { twse, tpex });
    expect([...a.keys()].sort()).toEqual(["2330", "5388"]);
    await cachedTwMergedMap(k, HOUR, { twse, tpex });
    expect(twse).toHaveBeenCalledTimes(1);
  });

  it("上市拋錯：先回上櫃那半，5 分鐘後重抓補齊", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const k = key();
    let fail = true;
    const twse = vi.fn(async () => {
      if (fail) throw new Error("timeout");
      return map("2330");
    });
    const tpex = vi.fn(async () => map("5388"));
    const a = await cachedTwMergedMap(k, HOUR, { twse, tpex });
    expect(a.has("2330")).toBe(false);
    fail = false;
    vi.setSystemTime(Date.now() + TW_MERGED_DEGRADED_TTL_MS - 10_000);
    expect((await cachedTwMergedMap(k, HOUR, { twse, tpex })).has("2330")).toBe(false);
    vi.setSystemTime(Date.now() + 20_000);
    expect((await cachedTwMergedMap(k, HOUR, { twse, tpex })).has("2330")).toBe(true);
    expect(twse).toHaveBeenCalledTimes(2);
  });

  it("上市回空表也算缺（requireBoth 預設）；重大訊息 requireBoth=false 時空表正常快取", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const k1 = key();
    const empty = vi.fn(async () => new Map<string, { v: string }>());
    const tpex = async () => map("5388");
    await cachedTwMergedMap(k1, HOUR, { twse: empty, tpex });
    vi.setSystemTime(Date.now() + TW_MERGED_DEGRADED_TTL_MS + 1000);
    await cachedTwMergedMap(k1, HOUR, { twse: empty, tpex });
    expect(empty).toHaveBeenCalledTimes(2);

    const k2 = key();
    const empty2 = vi.fn(async () => new Map<string, { v: string }>());
    await cachedTwMergedMap(k2, HOUR, { twse: empty2, tpex }, { requireBoth: false });
    vi.setSystemTime(Date.now() + TW_MERGED_DEGRADED_TTL_MS + 1000);
    await cachedTwMergedMap(k2, HOUR, { twse: empty2, tpex }, { requireBoth: false });
    expect(empty2).toHaveBeenCalledTimes(1);
  });

  it("開寬限期（正式站 6 個表都開）時：缺半邊的表 5 分鐘後就重抓，不會回舊的缺表", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const k = key();
    let fail = true;
    const twse = vi.fn(async () => {
      if (fail) throw new Error("timeout");
      return map("2330");
    });
    const opts = { staleWhileRevalidateMs: 6 * HOUR, revalidateWaitMs: 4000 };
    expect((await cachedTwMergedMap(k, HOUR, { twse, tpex: async () => map("5388") }, opts)).has("2330")).toBe(false);
    fail = false;
    vi.setSystemTime(Date.now() + TW_MERGED_DEGRADED_TTL_MS + 1000);
    expect((await cachedTwMergedMap(k, HOUR, { twse, tpex: async () => map("5388") }, opts)).has("2330")).toBe(true);
  });

  it("興櫃失敗不算降級", async () => {
    const k = key();
    const twse = vi.fn(async () => map("2330"));
    const r = await cachedTwMergedMap(k, HOUR, { twse, tpex: async () => map("5388"), emerging: async () => { throw new Error("x"); } });
    expect(r.size).toBe(2);
  });
});
