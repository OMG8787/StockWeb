/**
 * 投信每日動向（純函式，2026-12-27 使用者要求「投信的數據…股票買賣超投信買賣多少」）。
 * 輸入：證交所 T86／櫃買三大法人依日期整包表（跟法人雙榜同一份，institutionalRank.ts getRecentInstiTables），新到舊。
 * 只算投信（每檔 [外資, 投信, 自營商] 的第 2 欄）；某檔在某天的表裡查不到＝那天投信沒有進出（記 0）。
 *
 * 回測（docs/backtest/2026-12-investment-trust.md，scripts/backtest/investmentTrust.ts）：連買、大買、5 日買超占量都沒有穩定預測力，
 * 「由賣轉買」樣本內外對同市值層級有小幅超額但鏡像對照（由買轉賣）樣本內一樣強、且都贏不了 0050 → 只呈現資料，不進評分。
 */
import { instiStreak, pickInvestor, type InstiDayTable } from "./instiRank";

export interface TrustStat {
  symbol: string;
  /** 正數＝投信連續買超天數、負數＝連續賣超天數 */
  streakDays: number;
  /** 連續天數一路延續到已載入的最舊一天（實際可能更長） */
  streakCapped: boolean;
  /** 最新一天／近 5 日／近 N 日（N＝已載入天數，最多 20）投信買賣超張數 */
  net1Lots: number;
  net5Lots: number;
  net20Lots: number;
  /** 估算金額（元）＝買賣超股數 × 現價；沒有報價不帶 */
  est5Value?: number;
  est20Value?: number;
  /** 近 5／20 日買賣超股數 ÷（近期日均量 × 天數）× 100；沒有均量不帶 */
  volRatio5Pct?: number;
  volRatio20Pct?: number;
  /** 近 20 日買賣超股數 ÷ 已發行普通股數 × 100；取不到股數不算（不推估） */
  shareRatio20Pct?: number;
  /** 投信由賣轉買：最新一天買超、前一天賣超、再往前 5 天累計賣超（跟回測訊號 C 同定義） */
  turnToBuy: boolean;
}

export interface TrustStatContext {
  /** 近期日均成交量（股） */
  avgVolume: Map<string, number>;
  /** 已發行普通股數 */
  shares: Map<string, number>;
  /** 現價 */
  price: Map<string, number>;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** 投信買賣超（股）逐日序列，新到舊 */
export function trustSeries(tables: InstiDayTable[], code: string): number[] {
  return tables.map((t) => pickInvestor(t.rows[code], "trust"));
}

/** 由賣轉買（回測訊號 C）：series 新到舊，需要至少 7 天 */
export function isTurnToBuy(series: number[]): boolean {
  if (series.length < 7) return false;
  const prev5 = series.slice(2, 7).reduce((a, x) => a + x, 0);
  return series[0] > 0 && series[1] < 0 && prev5 < 0;
}

/** 每檔投信統計；近 N 日投信完全沒有進出的股票不列。 */
export function computeTrustStats(tables: InstiDayTable[], ctx: TrustStatContext): TrustStat[] {
  if (tables.length === 0) return [];
  const codes = new Set<string>();
  for (const t of tables) for (const [code, row] of Object.entries(t.rows)) if (row[1] !== 0) codes.add(code);
  const out: TrustStat[] = [];
  for (const code of codes) {
    const s = trustSeries(tables, code);
    const sum = (n: number) => s.slice(0, n).reduce((a, x) => a + x, 0);
    const n5 = sum(5);
    const n20 = sum(tables.length);
    const streak = instiStreak(tables, code, "trust");
    const price = ctx.price.get(code);
    const avgVol = ctx.avgVolume.get(code);
    const shares = ctx.shares.get(code);
    const stat: TrustStat = {
      symbol: code,
      streakDays: streak.days,
      streakCapped: streak.capped,
      net1Lots: Math.round(s[0] / 1000),
      net5Lots: Math.round(n5 / 1000),
      net20Lots: Math.round(n20 / 1000),
      turnToBuy: isTurnToBuy(s),
    };
    if (price != null && price > 0) {
      stat.est5Value = Math.round(n5 * price);
      stat.est20Value = Math.round(n20 * price);
    }
    if (avgVol != null && avgVol > 0) {
      stat.volRatio5Pct = r2((n5 / (avgVol * Math.min(5, tables.length))) * 100);
      stat.volRatio20Pct = r2((n20 / (avgVol * tables.length)) * 100);
    }
    if (shares != null && shares > 0) stat.shareRatio20Pct = Math.round((n20 / shares) * 100 * 10000) / 10000;
    out.push(stat);
  }
  return out.sort((a, b) => (a.symbol < b.symbol ? -1 : 1));
}

export type TrustListKind = "buy5" | "sell5" | "streakBuy" | "streakSell" | "turnToBuy";

export const TRUST_LIST_LABEL: Record<TrustListKind, string> = {
  buy5: "近 5 日投信買超",
  sell5: "近 5 日投信賣超",
  streakBuy: "投信連買",
  streakSell: "投信連賣",
  turnToBuy: "投信由賣轉買",
};

/** 各種名單（同一份統計排序，limit 筆） */
export function trustList(stats: TrustStat[], kind: TrustListKind, limit: number): TrustStat[] {
  const by = (f: (s: TrustStat) => boolean, cmp: (a: TrustStat, b: TrustStat) => number) => stats.filter(f).sort((a, b) => cmp(a, b) || (a.symbol < b.symbol ? -1 : 1)).slice(0, limit);
  switch (kind) {
    case "buy5":
      return by((s) => s.net5Lots > 0, (a, b) => b.net5Lots - a.net5Lots);
    case "sell5":
      return by((s) => s.net5Lots < 0, (a, b) => a.net5Lots - b.net5Lots);
    case "streakBuy":
      return by((s) => s.streakDays >= 2, (a, b) => b.streakDays - a.streakDays || b.net5Lots - a.net5Lots);
    case "streakSell":
      return by((s) => s.streakDays <= -2, (a, b) => a.streakDays - b.streakDays || a.net5Lots - b.net5Lots);
    case "turnToBuy":
      return by((s) => s.turnToBuy, (a, b) => b.net1Lots - a.net1Lots);
  }
}
