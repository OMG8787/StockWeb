/**
 * 推薦品質研究（2026-12-22 使用者：「為何這麼久了操作還是輸大盤、還是輸 0050」「推薦清單推薦超多，成功率不高，
 * 就 1-2 個成功暴漲，但是其他賠很慘」）。報告：docs/backtest/2026-12-rec-quality.md。
 *
 *   npx tsx scripts/backtest/wideFetch.ts --only=selection && npx tsx scripts/backtest/wideFetch.ts --only=charts
 *   npx tsx scripts/backtest/regimeFetch.ts --only=selection && npx tsx scripts/backtest/regimeFetch.ts --only=charts
 *   npx tsx scripts/backtest/dailyChipsFetch.ts is && npx tsx scripts/backtest/dailyChipsFetch.ts oos
 *   npx tsx scripts/backtest/recQuality.ts [is|oos|both]
 *
 * 方法：每個交易日都用正式評等核心 computeRatingCore()（籌碼單日＋連續 2 日確認＝正式站設定）評等全股票池，
 * 用正式站的排序函式 selectPickGroups() 排出「AI 建議名單」，模擬推薦紀錄（rec-ledger）：某檔「新進入名單」就記一筆，
 * 下一個交易日開盤買進；固定持有 5／10／20 日的報酬，以及「照建議停損」（收盤跌破停損價以收盤賣、最多持有 20 日）的報酬。
 * 同一檔還在持有中（照建議操作尚未出場）時不重複記。
 *
 * 事先登錄的比較（2026-12-22 17:00 寫下，跑出任何結果之前；之後不調參）：
 *  - V0 現行：名單前 20 檔、停損＝評等出場價（價位框架的遠端支撐）、無大盤濾網
 *  - V1 只縮檔數：前 5 檔
 *  - V2 品質門檻：排除把握程度「低」
 *  - V3 近端停損：停損＝computeHoldingStop（MA10／MA20／近10日低中離現價最近、最多 8%），進場時算一次
 *  - V4 近端移動停損：同 V3，之後每天依新收盤重算、只往上調
 *  - V5 大盤濾網：加權指數收盤 < 60 日均線 → 暫停新推薦
 *  - V6 大盤濾網（溫和）：加權指數收盤 < 60 日均線 → 名單最多 2 檔
 *  - C1 組合：前 10 檔＋V2＋V4＋V5
 *  - C2 組合：前 10 檔＋V2＋V4＋V6
 *  - C3 組合（自我訓練）：C2，但排序改用 walk-forward 學到的權重（只用訊號日前已實現的 20 日超額訓練）
 *  - C2-5／C3-5：同 C2／C3，前 5 檔（使用者預設檔數）
 * 上線條件（派工單定的）：樣本外 2022～2024 的 20 日超額與最大虧損都比 V0 好，且仍有足夠檔數（列每日平均新推薦數與名單長度）。
 */
import type { Candle, Chips } from "@/lib/data/types";
import { computeRatingCore } from "@/lib/ai/ratingCore";
import type { ConfirmState } from "@/lib/ai/ratingStability";
import { ACTIVE_CHASE_GUARDS } from "@/lib/ai/chaseGuards";
import { ratingConfidence, type SiteRating } from "@/lib/ai/siteRating";
import { selectPickGroups } from "@/lib/ai/actionPicks";
import { computeHoldingStop } from "@/lib/ai/holdingStop";
import fs from "node:fs";
import path from "node:path";
import type { Tier } from "./wideData";
import { IS, OOS, type PeriodConfig } from "./regimeConfig";
import { buildUniverseFor, loadCandlesFor } from "./regimeData";
import { ROUND_TRIP_COST_PCT } from "./wideConfig";

/** 樣本內延長到 2026-12（含實際推薦紀錄的空頭期）；報告另把 2026-09 之後拆成「近期」一段。 */
export const IS_EXT: PeriodConfig = { ...IS, label: "樣本內 2024-10～2026-12", signalEnd: "2026-12-18" };
export const RECENT_FROM = "2026-09-01";
const HS = [5, 10, 20] as const;
const MAX_HOLD = 20;

