import { cachedListWithDegradedEmptyTtl } from "@/lib/data/degradedCache";
import { fetchUsCandles } from "@/lib/data/us";
import { getIndices } from "@/lib/data/marketIndices";
import type { Candle } from "@/lib/data/types";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { getMarketStatus } from "@/lib/marketStatus";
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

/** 大盤閘門的指數狀態：close＝最近一筆（盤中＝即時指數），asOf＝盤中即時值的台北時間（HH:MM；日K定案收盤時沒有）。 */
export interface TaiexMaTrend {
  below: boolean;
  close: number;
  ma: number;
  asOf?: string;
}

/**
 * 加權指數是否跌破 n 日均線（6 個月日K約 120 根，n 最多 100）；抓不到或日K不足回 null（fail open）。
 * 盤中（最後一根日K是今天）改用 getIndices() 的即時指數當最後一筆，並附 asOf：日K快取 1 小時，
 * 原本文字寫的是快取當下的指數（2026-12-28 Muse FBf67aaf：閘門寫 37,381、/api/indices 同時是 37,778），
 * 現在跟 /api/indices 同一來源（60 秒快取）。即時指數抓不到時沿用日K那根。
 */
export async function getTaiexBelowMa(n: number): Promise<TaiexMaTrend | null> {
  const candles = (await getTaiexCandles().catch(() => [] as Candle[])).filter((c) => c.close > 0);
  const closes = candles.map((c) => c.close);
  let asOf: string | undefined;
  const last = candles[candles.length - 1];
  if (last && last.time.slice(0, 10) === taipeiDayKey()) {
    const live = (await getIndices().catch(() => [])).find((q) => q.symbol === "TAIEX");
    if (live && live.price > 0) {
      closes[closes.length - 1] = live.price;
      // 收盤後即時值就是今日收盤，不標「盤中」（2026-12-28 Austin：16:56 仍寫「盤中 16:56」）
      if (getMarketStatus("TW") === "open") asOf = new Date().toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false });
    }
  }
  const below = closeBelowMa(closes, n);
  if (below == null) return null;
  return { below, close: closes[closes.length - 1], ma: closes.slice(-n).reduce((a, b) => a + b, 0) / n, ...(asOf ? { asOf } : {}) };
}
