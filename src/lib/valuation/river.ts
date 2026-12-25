/**
 * 本益比／殖利率河流圖的純計算（沒有任何網路或快取）。
 *
 * 做法（Goodinfo／財報狗的「本益比河流圖」同一個概念）：每個月用「當月收盤價 ÷ 當月本益比」推出
 * 隱含 EPS（近四季每股盈餘），再乘上歷史上的本益比倍數，得到「若市場給最低／偏低／中間／偏高／最高本益比，
 * 股價會在哪」的帶。倍數用近 5 年逐日本益比的 最低、20、40、60、80 百分位、最高（共 6 條線、5 個色帶），
 * 讓帶的位置反映這檔股票自己的歷史估值區間。殖利率同理：隱含每股股利＝價×殖利率，
 * 價＝每股股利÷殖利率；殖利率越高價越低，所以歷史「最高殖利率」那條是最便宜的線。
 * 本益比為負（虧損）或空值的月份不畫（沒有意義的 EPS）。
 * 百分位＝歷史上有多少比例的天數「小於等於」現在這個值。
 */

export interface ValuationRow {
  /** YYYY-MM-DD */
  date: string;
  /** 本益比（倍）；虧損或沒有資料為 null */
  per: number | null;
  /** 現金殖利率（%）；沒有配息為 0 或 null */
  yieldPct: number | null;
}

export type RiverKind = "per" | "yield";

/** 6 條線對應的百分位（依「價格由低到高」排序前的原始百分位）。 */
export const RIVER_PERCENTILES = [0, 20, 40, 60, 80, 100] as const;

/** 估值位置五級（越貴級別越大）：所有入口只用這一組。 */
export const VALUATION_LEVELS = ["便宜", "偏便宜", "中間", "偏貴", "昂貴"] as const;
export type ValuationLevel = (typeof VALUATION_LEVELS)[number];

/** 少於這麼多個有效日資料就不算百分位（歷史太短不可靠）。 */
export const MIN_HISTORY_POINTS = 60;

export interface RiverLine {
  /** 這條線用的倍數（本益比倍數，或殖利率 %） */
  multiple: number;
  /** 線的名稱，例如「近 5 年最低 12.10 倍」 */
  label: string;
}

export interface RiverPoint {
  /** 月底（資料內該月最後一個有收盤價且本益比有效的交易日） */
  date: string;
  close: number;
  /** 隱含 EPS（本益比河流）或隱含每股股利（殖利率河流） */
  base: number;
  /** 6 條線在該月的價格，由低到高 */
  bands: number[];
}

export interface RiverPosition {
  value: number;
  percentile: number;
  level: ValuationLevel;
}

export interface River {
  kind: RiverKind;
  lines: RiverLine[];
  points: RiverPoint[];
  current: RiverPosition | null;
  /** 因虧損（本益比空或 ≤0）或沒配息而略過的月份數 */
  skippedMonths: number;
}