export interface DayChips { date: string; inst: number; foreign: number; trust: number }
export function loadDailyChips(p: PeriodConfig, sym: string): DayChips[] | null {
  const fn = path.join(p.cacheDir, "daily-chips", `${sym}.json`);
  if (!fs.existsSync(fn)) return null;
  const d = JSON.parse(fs.readFileSync(fn, "utf8")) as { rows: DayChips[] };
  return d.rows?.length ? d.rows : null;
}

/** 一檔一天的評等（只留模擬要用的欄位）。 */
export interface Row {
  sym: string;
  tier: Tier;
  date: string;
  i: number;
  rating: SiteRating;
  conf: "高" | "中" | "低" | null;
  /** 改版前的評等出場價（價位框架的遠端支撐：支撐區下緣再往下），V0 用；取 ratingPriceFramework 留下的 zoneExit */
  farExit: number | null;
  feats: number[];
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const median = (v: number[]) => {
  if (!v.length) return NaN;
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
function nwT(series: number[], lag: number): number {
  const T = series.length;
  const mu = mean(series);
  if (T < 4) return NaN;
  const L = Math.ceil(lag);
  const dev = series.map((x) => x - mu);
  const gamma = (l: number) => dev.slice(l).reduce((a, x, k) => a + x * dev[k], 0) / T;
  let v = gamma(0);
  for (let l = 1; l <= L; l++) v += 2 * (1 - l / (L + 1)) * gamma(l);
  return v > 0 ? mu / Math.sqrt(v / T) : NaN;
}

/** 自我訓練的特徵（全部是訊號日當天以前就知道的）。 */
const FEAT_NAMES = ["常數", "支持面向數", "不支持面向數", "連續建議買進天數/10", "現價偏高(附拉回加碼價)", "短線急漲提示", "RSI/100", "5日漲幅/10", "20日漲幅/20", "MA20乖離/10", "MA60乖離/20", "加權60日報酬/10"];
function featuresOf(r: SiteRating, chase: { rsi: number | null; ret5: number | null; ret20: number | null; ma20BiasPct: number | null; ma60BiasPct: number | null } | null, m60: number | null): number[] {
  const z = (x: number | null | undefined, d: number) => (x == null || !Number.isFinite(x) ? 0 : x / d);
  return [
    1,
    r.supportCount,
    r.againstCount,
    Math.min(3, (r.confirmState?.streak ?? 1) / 10),
    r.pullbackAdd != null ? 1 : 0,
    r.riskNote && /急漲|漲幅/.test(r.riskNote) ? 1 : 0,
    z(chase?.rsi, 100),
    z(chase?.ret5, 10),
    z(chase?.ret20, 20),
    z(chase?.ma20BiasPct, 10),
    z(chase?.ma60BiasPct, 20),
    z(m60, 10),
  ];
}

export interface PeriodData {
  p: PeriodConfig;
  cal: string[];
  rowsByDate: Map<string, Row[]>;
  candles: Map<string, Candle[]>;
  tierOf: Map<string, Tier>;
  /** 加權指數收盤 < MA60 的日子 */
  weak: Set<string>;
  /** 加權指數收盤 < MA200 的日子（事後補充，參考 docs/backtest/2026-12-macro-regime.md） */
  weak200: Set<string>;
  bench: Candle[];
  /** 同日同層級平均（固定持有 h 日，隔日開盤進場） */
  tierAvg: Map<string, number>;
  used: number;
  /** 每檔每天的持有評等（simRules.ts 組合規則回測用：持有中評等轉弱、建議出場）：sym → date → holdingCode */
  holdBy: Map<string, Map<string, SiteRating["holdingCode"]>>;
}

const fwd = (cs: Candle[], i: number, h: number) => (cs[i + 1] && cs[i + h] ? (cs[i + h].close / cs[i + 1].open - 1) * 100 : null);

export function loadPeriod(p: PeriodConfig): PeriodData {
  const { universe } = buildUniverseFor(p);
  const cal = loadCandlesFor(p, "2330")!.map((c) => c.time).filter((d) => d >= p.signalStart && d <= p.signalEnd);
  const twii = loadCandlesFor(p, "_TWII")!;
  const bench = loadCandlesFor(p, "_0050")!;
  const ret60 = new Map<string, number>();
  const weak = new Set<string>();
  const weak200 = new Set<string>();
  twii.forEach((c, k) => {
    if (k >= 60) ret60.set(c.time, (c.close / twii[k - 60].close - 1) * 100);
    if (k >= 59) {
      const ma60 = twii.slice(k - 59, k + 1).reduce((a, x) => a + x.close, 0) / 60;
      if (c.close < ma60) weak.add(c.time);
    }
  });
  // 200 日線要更長的指數日K（_TWII_long.json：Yahoo ^TWII 2020-06 起，手動下載到快取資料夾；沒有就用 _TWII，期初幾個月沒有值）
  const twiiLong = loadCandlesFor(p, "_TWII_long") ?? twii;
  twiiLong.forEach((c, k) => {
    if (k >= 199 && c.close < twiiLong.slice(k - 199, k + 1).reduce((a, x) => a + x.close, 0) / 200) weak200.add(c.time);
  });
  const rowsByDate = new Map<string, Row[]>(cal.map((d) => [d, []]));
  const candles = new Map<string, Candle[]>();
  const tierOf = new Map<string, Tier>();
  const tierAcc = new Map<string, number[]>();
  const holdBy = new Map<string, Map<string, SiteRating["holdingCode"]>>();
  let used = 0;
  for (const u of universe) {
    const cs = loadCandlesFor(p, u.sym);
    const dc = loadDailyChips(p, u.sym);
    if (!cs || !dc) continue;
    used++;
    candles.set(u.sym, cs);
    tierOf.set(u.sym, u.tier);
    const cIdx = new Map(cs.map((c, i) => [c.time, i]));
    const chipDates = dc.map((r) => r.date);
    let j = -1;
    let prev: ConfirmState | null = null;
    const hb = new Map<string, SiteRating["holdingCode"]>();
    holdBy.set(u.sym, hb);
    for (const date of cal) {
      const i = cIdx.get(date);
      if (i == null || i < 63 || cs[i].volume === 0) continue;
      for (const h of HS) {
        const r = fwd(cs, i, h);
        if (r != null) tierAcc.set(`${date}|${u.tier}|${h}`, [...(tierAcc.get(`${date}|${u.tier}|${h}`) ?? []), r]);
      }
      while (j + 1 < chipDates.length && chipDates[j + 1] <= date) j++;
      const hasToday = j >= 0 && chipDates[j] === date;
      const hist = cs.slice(0, i + 1);
      const chips: Chips | null = hasToday ? { institutionalNetShares: dc[j].inst, foreignNetShares: dc[j].foreign, trustNetShares: dc[j].trust } : null;
      const core = computeRatingCore({
        symbol: u.sym, name: u.name, price: cs[i].close, market: "TW", candles: hist.slice(-63), chaseCandles: hist, asOfDay: date, chips,
        guards: ACTIVE_CHASE_GUARDS, marketRet60Pct: ret60.get(date) ?? null, confirmPrev: prev,
      });
      prev = core.rating.confirmState ?? null;
      hb.set(date, core.rating.holdingCode);
      if (core.rating.code !== "buy") continue;
      rowsByDate.get(date)!.push({
        sym: u.sym, tier: u.tier, date, i, rating: core.rating,
        conf: ratingConfidence(core.rating)?.level ?? null,
        farExit: core.framework?.zoneExit?.price ?? null,
        feats: featuresOf(core.rating, core.chase, ret60.get(date) ?? null),
      });
    }
  }
  const tierAvg = new Map<string, number>();
  for (const [k, v] of tierAcc) tierAvg.set(k, mean(v));
  return { p, cal, rowsByDate, candles, tierOf, weak, weak200, bench, tierAvg, used, holdBy };
}

// ── 自我訓練：walk-forward 嶺迴歸（訊號日前「20 日超額已實現」的建議買進列當訓練資料） ──
function ridge(X: number[][], y: number[], lambda = 5): number[] {
  const k = X[0].length;
  const A = Array.from({ length: k }, (_, a) => Array.from({ length: k }, (_, b) => X.reduce((s, x) => s + x[a] * x[b], 0) + (a === b && a > 0 ? lambda : 0)));
  const bv = Array.from({ length: k }, (_, a) => X.reduce((s, x, n) => s + x[a] * y[n], 0));
  // 高斯消去
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    [bv[c], bv[piv]] = [bv[piv], bv[c]];
    if (Math.abs(A[c][c]) < 1e-12) continue;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let cc = c; cc < k; cc++) A[r][cc] -= f * A[c][cc];
      bv[r] -= f * bv[c];
    }
  }
  return bv.map((v, c) => (Math.abs(A[c][c]) < 1e-12 ? 0 : v / A[c][c]));
}

