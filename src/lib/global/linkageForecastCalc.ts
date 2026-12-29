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

/** 第 i 天之前 SD_WINDOW 天單日變動的標準差（異動門檻的基準；資料不足或完全不動回 null） */
export function dailySd(s: Series, i: number, isRate: boolean): number | null {
  if (i < Math.max(SD_WINDOW, MA_DAYS) + 1) return null;
  const moves: number[] = [];
  for (let k = i - SD_WINDOW; k < i; k++) moves.push(moveOf(s.closes[k - 1], s.closes[k], isRate));
  const v = sd(moves);
  return v > 0 ? v : null;
}

/**
 * 第 i 天有沒有異動（只用第 i 天以前的資料，沒有偷看未來）。
 * 回傳 0～2 個（同一天可同時是大漲跌與突破均線）。
 */
export function triggersAt(s: Series, i: number, isRate: boolean): Trigger[] {
  const s0 = dailySd(s, i, isRate);
  if (s0 == null) return [];
  const c = s.closes;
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

// ---------- 天然氣換月 ----------

/** 月底附近的美國期貨休市日（只需要會落在「倒數第三個營業日」附近的：陣亡將士紀念日、感恩節、聖誕節） */
function isNymexHoliday(d: Date): boolean {
  const m = d.getUTCMonth(), day = d.getUTCDate(), w = d.getUTCDay();
  if (m === 4 && w === 1 && day >= 25) return true;
  if (m === 10 && w === 4 && day >= 22 && day <= 28) return true;
  return m === 11 && (day === 25 || (day === 24 && w === 5) || (day === 26 && w === 1));
}

/** NYMEX 天然氣近月最後交易日＝交割月前一個月的倒數第三個營業日。year、month（0～11）是「最後交易日所在的月份」 */
export function natgasLastTradeDay(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month + 1, 0));
  for (let n = 0; ; d.setUTCDate(d.getUTCDate() - 1)) {
    const w = d.getUTCDay();
    if (w === 0 || w === 6 || isNymexHoliday(d)) continue;
    if (++n === 3) return d.toISOString().slice(0, 10);
  }
}

/**
 * 連續近月換月會跳一大段價差（不是真的漲跌）：把換月那兩天（最後交易日與次一交易日）的漲跌當成 0，其他天照原比例，
 * 最後一天維持原收盤。2010～2026 Yahoo NG=F 實測：最後交易日當天平均 +2.33%、大異動比 14.2%（其他日 3.9%）。
 * 只有天然氣需要（回測與正式站共用；其他期貨不調整）。
 */
export function rollAdjusted(key: string, s: Series): Series {
  if (key !== "natgas" || s.dates.length < 2) return s;
  const roll = new Set<number>();
  for (const ym of new Set(s.dates.map((d) => d.slice(0, 7)))) {
    const ltd = natgasLastTradeDay(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1);
    const i = lastIndexOnOrBefore(s.dates, ltd);
    const at = i >= 0 && s.dates[i] === ltd ? i : i + 1;
    if (at < s.dates.length && s.dates[at].slice(0, 7) === ym) roll.add(at).add(at + 1);
  }
  const closes = [...s.closes];
  // 由後往前：最後一天不動，換月那天以前的價格整段平移到新合約的水位
  let factor = 1;
  for (let i = s.closes.length - 1; i >= 0; i--) {
    closes[i] = round4(s.closes[i] * factor);
    if (i > 0 && roll.has(i)) factor *= s.closes[i] / s.closes[i - 1];
  }
  return { dates: s.dates, closes };
}

/**
 * 只留已定案的收盤（正式站每日預測、畫面、計分共用）：日期 ≥ 台北今天的一律去掉（還沒收盤）；
 * 加密貨幣用 UTC 日期，當天那根還沒結束也去掉。
 */
export function completedSeries(key: string, s: Series, now = Date.now()): Series {
  const cut = CRYPTO.has(key) ? new Date(now).toISOString().slice(0, 10) : new Date(now + 8 * 3_600_000).toISOString().slice(0, 10);
  const n = s.dates.findIndex((d) => d >= cut);
  return rollAdjusted(key, n < 0 ? s : { dates: s.dates.slice(0, n), closes: s.closes.slice(0, n) });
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
