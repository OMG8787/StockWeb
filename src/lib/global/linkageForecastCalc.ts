/**
 * 跨指數連動預測的共用純函式（唯一來源）：回測腳本 scripts/backtest/linkage/ 與正式站每日預測、計分都呼叫這裡，
 * 不可各自重算（功能互通原則）。不用 AI。
 * 2026-12-26 使用者（Muse 轉述 FB96a9ea5d61004e38）：「哪個指數變化會牽動哪個、哪個開始動會影響誰，要能預測、回測」。
 */

export type Dir = "up" | "down";
export type TriggerType = "bigMove" | "maBreak";

/** 異動定義（回測與正式站共用）：單日變動 ≥ 前 60 日標準差的 2 倍＝大漲跌；站上／跌破 20 日均線且當天變動 ≥ 1 倍標準差＝突破均線 */
export const SD_WINDOW = 60;
export const BIG_MOVE_Z = 2;
export const MA_DAYS = 20;
export const MA_BREAK_MIN_Z = 1;
/** 預測時間窗（交易日；以被牽動資產自己的交易日計） */
export const HORIZONS = [1, 3, 5] as const;

export const TRIGGER_NAMES: Record<TriggerType, string> = { bigMove: "單日大漲跌", maBreak: "突破／跌破 20 日均線" };

export interface Series {
  dates: string[];
  closes: number[];
}

/** 變動：一般是 %，殖利率（isRate）是百分點 */
export function moveOf(from: number, to: number, isRate: boolean): number {
  return isRate ? to - from : (to / from - 1) * 100;
}

function sd(xs: number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / n;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
}

export interface Trigger {
  type: TriggerType;
  dir: Dir;
  /** 當天變動（% 或百分點） */
  move: number;
  /** 當天變動是平常（前 60 日標準差）的幾倍 */
  z: number;
}

/**
 * 第 i 天有沒有異動（只用第 i 天以前的資料，沒有偷看未來）。
 * 回傳 0～2 個（同一天可同時是大漲跌與突破均線）。
 */
export function triggersAt(s: Series, i: number, isRate: boolean): Trigger[] {
  if (i < Math.max(SD_WINDOW, MA_DAYS) + 1) return [];
  const c = s.closes;
  const moves: number[] = [];
  for (let k = i - SD_WINDOW; k < i; k++) moves.push(moveOf(c[k - 1], c[k], isRate));
  const s0 = sd(moves);
  if (!(s0 > 0)) return [];
  const move = moveOf(c[i - 1], c[i], isRate);
  const z = move / s0;
  const dir: Dir = move > 0 ? "up" : "down";
  const out: Trigger[] = [];
  if (Math.abs(z) >= BIG_MOVE_Z) out.push({ type: "bigMove", dir, move, z });
  const ma = (end: number) => {
    let t = 0;
    for (let k = end - MA_DAYS + 1; k <= end; k++) t += c[k];
    return t / MA_DAYS;
  };
  const above = c[i] > ma(i), wasAbove = c[i - 1] > ma(i - 1);
  if (above !== wasAbove && Math.abs(z) >= MA_BREAK_MIN_Z && (above ? move > 0 : move < 0)) out.push({ type: "maBreak", dir: above ? "up" : "down", move, z });
  return out;
}

/** 有序日期陣列裡最後一個 ≤ d 的位置（沒有回 -1） */
export function lastIndexOnOrBefore(dates: string[], d: string): number {
  let lo = 0, hi = dates.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= d) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/**
 * 被牽動資產在 baseDate 之後 h 個交易日的變動：起點＝baseDate 當天或之前最後一個收盤，終點＝之後第 h 個交易日收盤。
 * 只量「之後才發生」的反應（同一天時區先後不同的反應不算，保守）。資料還不夠回 null。
 * maxGapDays：起點到第一個交易日超過這麼多天（資料中斷）就不算。
 */
export function responseAfter(s: Series, baseDate: string, h: number, isRate: boolean, maxGapDays = 10): { move: number; baseIdx: number; endIdx: number } | null {
  const b = lastIndexOnOrBefore(s.dates, baseDate);
  if (b < 0) return null;
  const e = b + h;
  if (e >= s.dates.length) return null;
  if (Date.parse(s.dates[b + 1]) - Date.parse(baseDate) > maxGapDays * 86_400_000) return null;
  return { move: moveOf(s.closes[b], s.closes[e], isRate), baseIdx: b, endIdx: e };
}

/** 標準常態累積分布（Abramowitz–Stegun 7.1.26，誤差 < 1.5e-7） */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Benjamini–Hochberg：回傳通過 FDR q 的索引集合 */
export function benjaminiHochberg(pvalues: number[], q: number): Set<number> {
  const order = pvalues.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0]);
  const m = order.length;
  let k = -1;
  order.forEach(([p], r) => {
    if (p <= ((r + 1) / m) * q) k = r;
  });
  return new Set(order.slice(0, k + 1).map(([, i]) => i));
}

/** 相關係數（樣本 < 30 回 null） */
export function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length;
  if (n < 30) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

const CRYPTO = new Set(["btc", "eth", "sol", "bnb"]);

/**
 * 只留已定案的收盤（正式站每日預測、畫面、計分共用）：日期 ≥ 台北今天的一律去掉（還沒收盤）；
 * 加密貨幣用 UTC 日期，當天那根還沒結束也去掉。
 */
export function completedSeries(key: string, s: Series, now = Date.now()): Series {
  const cut = CRYPTO.has(key) ? new Date(now).toISOString().slice(0, 10) : new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
  const n = s.dates.findIndex((d) => d >= cut);
  return n < 0 ? s : { dates: s.dates.slice(0, n), closes: s.closes.slice(0, n) };
}

// ---------- 計分（每日預測帳本共用：系統與 Muse 用同一套） ----------

/** 實際變動小於這個比例的預期幅度仍算「方向正確」，但不算「命中」 */
export const HIT_MIN_RATIO = 0.5;

export interface ScoreResult {
  actual: number;
  directionCorrect: boolean;
  /** 方向正確，且（有預期幅度時）實際幅度達預期的一半以上 */
  hit: boolean;
  /** |實際 − 預期|；沒有預期幅度就是 null */
  error: number | null;
}

export function scoreOutcome(dir: Dir, expectedMove: number | null, actual: number): ScoreResult {
  const directionCorrect = dir === "up" ? actual > 0 : actual < 0;
  const exp = expectedMove == null ? null : Math.abs(expectedMove);
  const hit = directionCorrect && (exp == null || Math.abs(actual) >= exp * HIT_MIN_RATIO);
  return { actual: round4(actual), directionCorrect, hit, error: expectedMove == null ? null : round4(Math.abs(actual - (dir === "up" ? exp! : -exp!))) };
}

export const round4 = (n: number) => Math.round(n * 10000) / 10000;
