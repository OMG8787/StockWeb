/**
 * 相對輪動圖（RRG, Relative Rotation Graph）的 RS-Ratio／RS-Momentum 計算（純函式）。
 *
 * JdK RS-Ratio／RS-Momentum 是 Julius de Kempenaer 的專有指標，官方正規化公式從未公開
 * （見 https://quantdata.uk/research/relative-rotation-graph 「The official JdK normalization has
 * never been published, so every free implementation is an approximation」意思：官方正規化公式沒有公開，
 * 所有免費實作都是近似）。這裡採用同一頁公開的「相對強度取對數＋滾動 z 分數再置中於 100」近似，改用週資料：
 *
 *   RS_t        = 100 × ln(類股指數_t ÷ 加權指數_t)
 *   RS-Ratio_t  = 100 + z(RS, 最近 RRG_WINDOW 週)
 *   RS-Mom_t    = 100 + z(ΔRS-Ratio, 最近 RRG_WINDOW 週)，ΔRS-Ratio_t = RS-Ratio_t − RS-Ratio_{t−1}
 *   z(x, n)     = (x_t − 最近 n 筆平均) ÷ 最近 n 筆標準差（母體標準差；標準差為 0（< 1e-9）時 z＝0）
 *
 * 跟原頁差異：原頁用日資料、z 視窗 10 日並再做 3 期平均；這裡用週收盤（RRG 慣用週線，雜訊較少），
 * 不另做平均。四象限：RS-Ratio ≥ 100 且 RS-Mom ≥ 100＝領先；RS-Ratio ≥ 100 且 RS-Mom < 100＝轉弱；
 * 兩者皆 < 100＝落後；RS-Ratio < 100 且 RS-Mom ≥ 100＝改善。
 */

export const RRG_WINDOW = 10;
/** 畫面尾跡長度（含最新一週） */
export const RRG_TAIL = 6;
/** 算出 RRG_TAIL 個點最少要幾週資料：RS 要 WINDOW 筆才有第一個 Ratio，Δ 再少 1 筆，Momentum 再要 WINDOW 筆 */
export const RRG_MIN_WEEKS = RRG_WINDOW * 2 + RRG_TAIL - 1;

export type RrgQuadrant = "leading" | "weakening" | "lagging" | "improving";

export const RRG_QUADRANT_LABEL: Record<RrgQuadrant, string> = {
  leading: "領先",
  weakening: "轉弱",
  lagging: "落後",
  improving: "改善",
};

/** 象限的白話說法 */
export const RRG_QUADRANT_PLAIN: Record<RrgQuadrant, string> = {
  leading: "強又續強",
  weakening: "強但力道減",
  lagging: "弱又續弱",
  improving: "弱但轉強中",
};

export interface RrgPoint {
  date: string;
  ratio: number;
  momentum: number;
}

function zLast(values: number[], end: number, n: number): number | undefined {
  if (end + 1 < n) return undefined;
  let sum = 0;
  for (let k = end - n + 1; k <= end; k++) sum += values[k];
  const mean = sum / n;
  let sq = 0;
  for (let k = end - n + 1; k <= end; k++) sq += (values[k] - mean) ** 2;
  const sd = Math.sqrt(sq / n);
  // 浮點誤差造成的極小標準差視同 0（序列其實不變）
  return sd > 1e-9 ? (values[end] - mean) / sd : 0;
}

/**
 * dates／sector／bench：同長度、舊到新。回傳有算出 Ratio 與 Momentum 的每一週（舊到新）；
 * 資料不足回空陣列。任一天價格非正數就整串不算（避免 ln 爆掉）。
 */
export function computeRrgSeries(dates: string[], sector: number[], bench: number[], window = RRG_WINDOW): RrgPoint[] {
  const n = Math.min(dates.length, sector.length, bench.length);
  if (n === 0) return [];
  const rs: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!(sector[i] > 0) || !(bench[i] > 0)) return [];
    rs.push(100 * Math.log(sector[i] / bench[i]));
  }
  const ratio: Array<number | undefined> = rs.map((_, i) => {
    const z = zLast(rs, i, window);
    return z == null ? undefined : 100 + z;
  });
  const firstRatio = ratio.findIndex((r) => r != null);
  if (firstRatio < 0) return [];
  // Δ 序列從第一個 Ratio 的下一週開始
  const deltaIdx: number[] = [];
  const delta: number[] = [];
  for (let i = firstRatio + 1; i < n; i++) {
    deltaIdx.push(i);
    delta.push((ratio[i] as number) - (ratio[i - 1] as number));
  }
  const out: RrgPoint[] = [];
  for (let k = 0; k < delta.length; k++) {
    const z = zLast(delta, k, window);
    if (z == null) continue;
    const i = deltaIdx[k];
    out.push({ date: dates[i], ratio: ratio[i] as number, momentum: 100 + z });
  }
  return out;
}

export function rrgQuadrant(p: { ratio: number; momentum: number }): RrgQuadrant {
  if (p.ratio >= 100) return p.momentum >= 100 ? "leading" : "weakening";
  return p.momentum >= 100 ? "improving" : "lagging";
}

/**
 * 每週取最後一個交易日（ISO 週，週一開始）。輸入舊到新的交易日；回傳舊到新、最多 weeks 筆。
 */
export function lastTradingDayPerWeek(tradingDates: string[], weeks: number): string[] {
  const byWeek = new Map<string, string>();
  for (const d of tradingDates) {
    const t = Date.parse(`${d}T00:00:00Z`);
    if (!Number.isFinite(t)) continue;
    const dow = (new Date(t).getUTCDay() + 6) % 7; // 週一＝0
    const monday = new Date(t - dow * 86_400_000).toISOString().slice(0, 10);
    const prev = byWeek.get(monday);
    if (!prev || d > prev) byWeek.set(monday, d);
  }
  return [...byWeek.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([, d]) => d)
    .slice(-weeks);
}