/** 每個月初重新訓練一次；訓練資料＝訊號日 ≤ 月初往前 21 個交易日（20 日報酬已實現）、最多往前 500 個交易日。 */
export function learnedScores(d: PeriodData): { score: Map<string, number>; weights: Array<{ month: string; w: number[]; n: number }> } {
  const score = new Map<string, number>();
  const weights: Array<{ month: string; w: number[]; n: number }> = [];
  const label = (r: Row) => {
    const cs = d.candles.get(r.sym)!;
    const x = fwd(cs, r.i, 20);
    const avg = d.tierAvg.get(`${r.date}|${r.tier}|20`);
    return x == null || avg == null ? null : x - avg;
  };
  let w: number[] | null = null;
  let month = "";
  d.cal.forEach((date, k) => {
    if (date.slice(0, 7) !== month) {
      month = date.slice(0, 7);
      const trainDates = d.cal.slice(Math.max(0, k - 21 - 500), Math.max(0, k - 21));
      const X: number[][] = [];
      const y: number[] = [];
      for (const td of trainDates) for (const r of d.rowsByDate.get(td) ?? []) {
        const l = label(r);
        if (l != null) {
          X.push(r.feats);
          y.push(Math.max(-30, Math.min(30, l)));
        }
      }
      w = X.length >= 300 ? ridge(X, y) : null;
      if (w) weights.push({ month, w, n: X.length });
    }
    for (const r of d.rowsByDate.get(date) ?? []) if (w) score.set(`${r.sym}|${date}`, r.feats.reduce((s, f, n) => s + f * w![n], 0));
  });
  return { score, weights };
}

