/**
 * 跨指數連動預測的設定（唯一來源；回測腳本與正式站共用）。
 * 資產 key 對應 assets.ts（Yahoo 代號、名稱、是否殖利率都從那裡拿）。
 * 天然氣 2026-12-29 列入（FB2c9b4870）：連續近月換月價差用 linkageForecastCalc.rollAdjusted 剔除換月那兩天的漲跌。
 * 美債 2 年期不列入：Yahoo 沒有 2 年期殖利率指數（2YY=F 期貨 2021-08 才有資料，不夠 2010 起回測）。
 */
export const LINKAGE_ASSETS = [
  "taiex", "spx", "ixic", "sox", "n225", "ks11", "hsi", "sse", "dax",
  "btc", "gold", "silver", "platinum", "brent", "natgas", "copper", "corn", "wheat", "soybean",
  "us10y", "us30y", "dxy", "usdtwd", "usdjpy", "vix",
] as const;
export type LinkageAssetKey = (typeof LINKAGE_ASSETS)[number];

/** 樣本內（找規則）與樣本外（驗證）切點，同 docs/backtest/2026-12-macro-sector.md 的做法 */
export const LK_TRAIN_START = "2010-01-01";
export const LK_TRAIN_END = "2018-12-31";
export const LK_TEST_START = "2019-01-01";

/** 樣本內：Benjamini–Hochberg FDR 5%、命中率比基準高至少 5 個百分點、事件 ≥ 30 次才列候選 */
export const LK_TRAIN_FDR = 0.05;
export const LK_MIN_LIFT = 0.05;
export const LK_MIN_TRAIN_N = 30;
/** 樣本外：同方向、候選之間再做一次 BH（FDR 10%）、命中率比基準高至少 3 個百分點、事件 ≥ 15 次才算「已驗證」 */
export const LK_TEST_FDR = 0.1;
export const LK_MIN_TEST_LIFT = 0.03;
export const LK_MIN_TEST_N = 15;
/** 樣本外每一條自己也要單尾 p ≤ 0.05（BH 之外再加的門檻，避免候選很多時 BH 放進 z 只有 1.4 的規則） */
export const LK_MAX_TEST_P = 0.05;

/**
 * 同源／同步配對（2026-12-26 main 核對要求）：同一市場同一時段、或數值本身就是由對方算出來的資產，
 * 彼此「誰先動」沒有預測意義（例如費半對那斯達克、VIX 由 S&P 500 選擇權算出、日圓占美元指數權重），
 * 不列入預測規則，關係庫標「同源」。另外同日相關 |r| ≥ LK_SYNC_MAX 的配對也自動當同源。
 */
export const LK_SAME_SOURCE_GROUPS: ReadonlyArray<readonly string[]> = [
  ["spx", "ixic", "sox", "vix"],
  ["dxy", "usdjpy"],
  ["hsi", "sse"],
  ["gold", "silver", "platinum"],
  ["corn", "wheat", "soybean"],
  ["us10y", "us30y"],
];
export const LK_SYNC_MAX = 0.8;
export function isSameSource(a: string, b: string, syncCorr: number | null): boolean {
  if (syncCorr != null && Math.abs(syncCorr) >= LK_SYNC_MAX) return true;
  return LK_SAME_SOURCE_GROUPS.some((g) => g.includes(a) && g.includes(b));
}
