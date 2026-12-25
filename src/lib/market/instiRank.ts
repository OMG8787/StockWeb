/**
 * 三大法人買賣超排行與連續買賣超天數（純函式，市場熱度頁「法人雙榜」用）。
 * 輸入是證交所 T86／櫃買 insti/dailyTrade 依日期整包的表（chipsHistory.ts 的 getTwInstiDayTable），
 * 每檔 [外資(含外資自營商), 投信, 自營商] 買賣超股數；某檔在已載入的表裡查不到＝那天沒有法人進出（記 0）。
 */

export type InstiInvestor = "foreign" | "trust" | "dealer" | "total";
export type InstiSide = "buy" | "sell";

export const INSTI_INVESTOR_LABEL: Record<InstiInvestor, string> = {
  foreign: "外資",
  trust: "投信",
  dealer: "自營商",
  total: "三大法人合計",
};

/** [外資, 投信, 自營商] 買賣超股數 */
export type InstiRowTuple = [number, number, number];

export interface InstiDayTable {
  /** YYYY-MM-DD */
  date: string;
  rows: Record<string, InstiRowTuple>;
}

export function pickInvestor(row: InstiRowTuple | undefined, investor: InstiInvestor): number {
  if (!row) return 0;
  switch (investor) {
    case "foreign":
      return row[0];
    case "trust":
      return row[1];
    case "dealer":
      return row[2];
    default:
      return row[0] + row[1] + row[2];
  }
}

export interface InstiStreak {
  /** 正數＝連續買超天數、負數＝連續賣超天數、0＝最新一天沒有買賣超 */
  days: number;
  /** true＝連續天數一路延續到已載入的最舊一天，實際可能更長（畫面顯示「≥N」） */
  capped: boolean;
}

/** tables：新到舊、連續交易日。從最新一天往回數，同方向（買超／賣超）連續幾天。 */
export function instiStreak(tables: InstiDayTable[], code: string, investor: InstiInvestor): InstiStreak {
  if (tables.length === 0) return { days: 0, capped: false };
  const first = pickInvestor(tables[0].rows[code], investor);
  if (first === 0) return { days: 0, capped: false };
  const sign = Math.sign(first);
  let n = 0;
  for (const t of tables) {
    if (Math.sign(pickInvestor(t.rows[code], investor)) !== sign) return { days: sign * n, capped: false };
    n++;
  }
  return { days: sign * n, capped: true };
}

export interface InstiRankRow {
  symbol: string;
  /** 期間內合計買賣超股數 */
  netShares: number;
  streak: InstiStreak;
}

/** 期間（最新 days 天）各代號合計買賣超股數 */
export function sumInstiNetShares(tables: InstiDayTable[], investor: InstiInvestor, days: number, symbols?: Set<string>): Map<string, number> {
  const sum = new Map<string, number>();
  for (const t of tables.slice(0, days)) {
    for (const [code, row] of Object.entries(t.rows)) {
      if (symbols && !symbols.has(code)) continue;
      sum.set(code, (sum.get(code) ?? 0) + pickInvestor(row, investor));
    }
  }
  return sum;
}

/**
 * 依期間（最新 days 天）合計買賣超排行；buy＝合計 > 0 由大到小，sell＝合計 < 0 由小到大。
 * symbols 有給時只排這些代號（例如只排上市或只排上櫃）。
 */
export function rankInstitutional(
  tables: InstiDayTable[],
  investor: InstiInvestor,
  side: InstiSide,
  days: number,
  limit: number,
  symbols?: Set<string>
): InstiRankRow[] {
  const sum = sumInstiNetShares(tables, investor, days, symbols);
  return [...sum.entries()]
    .filter(([, net]) => (side === "buy" ? net > 0 : net < 0))
    .sort((a, b) => (side === "buy" ? b[1] - a[1] : a[1] - b[1]) || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([symbol, netShares]) => ({ symbol, netShares, streak: instiStreak(tables, symbol, investor) }));
}