export interface Policy {
  key: string;
  limit: number;
  excludeLow?: boolean;
  stop: "far" | "near" | "trail";
  /** 大盤弱（加權 < MA60）時名單上限；undefined＝不濾 */
  weakLimit?: number;
  /** 弱的定義：ma60（事先登錄）或 ma200（事後補充） */
  weakBy?: "ma60" | "ma200";
  learned?: boolean;
}

export const POLICIES: Policy[] = [
  { key: "V0 現行（前20、遠端出場價）", limit: 20, stop: "far" },
  { key: "V1 前5檔", limit: 5, stop: "far" },
  { key: "V2 排除把握程度低", limit: 20, excludeLow: true, stop: "far" },
  { key: "V3 近端停損", limit: 20, stop: "near" },
  { key: "V4 近端移動停損", limit: 20, stop: "trail" },
  { key: "V5 大盤<MA60暫停", limit: 20, stop: "far", weakLimit: 0 },
  { key: "V6 大盤<MA60最多2檔", limit: 20, stop: "far", weakLimit: 2 },
  { key: "C1 前10＋V2＋V4＋V5", limit: 10, excludeLow: true, stop: "trail", weakLimit: 0 },
  { key: "C2 前10＋V2＋V4＋V6", limit: 10, excludeLow: true, stop: "trail", weakLimit: 2 },
  { key: "C3 C2＋自我訓練排序", limit: 10, excludeLow: true, stop: "trail", weakLimit: 2, learned: true },
  { key: "C2-5 前5＋V2＋V4＋V6", limit: 5, excludeLow: true, stop: "trail", weakLimit: 2 },
  { key: "C3-5 C2-5＋自我訓練排序", limit: 5, excludeLow: true, stop: "trail", weakLimit: 2, learned: true },
  // ↓ 事後補充（看過 D 的總經報告後加入，不屬事先登錄；只當參考）
  { key: "C4 前5＋V4（事後組合）", limit: 5, stop: "trail" },
  { key: "C5 前10＋V4（事後組合）", limit: 10, stop: "trail" },
  { key: "C6 前5＋V4＋V6（事後組合）", limit: 5, stop: "trail", weakLimit: 2 },
  { key: "C7 前10＋V4＋V6（事後組合）", limit: 10, stop: "trail", weakLimit: 2 },
  { key: "C8 V3＋V6（事後組合）", limit: 20, stop: "near", weakLimit: 2 },
  // 2026-12-23 補齊法人資料重跑後加入（事後）：V5 三段組合模擬都最好，看跟近端停損合併會不會更好
  { key: "C9 V3＋V5（事後組合）", limit: 20, stop: "near", weakLimit: 0 },
  { key: "X3 V3＋MA200最多2檔（事後）", limit: 20, stop: "near", weakLimit: 2, weakBy: "ma200" },
  { key: "X1 大盤<MA200最多2檔（事後）", limit: 20, stop: "far", weakLimit: 2, weakBy: "ma200" },
  { key: "X2 前10＋V2＋V4＋MA200最多2檔（事後）", limit: 10, excludeLow: true, stop: "trail", weakLimit: 2, weakBy: "ma200" },
];

