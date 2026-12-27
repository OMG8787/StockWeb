import { cachedListWithDegradedEmptyTtl } from "@/lib/data/degradedCache";
import { fetchUsCandles } from "@/lib/data/us";
import type { Candle } from "@/lib/data/types";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { classifyRegime, closeBelowMa, marketReturnPct, type MarketRegime } from "./regime";

/** 加權指數在 Yahoo 的代號（marketHistory.ts 也用這個）。 */
export const TAIEX_YAHOO_SYMBOL = "^TWII";
const TAIEX_CANDLES_TTL_MS = 60 * 60_000;
const TAIEX_DEGRADED_TTL_MS = 60_000;

/** 加權指數 6 個月日K（一天一次快取，評等與獎勵計算共用；抓不到回空陣列）。 */
export function getTaiexCandles(): Promise<Candle[]> {
  return cachedListWithDegradedEmptyTtl<Candle>(`learning:taiex:6m:v2:${taipeiDayKey()}`, TAIEX_CANDLES_TTL_MS, TAIEX_DEGRADED_TTL_MS, async () => {
    try {
      return await fetchUsCandles(TAIEX_YAHOO_SYMBOL, "6m");
    } catch {
      return [];
    }
  });
}

/**
 * 加權指數 2 年日K（保守派 AI 模擬組合的 250 日線、20／60 日報酬、期限計數用；一天一次快取，抓不到回空陣列）。
 * 6 個月版（getTaiexCandles）不夠算 250 日線，所以另一個 key。
 */
export function getTaiexCandlesLong(): Promise<Candle[]> {
  return cachedListWithDegradedEmptyTtl<Candle>(`learning:taiex:2y:v1:${taipeiDayKey()}`, TAIEX_CANDLES_TTL_MS, TAIEX_DEGRADED_TTL_MS, async () => {
    try {
      return await fetchUsCandles(TAIEX_YAHOO_SYMBOL, "2y");
    } catch {
      return [];
    }
  });
}

/** 加權指數近 60 個交易日報酬（%，弱市況提示用）；抓不到回 null（fail open，不提示）。 */
export async function getTaiexRet60Pct(): Promise<number | null> {
  const candles = await getTaiexCandles().catch(() => [] as Candle[]);
  return marketReturnPct(candles.map((c) => c.close));
}

/** 目前台股市況（多頭／空頭／盤整）；指數日K抓不到時 null（fail open，不影響評等）。 */
export async function getMarketRegime(): Promise<MarketRegime | null> {
  const candles = await getTaiexCandles().catch(() => [] as Candle[]);
  return classifyRegime(candles.map((c) => c.close));
}

/** 加權指數收盤是否跌破 n 日均線（6 個月日K約 120 根，n 最多 100）；抓不到或日K不足回 null（fail open）。 */
export async function getTaiexBelowMa(n: number): Promise<{ below: boolean; close: number; ma: number } | null> {
  const closes = (await getTaiexCandles().catch(() => [] as Candle[])).map((c) => c.close).filter((c) => c > 0);
  const below = closeBelowMa(closes, n);
  if (below == null) return null;
  return { below, close: closes[closes.length - 1], ma: closes.slice(-n).reduce((a, b) => a + b, 0) / n };
}
