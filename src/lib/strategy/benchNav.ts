/**
 * 模擬倉每日淨值附「0050 同期對照」——唯一來源（模擬倉明細 API 使用）。
 * 2026-12-23 Muse 回報（FB30be1a…）：明細只有大盤收盤，要評估策略有沒有贏 0050
 * （本站推薦紀錄就是用 0050 對照）得自己另抓 0050 歷史價對齊日期。
 * 讀取時用 0050 日 K 對齊，不改儲存格式，舊模擬倉也直接有。
 *
 * 基準（2026-12-24 小奧回報 FBd3c9178…：首日盤中買進就有賺，明細卻以首日收盤淨值當基準、報酬率歸零）：
 *  - 模擬倉報酬一律以起始資金為基準（returnPctOf，與列表同一支）；
 *  - 0050 以建倉當下的參考價為基準：收盤（13:30）前建立＝建立日開盤價；收盤後建立＝建立日收盤價；
 *    建立日沒有交易（休市）＝之前最近一個交易日收盤價。
 */
import type { Candle, ChartRange } from "@/lib/data/types";
import { returnPctOf } from "./simValue";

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
  /** 模擬倉建立至當天的報酬率（%，以起始資金為基準） */
  returnPct: number | null;
  /** 0050 自建倉參考價起到當天的報酬率（%） */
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
  /** 0050 基準價、取自哪一天、開盤或收盤（沒有 K 線時 null） */
  bench0050BasePrice: number | null;
  bench0050BaseDay: string | null;
  bench0050BaseField: "open" | "close" | null;
}

/** 模擬倉的起點：起始資金與建立時間（台北 "YYYY-MM-DD HH:mm:ss"） */
export interface NavBase {
  initialCash: number;
  createdAt: string;
}

const MARKET_CLOSE_TIME = "13:30";

/** 建立日（缺建立時間的舊資料用第一筆淨值日） */
export function benchStartDay(createdAt: string, firstNavDay: string): string {
  const day = (createdAt ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day < firstNavDay ? day : firstNavDay;
}

/** 0050 基準價（建倉當天開盤；收盤後建立用當天收盤；當天沒有 K 線用之前最近一根收盤）。盤中估值（simLive.ts）也用這支，口徑一致 */
export function benchBase(daily: Candle[], createdAt: string, firstNavDay: string): { price: number; day: string; field: "open" | "close" } | null {
  const start = benchStartDay(createdAt, firstNavDay);
  const afterClose = (createdAt ?? "").slice(0, 10) === start && createdAt.slice(11, 16) >= MARKET_CLOSE_TIME;
  const same = daily.find((c) => c.time === start);
  if (same && !afterClose) {
    return same.open > 0 ? { price: same.open, day: start, field: "open" } : { price: same.close, day: start, field: "close" };
  }
  const last = daily.filter((c) => c.time <= start).at(-1);
  return last ? { price: last.close, day: last.time, field: "close" } : null;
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
export function attachBench0050(nav: NavPoint[], candles: Candle[], sim: NavBase): { nav: NavPointWithBench[]; summary: BenchSummary | null } {
  const daily = candles
    .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.time) && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time.localeCompare(b.time));
  let j = -1;
  const base = nav.length ? benchBase(daily, sim.createdAt, nav[0].day) : null;
  const out: NavPointWithBench[] = nav.map((p) => {
    while (j + 1 < daily.length && daily[j + 1].time <= p.day) j++;
    const close = j >= 0 ? daily[j].close : null;
    const returnPct = sim.initialCash ? round2(returnPctOf(p.equity, sim.initialCash)) : null;
    const benchPct = base && close != null ? round2((close / base.price - 1) * 100) : null;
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
      bench0050BasePrice: base?.price ?? null,
      bench0050BaseDay: base?.day ?? null,
      bench0050BaseField: base?.field ?? null,
    },
  };
}