export interface Trade {
  date: string;
  sym: string;
  fixed: Record<number, number | null>;
  xTier: Record<number, number | null>;
  xBench: Record<number, number | null>;
  follow: number;
  followX: number;
  held: number;
  /** 照建議操作期間每天的報酬（%）：[日期, 報酬]，進場日＝收盤/開盤−1 並扣來回成本 */
  daily: Array<[string, number]>;
}

export function simulate(d: PeriodData, pol: Policy, learned: Map<string, number>): { trades: Trade[]; listLen: number[] } {
  const trades: Trade[] = [];
  const listLen: number[] = [];
  const benchIdx = new Map(d.bench.map((c, i) => [c.time, i]));
  let prevList = new Set<string>();
  const openUntil = new Map<string, string>(); // sym → 照建議操作出場日
  for (const date of d.cal) {
    let cands = d.rowsByDate.get(date) ?? [];
    if (pol.excludeLow) cands = cands.filter((r) => r.conf !== "低");
    let ranked: Row[];
    if (pol.learned) {
      const s = (r: Row) => learned.get(`${r.sym}|${date}`);
      const all = cands.map((r) => ({ symbol: r.sym, name: r.sym, rating: r.rating, r }));
      const site = selectPickGroups(all, Number.MAX_SAFE_INTEGER).buy.map((x) => x.r);
      ranked = site.every((r) => s(r) != null) ? [...site].sort((a, b) => s(b)! - s(a)!) : site;
    } else ranked = selectPickGroups(cands.map((r) => ({ symbol: r.sym, name: r.sym, rating: r.rating, r })), Number.MAX_SAFE_INTEGER).buy.map((x) => x.r);
    const isWeak = (pol.weakBy === "ma200" ? d.weak200 : d.weak).has(date);
    const cap = pol.weakLimit != null && isWeak ? Math.min(pol.limit, pol.weakLimit) : pol.limit;
    const list = ranked.slice(0, cap);
    listLen.push(list.length);
    const next = new Set(list.map((r) => r.sym));
    for (const r of list) {
      if (prevList.has(r.sym)) continue;
      const until = openUntil.get(r.sym);
      if (until && until >= date) continue;
      const cs = d.candles.get(r.sym)!;
      const i = r.i;
      if (!cs[i + 1]) continue;
      const entry = cs[i + 1].open;
      // 停損
      let stop: number | null =
        pol.stop === "far" ? r.farExit : (computeHoldingStop({ candles: cs.slice(0, i + 1), price: cs[i].close, market: "TW" })?.price ?? null);
      let exitK = -1;
      let exitPx = NaN;
      for (let k = i + 1; k <= i + MAX_HOLD && k < cs.length; k++) {
        if (stop != null && cs[k].close <= stop) {
          exitK = k;
          exitPx = cs[k].close;
          break;
        }
        if (k === i + MAX_HOLD) {
          exitK = k;
          exitPx = cs[k].close;
          break;
        }
        if (pol.stop === "trail") {
          const ns = computeHoldingStop({ candles: cs.slice(0, k + 1), price: cs[k].close, market: "TW" })?.price ?? null;
          if (ns != null && (stop == null || ns > stop)) stop = ns;
        }
      }
      if (exitK < 0) continue; // 資料不足（期末）
      openUntil.set(r.sym, cs[exitK].time);
      const follow = (exitPx / entry - 1) * 100 - ROUND_TRIP_COST_PCT;
      const bi = benchIdx.get(cs[i + 1].time);
      const be = benchIdx.get(cs[exitK].time);
      const benchFollow = bi != null && be != null ? (d.bench[be].close / d.bench[bi].open - 1) * 100 : 0;
      const fixed: Record<number, number | null> = {};
      const xTier: Record<number, number | null> = {};
      const xBench: Record<number, number | null> = {};
      for (const h of HS) {
        const f = fwd(cs, i, h);
        fixed[h] = f;
        const avg = d.tierAvg.get(`${date}|${r.tier}|${h}`);
        xTier[h] = f != null && avg != null ? f - avg : null;
        const b0 = bi;
        const bh = cs[i + h] ? benchIdx.get(cs[i + h].time) : undefined;
        xBench[h] = f != null && b0 != null && bh != null ? f - (d.bench[bh].close / d.bench[b0].open - 1) * 100 : null;
      }
      const daily: Array<[string, number]> = [];
      for (let k = i + 1; k <= exitK; k++) {
        const base = k === i + 1 ? cs[k].open : cs[k - 1].close;
        daily.push([cs[k].time, (cs[k].close / base - 1) * 100 - (k === i + 1 ? ROUND_TRIP_COST_PCT : 0)]);
      }
      trades.push({ date, sym: r.sym, fixed, xTier, xBench, follow, followX: follow + ROUND_TRIP_COST_PCT - benchFollow, held: exitK - i, daily });
    }
    prevList = next;
  }
  return { trades, listLen };
}

