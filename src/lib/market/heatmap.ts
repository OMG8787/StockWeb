/**
 * 類股熱力圖的分組與加權（純函式，市場熱度頁用；資料組裝在 data/sectorHeatmap.ts）。
 *
 * - 方塊大小：市值（現價 × 已發行普通股數，同 data/marketCap.ts resolveMarketCap 的台股算法）；
 *   有股數的股票不到一半（例如公司基本資料來源故障）就整張改用「當日成交值（現價 × 成交股數）」，sizeBy 會標明。
 * - 類股漲跌幅：Σ(股數 × 現價) ÷ Σ(股數 × 昨收) − 1，也就是「以昨日市值加權的平均漲跌幅」，
 *   跟發行量加權指數同一種算法（不是成分股漲跌幅的簡單平均）。成交值模式改用成交值加權平均。
 */

export interface HeatmapStockInput {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  prevClose: number;
  /** 成交股數 */
  volume: number;
  sharesOutstanding?: number;
}

export interface HeatmapStock {
  symbol: string;
  name: string;
  price: number;
  /** 漲跌幅(%)，小數 2 位 */
  changePercent: number;
  /** 方塊大小（市值或成交值，元） */
  size: number;
}

export interface HeatmapSector {
  name: string;
  /** 類股加權漲跌幅(%)，小數 2 位 */
  changePercent: number;
  size: number;
  count: number;
  up: number;
  down: number;
  /** 依大小排序的前 HEATMAP_STOCKS_PER_SECTOR 檔 */
  stocks: HeatmapStock[];
  /** 其餘股票合計（沒有就不帶） */
  others?: { count: number; size: number; changePercent: number };
}

export type HeatmapSizeBy = "marketCap" | "turnover";

export const HEATMAP_STOCKS_PER_SECTOR = 40;

const round2 = (x: number) => Math.round(x * 100) / 100;

interface Weighted {
  stock: HeatmapStock;
  /** 加權分子／分母（市值模式＝現值／昨值；成交值模式＝成交值×漲跌幅／成交值） */
  num: number;
  den: number;
}

function aggregatePercent(rows: Weighted[], sizeBy: HeatmapSizeBy): number {
  let num = 0;
  let den = 0;
  for (const r of rows) {
    num += r.num;
    den += r.den;
  }
  if (!(den > 0)) return 0;
  return round2(sizeBy === "marketCap" ? (num / den - 1) * 100 : num / den);
}

export function buildSectorHeatmap(inputs: HeatmapStockInput[]): { sizeBy: HeatmapSizeBy; sectors: HeatmapSector[] } {
  const valid = inputs.filter((s) => s.price > 0 && s.prevClose > 0 && s.sector);
  const withShares = valid.filter((s) => (s.sharesOutstanding ?? 0) > 0).length;
  const sizeBy: HeatmapSizeBy = valid.length > 0 && withShares >= valid.length / 2 ? "marketCap" : "turnover";

  const groups = new Map<string, Weighted[]>();
  for (const s of valid) {
    const pct = (s.price / s.prevClose - 1) * 100;
    let size: number;
    let num: number;
    let den: number;
    if (sizeBy === "marketCap") {
      const shares = s.sharesOutstanding ?? 0;
      if (!(shares > 0)) continue;
      size = shares * s.price;
      num = size;
      den = shares * s.prevClose;
    } else {
      size = s.price * s.volume;
      if (!(size > 0)) continue;
      num = size * pct;
      den = size;
    }
    const list = groups.get(s.sector) ?? [];
    list.push({ stock: { symbol: s.symbol, name: s.name, price: s.price, changePercent: round2(pct), size }, num, den });
    groups.set(s.sector, list);
  }

  const sectors: HeatmapSector[] = [];
  for (const [name, rows] of groups) {
    rows.sort((a, b) => b.stock.size - a.stock.size);
    const top = rows.slice(0, HEATMAP_STOCKS_PER_SECTOR);
    const rest = rows.slice(HEATMAP_STOCKS_PER_SECTOR);
    sectors.push({
      name,
      changePercent: aggregatePercent(rows, sizeBy),
      size: rows.reduce((s, r) => s + r.stock.size, 0),
      count: rows.length,
      up: rows.filter((r) => r.stock.changePercent > 0).length,
      down: rows.filter((r) => r.stock.changePercent < 0).length,
      stocks: top.map((r) => r.stock),
      others:
        rest.length > 0
          ? { count: rest.length, size: rest.reduce((s, r) => s + r.stock.size, 0), changePercent: aggregatePercent(rest, sizeBy) }
          : undefined,
    });
  }
  sectors.sort((a, b) => b.size - a.size);
  return { sizeBy, sectors };
}
