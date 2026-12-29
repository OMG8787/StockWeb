/**
 * 市況（多頭／空頭／盤整）的客觀判斷規則（純邏輯、有測試）。依據權重與相似案例都依市況分開統計，
 * 避免多頭時期學到的「追強勢股有效」套用到空頭。
 *
 * 規則（加權指數日K）：
 * - 多頭：收盤高於 MA60 超過 REGIME_BAND_PCT，且 MA60 比 REGIME_SLOPE_LOOKBACK 個交易日前高。
 * - 空頭：收盤低於 MA60 超過 REGIME_BAND_PCT，且 MA60 比 REGIME_SLOPE_LOOKBACK 個交易日前低。
 * - 其他（在 MA60 上下帶狀區內、或位置與均線方向不一致）：盤整。
 * 門檻是本站自訂，不是權威定義；改了之後舊紀錄的 rg 欄位不會重算（存的是當時判斷）。
 */

export type MarketRegime = "bull" | "bear" | "range";

export const REGIME_LABEL: Record<MarketRegime, string> = { bull: "多頭", bear: "空頭", range: "盤整" };

/** 判斷市況用的長期均線天數。 */
export const REGIME_MA_DAYS = 60;
/** 收盤距 MA60 超過這個百分比才算明確在均線上／下。 */
export const REGIME_BAND_PCT = 2;
/** MA60 的方向：跟幾個交易日前的 MA60 比。 */
export const REGIME_SLOPE_LOOKBACK = 20;

/** 弱市況提示用的回看天數（docs/backtest/2026-10-regime.md 市況定義 A：近 60 個交易日報酬）。 */
export const MARKET_RET_LOOKBACK = 60;

/** 加權指數近 MARKET_RET_LOOKBACK 個交易日報酬（%）；日K不足回 null。門檻見 siteRating.ts WEAK_MARKET_RET60_PCT。 */
export function marketReturnPct(closes: number[], lookback = MARKET_RET_LOOKBACK): number | null {
  const n = closes.length;
  if (n <= lookback || !(closes[n - 1 - lookback] > 0)) return null;
  return (closes[n - 1] / closes[n - 1 - lookback] - 1) * 100;
}

export function classifyRegime(closes: number[]): MarketRegime | null {
  const n = closes.length;
  if (n < REGIME_MA_DAYS + REGIME_SLOPE_LOOKBACK) return null;
  const ma = (end: number) => closes.slice(end - REGIME_MA_DAYS, end).reduce((a, b) => a + b, 0) / REGIME_MA_DAYS;
  const now = ma(n);
  const before = ma(n - REGIME_SLOPE_LOOKBACK);
  const dev = (closes[n - 1] / now - 1) * 100;
  if (dev > REGIME_BAND_PCT && now > before) return "bull";
  if (dev < -REGIME_BAND_PCT && now < before) return "bear";
  return "range";
}

/**
 * 加權收盤是否跌破 n 日均線（推薦名單縮量用，docs/backtest/2026-12-rec-quality.md）；日K不足回 null（fail open：不縮量）。
 * 只用最後一根（含當天）之前的收盤，無前視。
 */
export function closeBelowMa(closes: number[], n: number): boolean | null {
  if (closes.length < n) return null;
  const ma = closes.slice(-n).reduce((a, b) => a + b, 0) / n;
  return closes[closes.length - 1] < ma;
}

/**
 * 市況階段：多頭／空頭／盤整之外再加「崩盤」（加權 20 日跌幅達 CRASH_RET20_PCT，優先於其他三類）。
 * 依市況分開回測用（scripts/backtest/regimeVariants.ts，2026-12-29 使用者：不同市況要有不同邏輯，先保留各版本、依市況分開回測）。
 * 門檻是本站自訂、在看到回測結果之前定下，之後不為了結果調整。
 */
export type MarketPhase = MarketRegime | "crash";

export const PHASE_LABEL: Record<MarketPhase, string> = { ...REGIME_LABEL, crash: "崩盤" };

/** 加權 20 日報酬（%）≤ 這個值算崩盤。 */
export const CRASH_RET20_PCT = -8;

export function classifyPhase(closes: number[]): MarketPhase | null {
  const r20 = marketReturnPct(closes, 20);
  if (r20 != null && r20 <= CRASH_RET20_PCT) return "crash";
  return classifyRegime(closes);
}
