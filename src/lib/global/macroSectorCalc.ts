import type { DriverDef } from "./macroSectorConfig";

/**
 * 驅動因子訊號的純計算（回測 scripts/backtest/macroSector/analyze.ts 與正式站 macroSector.ts 共用，不可各寫一份）。
 * 序列一律由舊到新：[日期 YYYY-MM-DD, 數值][]。
 */
export type Series = Array<[string, number]>;

/** 月／週資料轉換：週＝較 4 週前％；momChange＝較前期差；yoyChange＝年增率較前期變化（百分點） */
export function transformLowFreq(d: Pick<DriverDef, "freq" | "monthly">, raw: Series): Series {
  const out: Series = [];
  if (d.freq === "W") {
    for (let i = 4; i < raw.length; i++) if (raw[i - 4][1]) out.push([raw[i][0], (raw[i][1] / raw[i - 4][1] - 1) * 100]);
    return out;
  }
  if (d.monthly === "momChange") {
    for (let i = 1; i < raw.length; i++) out.push([raw[i][0], raw[i][1] - raw[i - 1][1]]);
    return out;
  }
  const yoy: Series = [];
  for (let i = 12; i < raw.length; i++) if (raw[i - 12][1]) yoy.push([raw[i][0], (raw[i][1] / raw[i - 12][1] - 1) * 100]);
  for (let i = 1; i < yoy.length; i++) out.push([yoy[i][0], yoy[i][1] - yoy[i - 1][1]]);
  return out;
}

/** 日資料的變化：ret＝％；diff＝差值 */
export const dailyChange = (kind: DriverDef["kind"], now: number, then: number): number | null =>
  kind === "ret" ? (then ? (now / then - 1) * 100 : null) : now - then;

/** 依門檻分類：≥high＝大漲、≤low＝大跌、其餘＝正常 */
export const classify = (v: number, t: { low: number; high: number }): "up" | "down" | null => (v >= t.high ? "up" : v <= t.low ? "down" : null);