export function percentileOf(sortedAsc: number[], p: number): number {
  const n = sortedAsc.length;
  if (n === 0) return NaN;
  if (n === 1) return sortedAsc[0];
  const idx = (p / 100) * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

/** 現在值在歷史裡的百分位（≤ 現在值的比例，0~100，四捨五入到整數）。 */
export function percentRank(values: number[], current: number): number {
  if (values.length === 0) return NaN;
  const le = values.filter((v) => v <= current + 1e-9).length;
  return Math.round((le / values.length) * 100);
}

/** 百分位 → 貴賤五級。本益比：百分位高＝貴；殖利率：百分位高＝便宜（所以用 100 − p）。 */
export function levelFor(kind: RiverKind, percentile: number): ValuationLevel {
  const e = kind === "per" ? percentile : 100 - percentile;
  if (e < 20) return "便宜";
  if (e < 40) return "偏便宜";
  if (e < 60) return "中間";
  if (e < 80) return "偏貴";
  return "昂貴";
}

function monthKey(date: string): string {
  return date.slice(0, 7);
}

function pctLabel(p: number): string {
  return p === 0 ? "最低" : p === 100 ? "最高" : `第 ${p} 百分位`;
}

/**
 * @param rows 逐日估值（任意順序）
 * @param closes 日期 → 收盤價（未還原；要跟當日本益比同一天）
 * @param months 最多畫幾個月（預設 60＝5 年）
 */
export function buildRiver(kind: RiverKind, rows: ValuationRow[], closes: Map<string, number>, months = 60): River {
  const valueOf = (r: ValuationRow) => (kind === "per" ? r.per : r.yieldPct);
  const valid = rows.filter((r) => {
    const v = valueOf(r);
    return v != null && Number.isFinite(v) && v > 0;
  });
  const sortedRows = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const values = valid.map((r) => valueOf(r) as number).sort((a, b) => a - b);

  // 線：本益比由低到高＝價格由低到高；殖利率由高到低＝價格由低到高
  const lines: RiverLine[] = [];
  if (values.length >= MIN_HISTORY_POINTS) {
    const percentiles = kind === "per" ? [...RIVER_PERCENTILES] : [...RIVER_PERCENTILES].reverse();
    for (const p of percentiles) {
      const m = Math.round(percentileOf(values, p) * 100) / 100;
      lines.push({
        multiple: m,
        label: kind === "per" ? `近 5 年${pctLabel(p)} ${m.toFixed(2)} 倍` : `近 5 年殖利率${pctLabel(p)} ${m.toFixed(2)}%`,
      });
    }
  }

  // 每月取最後一個「有收盤價」的日子；該日估值無效就算虧損／無配息月份
  const lastByMonth = new Map<string, ValuationRow>();
  for (const r of sortedRows) if (closes.has(r.date)) lastByMonth.set(monthKey(r.date), r);
  const monthKeys = [...lastByMonth.keys()].sort().slice(-months);
  const points: RiverPoint[] = [];
  let skipped = 0;
  for (const k of monthKeys) {
    const r = lastByMonth.get(k)!;
    const v = valueOf(r);
    const close = closes.get(r.date)!;
    if (v == null || !(v > 0) || !(close > 0) || lines.length === 0) {
      skipped++;
      continue;
    }
    const base = kind === "per" ? close / v : (close * v) / 100;
    const bands = lines.map((l) => (kind === "per" ? base * l.multiple : base / (l.multiple / 100)));
    points.push({ date: r.date, close, base, bands });
  }

  return { kind, lines, points, current: currentPosition(kind, sortedRows), skippedMonths: skipped };
}

/**
 * 最新一筆有效值在這批資料裡的百分位（河流圖與選股條件「本益比百分位」共用的唯一算法）。
 * 有效值少於 MIN_HISTORY_POINTS 天回 null。要看幾年由呼叫端先把 rows 裁好。
 */
export function currentPosition(kind: RiverKind, rows: ValuationRow[]): RiverPosition | null {
  const valid = rows
    .map((r) => ({ date: r.date, v: kind === "per" ? r.per : r.yieldPct }))
    .filter((r): r is { date: string; v: number } => r.v != null && Number.isFinite(r.v) && r.v > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (valid.length < MIN_HISTORY_POINTS) return null;
  const v = valid[valid.length - 1].v;
  const percentile = percentRank(valid.map((r) => r.v), v);
  return { value: v, percentile, level: levelFor(kind, percentile) };
}

const LEVEL_HINT: Record<ValuationLevel, string> = {
  便宜: "相對自己的歷史偏便宜",
  偏便宜: "相對自己的歷史略偏便宜",
  中間: "落在自己的歷史中間",
  偏貴: "相對自己的歷史略偏貴",
  昂貴: "相對自己的歷史偏貴",
};

/**
 * 本益比與殖利率的看法差兩級以上時的說明。殖利率÷(1÷本益比)＝配息率，
 * 所以「殖利率看起來比本益比貴」必然是配息占獲利的比例比過去低，反之比過去高——是算術關係，不是猜原因。
 */
function mismatchNote(per: ValuationLevel, yld: ValuationLevel): string | null {
  const gap = VALUATION_LEVELS.indexOf(yld) - VALUATION_LEVELS.indexOf(per);
  if (Math.abs(gap) < 2) return null;
  return `兩個指標看法不同（本益比${per}、殖利率${yld}），因為現在配息占獲利的比例比過去${gap > 0 ? "低" : "高"}；看獲利以本益比為準，領股息的人要看殖利率`;
}

/** 一句話結論（單一來源）。per／yield 任一缺資料就只講有的那個；兩者矛盾時說明原因。 */
export function valuationConclusion(per: River["current"], yld: River["current"]): string {
  const parts: string[] = [];
  if (per) parts.push(`目前本益比 ${per.value.toFixed(1)} 倍，在近 5 年第 ${per.percentile} 百分位（${per.level}）`);
  if (yld) parts.push(`殖利率 ${yld.value.toFixed(1)}%，在第 ${yld.percentile} 百分位（${yld.level}）`);
  if (parts.length === 0) return "估值資料不足，無法判斷目前位置。";
  const mismatch = per && yld ? mismatchNote(per.level, yld.level) : null;
  if (mismatch) return `${parts.join("；")}。${mismatch}。僅供參考，不是買賣建議。`;
  const main = per ?? yld!;
  return `${parts.join("；")}。${LEVEL_HINT[main.level]}，僅供參考，不是買賣建議。`;
}