const f2 = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(2)}` : "—");
const f1 = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(1)}` : "—");

/** 以訊號日為單位的平均序列算 NW t（20 日持有互相重疊，落後期數＝持有日數）。 */
function dailyT(trades: Trade[], get: (t: Trade) => number | null, lag: number): number {
  const by = new Map<string, number[]>();
  for (const t of trades) {
    const v = get(t);
    if (v != null) by.set(t.date, [...(by.get(t.date) ?? []), v]);
  }
  return nwT([...by.keys()].sort().map((k) => mean(by.get(k)!)), lag);
}

/**
 * 組合模擬（照建議操作）：資金分成 slots 份（＝方案的名單上限），每檔部位固定 1 份，空著的份數＝現金；
 * 同時持有超過 slots 檔時（移出名單但還沒出場）改成等權分配。回傳累積報酬與最大回撤（%）。
 */
/** idle：空位的報酬來源（undefined＝現金 0%）；回傳某日空位的日報酬 %（2026-12-26 加：分辨「選股不夠好」與「資金沒滿倉」） */
export function portfolioStats(trades: Trade[], dates: string[], slots: number, idle?: (date: string) => number, navOut?: number[]): { total: number; mdd: number; invested: number } {
  const by = new Map<string, number[]>();
  for (const t of trades) for (const [d, r] of t.daily) by.set(d, [...(by.get(d) ?? []), r]);
  let nav = 1, peak = 1, mdd = 0, inv = 0;
  for (const d of dates) {
    const rs = by.get(d) ?? [];
    if (rs.length) inv += Math.min(1, rs.length / slots);
    const free = Math.max(0, slots - rs.length);
    nav *= 1 + (rs.reduce((a, b) => a + b, 0) + (idle ? free * idle(d) : 0)) / Math.max(slots, rs.length) / 100;
    navOut?.push(nav);
    peak = Math.max(peak, nav);
    mdd = Math.min(mdd, (nav / peak - 1) * 100);
  }
  return { total: (nav - 1) * 100, mdd, invested: (inv / Math.max(1, dates.length)) * 100 };
}

