import type { AssetDef, Impact } from "./assets";

/** 全球市場的純計算（可測試；頁面、API、連動判斷共用同一份）。 */

export interface History {
  /** 交易日（當地日期 YYYY-MM-DD，舊到新）與收盤 */
  dates: string[];
  closes: number[];
}

export interface Changes {
  w1: number | null;
  m1: number | null;
  m3: number | null;
  m6: number | null;
  y1: number | null;
}

/** 區間 → 往回幾個日曆天 */
export const RANGE_DAYS = { "1m": 30, "3m": 91, "6m": 182, "1y": 365 } as const;
export type GlobalRange = keyof typeof RANGE_DAYS;

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function shiftDay(day: string, days: number): string {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** 兩個數字之間的變化：一般是漲跌幅 %；殖利率是相差幾個百分點 */
export const changeOf = (now: number, then: number, isRate?: boolean): number | null =>
  // + 0：把 -0 變成 0，畫面才不會出現「-0.00%」
  isRate ? round(now - then) + 0 : then > 0 ? round((now / then - 1) * 100) + 0 : null;

/** target 當天或之前最近一筆的位置；比第一筆還早回 -1 */
export function indexAt(dates: string[], target: string): number {
  let lo = 0;
  let hi = dates.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= target) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** 一年前那天可能比資料起點早幾天：差距在這個天數內就用第一筆 */
const START_TOLERANCE_DAYS = 10;

export function computeChanges(h: History, price: number, isRate?: boolean): Changes {
  const last = h.dates.at(-1);
  const back = (days: number): number | null => {
    if (!last) return null;
    const target = shiftDay(last, -days);
    let i = indexAt(h.dates, target);
    if (i < 0 && h.dates[0] <= shiftDay(target, START_TOLERANCE_DAYS)) i = 0;
    return i < 0 || i === h.dates.length - 1 ? null : changeOf(price, h.closes[i], isRate);
  };
  return { w1: back(7), m1: back(RANGE_DAYS["1m"]), m3: back(RANGE_DAYS["3m"]), m6: back(RANGE_DAYS["6m"]), y1: back(RANGE_DAYS["1y"]) };
}

/**
 * 股市指數的「前一個交易日收盤」。Yahoo 批次報價給的昨收在台、港、中、印、澳等指數常落後一到兩天
 *（2026-12-24 實測：加權給的是 12/21 收盤，漲 2.06% 變成跌 3.75%），所以以日 K 為準：
 * - 日 K 已經有成交那天：用它前面那一根。
 * - 日 K 還沒有成交那天（快取較舊）：批次昨收若等於更早的收盤，代表它落後，用日 K 最後一根；否則用批次的。
 * 期貨與匯率不適用（批次給的是官方結算價，日 K 會因換月而不同）。
 */
export function indexPrevClose(h: History, tradeDay: string, quoted: number | null): number | null {
  const last = h.dates.length - 1;
  if (last < 0) return quoted;
  if (h.dates[last] >= tradeDay) {
    const i = indexAt(h.dates, shiftDay(tradeDay, -1));
    return i < 0 ? quoted : h.closes[i];
  }
  const stale = quoted == null || h.closes.slice(-10, -1).some((c) => Math.abs(c / quoted - 1) < 1e-4);
  return stale ? h.closes[last] : quoted;
}

/**
 * 把最近成交補進日 K。Yahoo 有時整根缺最新一天（2026-12-25 驗證抓到：加權缺 12/24，「1 週」變成從 12/16 起算，
 * 顯示 +3.18%，實際 −0.59%），各區間要以最近成交日往回算。
 */
export function withLatest<T extends History>(h: T, tradeDay: string, price: number): T {
  const last = h.dates.at(-1);
  if (!last || tradeDay < last || !(price > 0)) return h;
  if (tradeDay === last) return { ...h, closes: [...h.closes.slice(0, -1), price] };
  return { ...h, dates: [...h.dates, tradeDay], closes: [...h.closes, price] };
}

/** 平常一天變動多少（近 n 個交易日變化的標準差；單位同 changeOf） */
export function typicalDailyMove(h: History, isRate?: boolean, n = 60): number | null {
  const c = h.closes.slice(-(n + 1));
  if (c.length < 21) return null;
  const r = c.slice(1).map((v, i) => (isRate ? v - c[i] : (v / c[i] - 1) * 100));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1));
}

