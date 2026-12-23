/**
 * 模擬倉每日淨值附「0050 同期對照」——唯一來源（模擬倉明細 API 使用）。
 * 2026-12-23 Muse 回報（FB30be1a…）：明細只有大盤收盤，要評估策略有沒有贏 0050
 * （本站推薦紀錄就是用 0050 對照）得自己另抓 0050 歷史價對齊日期。
 * 讀取時用 0050 日 K 對齊，不改儲存格式，舊模擬倉也直接有。
 */
import type { Candle, ChartRange } from "@/lib/data/types";

export const BENCH_SYMBOL = "0050";

export interface NavPoint {
  day: string;
  equity: number;
  cash: number;
  indexClose: number | null;
}

export interface NavPointWithBench extends NavPoint {
  /** 當天（或之前最近一個交易日）的 0050 收盤 */
  bench0050Close: number | null;
  /** 模擬倉自第一天起的報酬率（%） */
  returnPct: number | null;
  /** 0050 自模擬倉第一天起的報酬率（%） */
  bench0050ReturnPct: number | null;
  /** returnPct − bench0050ReturnPct（百分點） */
  excessVs0050Pct: number | null;
}

export interface BenchSummary {
  symbol: string;
  from: string;
  to: string;
  returnPct: number | null;
  bench0050ReturnPct: number | null;
  excessVs0050Pct: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 依第一天距今多久挑 K 線區間（要涵蓋整段淨值）。 */
export function benchRangeFor(firstDay: string, today: string): ChartRange {
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${firstDay}T00:00:00Z`)) / 86_400_000;
  if (days <= 80) return "3m";
  if (days <= 170) return "6m";
  if (days <= 350) return "1y";
  if (days <= 720) return "2y";
  return "5y";
}

/** 純函式：把 0050 日 K 對齊到淨值序列（某天沒有 K 線就用之前最近一根）。 */
export function attachBench0050(nav: NavPoint[], candles: Candle[]): { nav: NavPointWithBench[]; summary: BenchSummary | null } {
  const daily = candles
    .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.time) && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time.localeCompare(b.time));
  let j = -1;
  let base: number | null = null;
  let baseEquity: number | null = null;
  const out: NavPointWithBench[] = nav.map((p) => {
    while (j + 1 < daily.length && daily[j + 1].time <= p.day) j++;
    const close = j >= 0 ? daily[j].close : null;
    if (base == null && close != null) base = close;
    if (baseEquity == null && p.equity > 0) baseEquity = p.equity;
    const returnPct = baseEquity ? round2((p.equity / baseEquity - 1) * 100) : null;
    const benchPct = base != null && close != null ? round2((close / base - 1) * 100) : null;
    return {
      ...p,
      bench0050Close: close,
      returnPct,
      bench0050ReturnPct: benchPct,
      excessVs0050Pct: returnPct != null && benchPct != null ? round2(returnPct - benchPct) : null,
    };
  });
  if (!out.length) return { nav: out, summary: null };
  const last = out[out.length - 1];
  return {
    nav: out,
    summary: {
      symbol: BENCH_SYMBOL,
      from: out[0].day,
      to: last.day,
      returnPct: last.returnPct,
      bench0050ReturnPct: last.bench0050ReturnPct,
      excessVs0050Pct: last.excessVs0050Pct,
    },
  };
}