function benchStats(bench: Candle[], dates: string[]): { total: number; mdd: number } {
  const bi = new Map(bench.map((c) => [c.time, c.close]));
  const cl = dates.map((d) => bi.get(d)).filter((x): x is number => x != null);
  let peak = cl[0] ?? 1, mdd = 0;
  for (const c of cl) {
    peak = Math.max(peak, c);
    mdd = Math.min(mdd, (c / peak - 1) * 100);
  }
  return { total: cl.length ? (cl[cl.length - 1] / cl[0] - 1) * 100 : NaN, mdd };
}

function report(label: string, d: PeriodData, sims: Array<{ pol: Policy; trades: Trade[]; listLen: number[] }>, from: string, to: string) {
  const days = d.cal.filter((x) => x >= from && x <= to).length;
  const weakDays = d.cal.filter((x) => x >= from && x <= to && d.weak.has(x)).length;
  console.log(`\n## ${label}（${d.used} 檔、${days} 個交易日、大盤<MA60 ${weakDays} 天＝${((weakDays / Math.max(1, days)) * 100).toFixed(0)}%）\n`);
  console.log("### 固定持有（隔日開盤買、第 h 日收盤賣，未扣成本）\n");
  console.log("| 方案 | 每日新推薦 | 平均名單長度 | 筆數 | 5日 勝率／平均／中位 | 10日 勝率／平均／中位 | 20日 勝率／平均／中位／最差 | 20日超額 同層級（t） | 20日超額 0050（t） |");
  console.log("|---|---:|---:|---:|---|---|---|---|---|");
  const sel = (s: (typeof sims)[number]) => s.trades.filter((t) => t.date >= from && t.date <= to);
  for (const s of sims) {
    const ts = sel(s);
    const ll = s.listLen.filter((_, k) => d.cal[k] >= from && d.cal[k] <= to);
    const cell = (h: number, worst = false) => {
      const v = ts.map((t) => t.fixed[h]).filter((x): x is number => x != null);
      return `${((v.filter((x) => x > 0).length / Math.max(1, v.length)) * 100).toFixed(0)}%／${f2(mean(v))}／${f2(median(v))}${worst ? `／${f1(Math.min(...v))}` : ""}`;
    };
    const xt = ts.map((t) => t.xTier[20]).filter((x): x is number => x != null);
    const xb = ts.map((t) => t.xBench[20]).filter((x): x is number => x != null);
    console.log(
      `| ${s.pol.key} | ${(ts.length / Math.max(1, days)).toFixed(2)} | ${mean(ll).toFixed(1)} | ${ts.length} | ${cell(5)} | ${cell(10)} | ${cell(20, true)} | ${f2(mean(xt))}（${f2(dailyT(ts, (t) => t.xTier[20], 20))}） | ${f2(mean(xb))}（${f2(dailyT(ts, (t) => t.xBench[20], 20))}） |`
    );
  }
  console.log("\n### 照建議操作（含停損；收盤跌破停損價以收盤賣，最多持有 20 日；扣來回成本 0.4%）\n");
  console.log("| 方案 | 筆數 | 勝率 | 平均 | 中位 | 最差 | 平均持有日 | 相對 0050 同期（t） | 5%分位 | 去掉最好5%後平均 |");
  console.log("|---|---:|---:|---:|---:|---:|---:|---|---:|---:|");
  for (const s of sims) {
    const ts = sel(s);
    const v = ts.map((t) => t.follow).sort((a, b) => a - b);
    const cut = v.slice(0, Math.max(1, Math.floor(v.length * 0.95)));
    console.log(
      `| ${s.pol.key} | ${v.length} | ${((v.filter((x) => x > 0).length / Math.max(1, v.length)) * 100).toFixed(1)}% | ${f2(mean(v))} | ${f2(median(v))} | ${f1(v[0])} | ${mean(ts.map((t) => t.held)).toFixed(1)} | ${f2(mean(ts.map((t) => t.followX)))}（${f2(dailyT(ts, (t) => t.followX, 20))}） | ${f1(v[Math.floor(v.length * 0.05)])} | ${f2(mean(cut))} |`
    );
  }
}