/** 變動小於「平常波動」的這個倍數就算變動不大，不硬說利多利空 */
export const QUIET_RATIO = 0.5;

export function direction(change: number | null, typical: number | null, days = 1): "up" | "down" | "flat" | null {
  if (change == null) return null;
  const limit = typical == null ? 0 : typical * Math.sqrt(days) * QUIET_RATIO;
  if (Math.abs(change) <= limit || change === 0) return "flat";
  return change > 0 ? "up" : "down";
}

export interface TwImpact {
  tone: Impact | "影響不大";
  text: string;
}

/** 今天的變動對台股通常的影響；變動不大就照實說 */
export function twImpact(def: AssetDef, change: number | null, typical: number | null): TwImpact | null {
  if (!def.tw) return null;
  const dir = direction(change, typical);
  if (dir == null) return null;
  if (dir === "flat") return { tone: "影響不大", text: "今天變動在平常範圍內" };
  const [tone, text] = def.tw[dir];
  return { tone, text };
}

export interface AlignedSeries {
  dates: string[];
  series: Array<{ key: string; values: Array<number | null> }>;
}

/** 疊圖：各市場休市日不同，用日期聯集對齊、休市日沿用前一個收盤；一律換算成「區間起點以來」的變化 */
export function alignSeries(items: Array<{ key: string; history: History; isRate?: boolean }>, range: GlobalRange): AlignedSeries {
  const last = items.map((i) => i.history.dates.at(-1) ?? "").sort().at(-1);
  if (!last) return { dates: [], series: [] };
  const from = shiftDay(last, -RANGE_DAYS[range]);
  const dates = [...new Set(items.flatMap((i) => i.history.dates.filter((d) => d >= from)))].sort();
  return {
    dates,
    series: items.map((it) => {
      const base = dates.length ? Math.max(0, indexAt(it.history.dates, dates[0])) : 0;
      const start = it.history.closes[base];
      return {
        key: it.key,
        values: dates.map((d) => {
          const i = indexAt(it.history.dates, d);
          return i < base || start == null ? null : changeOf(it.history.closes[i], start, it.isRate);
        }),
      };
    }),
  };
}

/** 兩個市場「5 個交易日變化」的相關係數（用 5 日而不是 1 日，減少時差造成的錯位）；樣本不足回 null */
export function correlation(a: History, b: History, isRateA?: boolean, isRateB?: boolean, step = 5, minSamples = 60): number | null {
  const mapB = new Map(b.dates.map((d, i) => [d, i]));
  const pairs = a.dates.map((d, i) => [i, mapB.get(d)] as const).filter((p): p is readonly [number, number] => p[1] != null);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let k = step; k < pairs.length; k++) {
    const x = changeOf(a.closes[pairs[k][0]], a.closes[pairs[k - step][0]], isRateA);
    const y = changeOf(b.closes[pairs[k][1]], b.closes[pairs[k - step][1]], isRateB);
    if (x != null && y != null) {
      xs.push(x);
      ys.push(y);
    }
  }
  if (xs.length < minSamples) return null;
  const mx = xs.reduce((p, c) => p + c, 0) / xs.length;
  const my = ys.reduce((p, c) => p + c, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? round(sxy / Math.sqrt(sxx * syy)) : null;
}

export function correlationText(r: number | null): string {
  if (r == null) return "資料不足";
  const a = Math.abs(r);
  const how = a >= 0.6 ? "高度" : a >= 0.3 ? "中度" : "";
  return how ? `${how}${r > 0 ? "同向" : "反向"}` : "關聯不明顯";
}
