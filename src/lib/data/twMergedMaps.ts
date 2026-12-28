import { cachedWithDegradedPredicate, type DegradedCacheOptions } from "./degradedCache";

/**
 * 上市（TWSE）與上櫃（TPEx）同一類全市場表（本益比、月營收、季 EPS、三大法人、融資融券、重大訊息）合併成一張：
 * 台股代號全國唯一、不會撞號；興櫃只有月營收與季 EPS 有資料（選填）。
 * 原本的 mergeTwMaps（一邊失敗吞成空表、照樣當正常結果快取）已由下面的 cachedTwMergedMap 取代。
 */

/** 上市／上櫃其中一邊抓失敗（或該有資料卻是空表）時，合併表只快取這麼久，盡快重抓補齊。 */
export const TW_MERGED_DEGRADED_TTL_MS = 5 * 60_000;

/**
 * 全市場上市＋上櫃表的唯一快取入口（2026-12-28：12/28 18:24 正式站 2330、5388 的籌碼面寫「查無今日三大法人買賣超資料」，
 * 但證交所 T86 當天已公布。根因：mergeTwMaps 把失敗的一邊吞成空表，缺上市半邊的法人表被 cachedMap 當正常結果快取 1 小時＋SWR 寬限期，
 * 同一天證交所上市清單也抓失敗過（FB66d7da）。同一個缺陷在基本面、營收、EPS、融資、重大訊息 6 個表都有）。
 *
 * 規則：任一邊拋錯 → 降級；`requireBoth`（預設 true）時任一邊空表也算降級（法人、融資、本益比、營收、EPS 每個交易日兩邊都一定有資料；
 * 公布窗口裡一邊先公布時也會是降級＝5 分鐘後重抓，正好補上另一邊）。重大訊息某一邊當天可能真的沒有公告，傳 requireBoth=false。
 * 降級值只存 TW_MERGED_DEGRADED_TTL_MS、沒有寬限期，背景重抓得到降級值時也不覆蓋手上完整的舊表（degradedCache.ts）。
 * 興櫃（fetchEmerging）是選填、不列入降級判斷。
 */
export async function cachedTwMergedMap<V>(
  key: string,
  ttlMs: number,
  fetchers: { twse: () => Promise<Map<string, V>>; tpex: () => Promise<Map<string, V>>; emerging?: () => Promise<Map<string, V>> },
  opts: DegradedCacheOptions & { requireBoth?: boolean } = {}
): Promise<Map<string, V>> {
  const requireBoth = opts.requireBoth ?? true;
  const v = await cachedWithDegradedPredicate<TwMergedValue<V>>(
    // :m1＝存的形狀改成 {entries, degraded}，不可讀到舊的純陣列快取
    `${key}:m1`,
    ttlMs,
    TW_MERGED_DEGRADED_TTL_MS,
    (x) => x.degraded,
    async () => {
      const side = (f: () => Promise<Map<string, V>>) => f().then((m) => ({ m, ok: requireBoth ? m.size > 0 : true }), () => ({ m: new Map<string, V>(), ok: false }));
      const [twse, tpex, emerging] = await Promise.all([
        side(fetchers.twse),
        side(fetchers.tpex),
        fetchers.emerging ? fetchers.emerging().catch(() => new Map<string, V>()) : Promise.resolve(new Map<string, V>()),
      ]);
      const missing = [twse.ok ? null : "上市", tpex.ok ? null : "上櫃"].filter(Boolean);
      if (missing.length) console.warn(`[tw-merged] ${key} ${missing.join("、")}資料缺，合併表只快取 ${TW_MERGED_DEGRADED_TTL_MS / 60_000} 分鐘`);
      return { entries: [...new Map([...twse.m, ...tpex.m, ...emerging])], degraded: missing.length > 0 };
    },
    opts
  );
  return new Map(v.entries);
}

interface TwMergedValue<V> {
  entries: Array<[string, V]>;
  degraded: boolean;
}