function run(p: PeriodConfig, splits: Array<[string, string, string]>) {
  const t0 = Date.now();
  const d = loadPeriod(p);
  console.error(`${p.label} 評等完成 ${((Date.now() - t0) / 1000).toFixed(0)}s，${d.used} 檔`);
  const { score, weights } = learnedScores(d);
  const sims = POLICIES.map((pol) => ({ pol, ...simulate(d, pol, score) }));
  for (const [label, from, to] of splits) {
    report(label, d, sims, from, to);
    const dates = d.cal.filter((x) => x >= from && x <= to);
    const b = benchStats(d.bench, dates);
    console.log(`\n### 組合模擬（照建議操作；資金分成「名單上限」份、每檔 1 份、空位＝現金；扣成本）——${label}\n`);
    console.log(`同期 0050 買進持有：累積 ${f1(b.total)}%、最大回撤 ${f1(b.mdd)}%\n`);
    // 空位放 0050：0050 當日報酬（收盤對收盤）；「弱市放現金」＝前一個交易日收盤加權 < MA60 時，當天空位報酬 0
    // （d.weak 是用當天收盤判斷的，直接拿來決定同一天的報酬會偷看未來，所以一定要用前一天的旗標）
    const prevWeak = new Set<string>();
    d.cal.forEach((x, k) => {
      if (k > 0 && d.weak.has(d.cal[k - 1])) prevWeak.add(x);
    });
    const bIdx = d.bench.map((c) => c.time);
    const benchDay = (date: string) => {
      const k = bIdx.indexOf(date);
      return k > 0 ? (d.bench[k].close / d.bench[k - 1].close - 1) * 100 : 0;
    };
    console.log("| 方案 | 累積報酬% | 最大回撤% | 平均資金使用率 | 空位放0050 累積／回撤 | 空位放0050、弱市放現金 累積／回撤 |");
    console.log("|---|---:|---:|---:|---|---|");
    for (const sm of sims) {
      const ts = sm.trades.filter((t) => t.date >= from && t.date <= to);
      const ps = portfolioStats(ts, dates, sm.pol.limit);
      const p1 = portfolioStats(ts, dates, sm.pol.limit, benchDay);
      const p2 = portfolioStats(ts, dates, sm.pol.limit, (x) => (prevWeak.has(x) ? 0 : benchDay(x)));
      console.log(`| ${sm.pol.key} | ${f1(ps.total)} | ${f1(ps.mdd)} | ${ps.invested.toFixed(0)}% | ${f1(p1.total)}／${f1(p1.mdd)} | ${f1(p2.total)}／${f1(p2.mdd)} |`);
    }
    const t1 = portfolioStats([], dates, 1, (x) => (prevWeak.has(x) ? 0 : benchDay(x)));
    console.log(`\n只用大盤濾網持有 0050（前一日加權<MA60 放現金，未扣切換成本）：累積 ${f1(t1.total)}%、最大回撤 ${f1(t1.mdd)}%`);
  }
  if (weights.length) {
    const last = weights[weights.length - 1];
    console.log(`\n### 自我訓練最後一次權重（${last.month}，訓練 ${last.n} 筆；正＝該特徵越大之後 20 日超額越高）\n`);
    console.log(FEAT_NAMES.map((n, k) => `${n} ${f2(last.w[k])}`).join("、"));
  }
}

// 被 simRules.ts import 時不執行（只有直接 npx tsx scripts/backtest/recQuality.ts 才跑）
const isMain = /recQuality\.ts$/.test((process.argv[1] ?? "").replace(/\\/g, "/"));
const which = process.argv[2] ?? "both";
if (isMain && (which === "is" || which === "both"))
  run(IS_EXT, [
    ["樣本內 2024-10～2026-08", "2024-10-01", "2026-08-31"],
    ["近期 2026-09～2026-12（實際推薦紀錄同期）", RECENT_FROM, "2026-12-18"],
  ]);
if (isMain && (which === "oos" || which === "both")) run(OOS, [["樣本外 2022-01～2024-09", "2022-01-01", "2024-09-30"]]);
