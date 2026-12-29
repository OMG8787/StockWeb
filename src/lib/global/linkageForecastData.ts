import { mapWithConcurrency } from "@/lib/data/cache";
import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import { ASSET_BY_KEY } from "./assets";
import { LINKAGE_ASSETS } from "./linkageForecastConfig";
import { completedSeries, type Series } from "./linkageForecastCalc";
import { fetchHistory } from "./markets";

/**
 * 連動預測用的已收盤序列（唯一來源：每日預測／計分與畫面／API 都走這裡）。
 * 2026-12-29 FB2c9b4870：畫面原本用全球市場頁的一年走勢快取（新鮮 2 小時、舊值最多再留 12 小時），
 * 日 K 缺漏的結果也被當正常值留住 → 黃金、布蘭特、銅、日經、KOSPI 的資料日期落後。
 * 現在另用短快取，任何資產落後或抓不到時只留 5 分鐘。
 */
const SERIES_TTL_MS = 15 * 60_000;
const SERIES_DEGRADED_TTL_MS = 5 * 60_000;

export async function loadLinkageSeries(keys: string[], now: number): Promise<Record<string, Series>> {
  const rows = await mapWithConcurrency(keys, 4, async (k) => {
    const a = ASSET_BY_KEY.get(k);
    if (!a) return null;
    try {
      const h = await fetchHistory(a.symbol, "6mo", false);
      return [k, completedSeries(k, { dates: h.dates, closes: h.closes }, now)] as const;
    } catch {
      return null;
    }
  });
  return Object.fromEntries(rows.filter((x): x is readonly [string, Series] => !!x));
}

/** 正常情況下最後一根已收盤應該是哪一天：台北今天之前最近的平日（比特幣天天交易，＝UTC 昨天）。各市場休市日不另外判斷 */
export function expectedLastDate(key: string, now: number): string {
  const crypto = key === "btc";
  const d = new Date(crypto ? now : now + 8 * 3_600_000);
  do d.setUTCDate(d.getUTCDate() - 1);
  while (!crypto && (d.getUTCDay() === 0 || d.getUTCDay() === 6));
  return d.toISOString().slice(0, 10);
}

export interface LaggingAsset {
  key: string;
  name: string;
  lastDate: string;
  expectedDate: string;
}

export function laggingAssets(series: Record<string, Series>, now: number): LaggingAsset[] {
  return LINKAGE_ASSETS.flatMap((k) => {
    const lastDate = series[k]?.dates.at(-1);
    const expectedDate = expectedLastDate(k, now);
    return lastDate && lastDate < expectedDate ? [{ key: k, name: ASSET_BY_KEY.get(k)!.name, lastDate, expectedDate }] : [];
  });
}

export function getLinkageSeries(now = Date.now()): Promise<Record<string, Series>> {
  return cachedWithDegradedPredicate(
    "linkage:series:v1",
    SERIES_TTL_MS,
    SERIES_DEGRADED_TTL_MS,
    (v) => LINKAGE_ASSETS.some((k) => !v[k]) || laggingAssets(v, now).length > 0,
    () => loadLinkageSeries([...LINKAGE_ASSETS], now),
  );
}
