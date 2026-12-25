/**
 * 「數據變化 → 台股產業相對表現」事件研究（設定與方法見 config.ts）。
 * 用法：npx tsx scripts/backtest/macroSector/analyze.ts   （先跑 macro/fetch.ts 與 macroSector/fetch.ts）
 * 輸出：
 *  - src/lib/global/macroSectorRules.ts（產生檔：門檻＋通過驗證的規則，正式站即時判斷與畫面、AI 讀這一份）
 *  - docs/backtest/2026-12-macro-sector.md（全部數字的來源）
 */
import fs from "node:fs";
import path from "node:path";
import { loadSeries } from "../macro/fetch";
import { stockId } from "./fetch";
import { classify, dailyChange, transformLowFreq } from "@/lib/global/macroSectorCalc";
import { BUCKET_PCT, DRIVERS, HORIZON, MIN_EFFECT_PCT, MIN_TEST_T, MIN_TRAIN_T, SECTORS, SIGNAL_DAYS, TEST_START, TRAIN_END, TRAIN_START, type DriverDef } from "./config";

type S = [string, number][];
const ld = (id: string): S => {
  const s = loadSeries(id);
  if (!s || s.length === 0) throw new Error(`缺資料 ${id}，請先跑 fetch`);
  return s;
};
const shiftDate = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** 有序序列：取日期 ≤ d 的最後一筆（二分搜尋） */
function asOf(s: S, d: string): number | null {
  let lo = 0, hi = s.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s[mid][0] <= d) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans < 0 ? null : s[ans][1];
}

// ---------- 交易日曆與基準 ----------
const twii = ld("TWII");
const cal = twii.map(([d]) => d).filter((d) => d >= "2009-01-01");
const twiiMap = new Map(twii);

/** 產業等權指數：每天成分股（前後兩天都有收盤的）日報酬平均，累乘 */
function sectorIndex(symbols: string[]): Map<string, number> {
  const series = symbols.map((s) => new Map(loadSeries(stockId(s)) ?? []));
  const out = new Map<string, number>();
  let level = 100;
  for (let i = 0; i < cal.length; i++) {
    if (i > 0) {
      const rets: number[] = [];
      for (const m of series) {
        const a = m.get(cal[i - 1]), b = m.get(cal[i]);
        if (a && b && a > 0) rets.push(b / a - 1);
      }
      if (rets.length) level *= 1 + rets.reduce((x, y) => x + y, 0) / rets.length;
    }
    out.set(cal[i], level);
  }
  return out;
}

// ---------- 驅動因子訊號（只用當時已公布的值） ----------
export function driverSignals(d: DriverDef): Map<string, number> {
  const raw = ld(d.series);
  const out = new Map<string, number>();
  if (d.freq === "D") {
    for (let i = SIGNAL_DAYS; i < cal.length; i++) {
      const now = asOf(raw, shiftDate(cal[i], -d.lagDays));
      const then = asOf(raw, shiftDate(cal[i - SIGNAL_DAYS], -d.lagDays));
      if (now == null || then == null) continue;
      const v = dailyChange(d.kind, now, then);
      if (v != null) out.set(cal[i], v);
    }
    return out;
  }
  const tr = transformLowFreq(d, raw);
  for (const day of cal) {
    const v = asOf(tr, shiftDate(day, -d.lagDays));
    if (v != null) out.set(day, v);
  }
  return out;
}

// ---------- 統計 ----------
interface Stat { n: number; mean: number; t: number; hit: number }
function stat(xs: number[]): Stat | null {
  if (xs.length < HORIZON * 3) return null;
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const neff = n / HORIZON;
  const t = sd > 0 ? mean / (sd / Math.sqrt(neff)) : 0;
  const hit = xs.filter((x) => Math.sign(x) === Math.sign(mean)).length / n;
  return { n, mean: +mean.toFixed(2), t: +t.toFixed(2), hit: +(hit * 100).toFixed(0) };
}
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};

// ---------- 主程式 ----------
const calIndex = new Map(cal.map((d, i) => [d, i]));
const fwd = (m: Map<string, number>, d: string): number | null => {
  const i = calIndex.get(d)!;
  if (i + HORIZON >= cal.length) return null;
  const a = m.get(d), b = m.get(cal[i + HORIZON]);
  return a && b ? (b / a - 1) * 100 : null;
};

const sectorIdx = new Map(SECTORS.map((s) => [s.id, sectorIndex(s.symbols)]));
const inTrain = (d: string) => d >= TRAIN_START && d <= TRAIN_END && (calIndex.get(d)! + HORIZON < cal.length) && cal[calIndex.get(d)! + HORIZON] <= TRAIN_END;
const inTest = (d: string) => d >= TEST_START;

/** 每個產業每天的未來 HORIZON 日超額（產業 − 加權） */
const excess = new Map<string, Map<string, number>>();
for (const s of SECTORS) {
  const m = new Map<string, number>();
  for (const d of cal) {
    const a = fwd(sectorIdx.get(s.id)!, d), b = fwd(twiiMap, d);
    if (a != null && b != null) m.set(d, a - b);
  }
  excess.set(s.id, m);
}
const periodMean = (m: Map<string, number>, ok: (d: string) => boolean) => {
  const xs = [...m].filter(([d]) => ok(d)).map(([, v]) => v);
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
};

export interface RuleOut {
  driver: string; dir: "up" | "down"; sector: string;
  train: Stat; test: Stat | null; verified: boolean;
}
const rules: RuleOut[] = [];
const allPairs: RuleOut[] = [];
const consistent: RuleOut[] = [];
const thresholds: Record<string, { low: number; high: number; unit: string }> = {};
const lines: string[] = [];

for (const d of DRIVERS) {
  let sig: Map<string, number>;
  try { sig = driverSignals(d); } catch (e) { lines.push(`- ${d.name}：${(e as Error).message}`); continue; }
  const trainVals = [...sig].filter(([day]) => inTrain(day)).map(([, v]) => v);
  if (trainVals.length < 500) { lines.push(`- ${d.name}：訓練期樣本不足（${trainVals.length}）`); continue; }
  const low = quantile(trainVals, BUCKET_PCT), high = quantile(trainVals, 1 - BUCKET_PCT);
  thresholds[d.id] = { low: +low.toFixed(4), high: +high.toFixed(4), unit: d.unit };
  for (const s of SECTORS) {
    const ex = excess.get(s.id)!;
    const baseTrain = periodMean(ex, inTrain), baseTest = periodMean(ex, inTest);
    for (const dir of ["up", "down"] as const) {
      const hitDay = (v: number) => classify(v, { low, high }) === dir;
      const pick = (ok: (day: string) => boolean, base: number) =>
        [...sig].filter(([day, v]) => ok(day) && hitDay(v) && ex.has(day)).map(([day]) => ex.get(day)! - base);
      const tr = stat(pick(inTrain, baseTrain));
      if (!tr) continue;
      const te = stat(pick(inTest, baseTest));
      allPairs.push({ driver: d.id, dir, sector: s.id, train: tr, test: te, verified: false });
      // 參考級（2026-12-25 看過結果後加的第二級，畫面標「統計不夠強，僅供參考」）：前後兩段同方向、各自 |平均|≥1％ 且 |t|≥1
      if (te && Math.sign(te.mean) === Math.sign(tr.mean) && Math.abs(tr.mean) >= MIN_EFFECT_PCT && Math.abs(te.mean) >= MIN_EFFECT_PCT && Math.abs(tr.t) >= 1 && Math.abs(te.t) >= 1) {
        const strict = Math.abs(tr.t) >= MIN_TRAIN_T && Math.abs(te.t) >= MIN_TEST_T;
        if (!strict) consistent.push({ driver: d.id, dir, sector: s.id, train: tr, test: te, verified: false });
      }
      const pass = Math.abs(tr.t) >= MIN_TRAIN_T && Math.abs(tr.mean) >= MIN_EFFECT_PCT;
      if (!pass) continue;
      const verified = !!te && Math.sign(te.mean) === Math.sign(tr.mean) && Math.abs(te.t) >= MIN_TEST_T;
      rules.push({ driver: d.id, dir, sector: s.id, train: tr, test: te, verified });
    }
  }
}

// ---------- 輸出 ----------
const today = new Date().toISOString().slice(0, 10);
const verified = rules.filter((r) => r.verified);
const name = (id: string) => DRIVERS.find((d) => d.id === id)?.name ?? id;
const sec = (id: string) => SECTORS.find((s) => s.id === id)?.name ?? id;
const fmtStat = (s: Stat | null) => (s ? `${s.mean > 0 ? "+" : ""}${s.mean}%（t ${s.t}、勝率 ${s.hit}%、${s.n} 天）` : "樣本不足");

const md = [
  `# 數據變化 → 台股產業相對表現（${today} 產生）`,
  "",
  `方法：驅動因子近 ${SIGNAL_DAYS} 個交易日變化落在訓練期（${TRAIN_START}～${TRAIN_END}）前／後 ${BUCKET_PCT * 100}％時，各產業未來 ${HORIZON} 個交易日「相對加權指數的超額報酬」比該產業同期平常多或少多少（異常超額）。訓練期 |t|≥${MIN_TRAIN_T} 且 |效果|≥${MIN_EFFECT_PCT}% 才列入候選；${TEST_START} 起樣本外同方向且 |t|≥${MIN_TEST_T} 才算已驗證。t 已做重疊修正（有效樣本＝天數÷${HORIZON}）。`,
  "",
  "限制：產業籃子是現存大型代表股（存活者偏差，只比較條件期間 vs 平常的差）；一次檢定很多組合，即使樣本外驗證仍可能有少數是巧合；過去關係不保證未來。",
  "",
  `檢定組合 ${allPairs.length} 組；候選 ${rules.length} 條、已驗證 ${verified.length} 條；參考級（兩段同方向、各 |平均|≥1％、|t|≥1）${consistent.length} 條。`,
  "",
  "參考級是看過結果後才加的第二級（嚴格標準沒有任何規則通過），畫面一律標「統計不夠強，僅供參考」，不當成已驗證。",
  "",
  "## 參考級（兩段期間方向一致）",
  "",
  "| 數據 | 變化 | 產業 | 訓練期 | 樣本外 |",
  "|---|---|---|---|---|",
  ...consistent.map((r) => `| ${name(r.driver)} | ${r.dir === "up" ? "大漲" : "大跌"} | ${sec(r.sector)} | ${fmtStat(r.train)} | ${fmtStat(r.test)} |`),
  "",
  "## 已驗證",
  "",
  "| 數據 | 變化 | 產業 | 訓練期 | 樣本外 |",
  "|---|---|---|---|---|",
  ...verified.map((r) => `| ${name(r.driver)} | ${r.dir === "up" ? "大漲" : "大跌"} | ${sec(r.sector)} | ${fmtStat(r.train)} | ${fmtStat(r.test)} |`),
  "",
  "## 訓練期顯著、樣本外沒通過（不採用）",
  "",
  "| 數據 | 變化 | 產業 | 訓練期 | 樣本外 |",
  "|---|---|---|---|---|",
  ...rules.filter((r) => !r.verified).map((r) => `| ${name(r.driver)} | ${r.dir === "up" ? "大漲" : "大跌"} | ${sec(r.sector)} | ${fmtStat(r.train)} | ${fmtStat(r.test)} |`),
  "",
  "## 門檻（訓練期分位數）",
  "",
  ...Object.entries(thresholds).map(([k, v]) => `- ${name(k)}：近 ${SIGNAL_DAYS} 日變化 ≤ ${v.low}${v.unit}＝大跌；≥ ${v.high}${v.unit}＝大漲`),
  ...(lines.length ? ["", "## 略過", "", ...lines] : []),
  "",
].join("\n");
fs.mkdirSync(path.join(process.cwd(), "docs", "backtest"), { recursive: true });
fs.writeFileSync(path.join(process.cwd(), "docs", "backtest", "2026-12-macro-sector.md"), md);

const ts = [
  "/**",
  ` * 數據變化 → 台股產業相對表現的回測結果（${today} 由 scripts/backtest/macroSector/analyze.ts 產生，不要手改）。`,
  " * 方法與全部數字：docs/backtest/2026-12-macro-sector.md。level＝verified（嚴格標準通過）或 reference（兩段期間同方向、統計不夠強）；邏輯在 macroSector.ts。",
  " */",
  `export const MACRO_SECTOR_META = ${JSON.stringify({ generated: today, signalDays: SIGNAL_DAYS, horizon: HORIZON, train: [TRAIN_START, TRAIN_END], testStart: TEST_START, pairs: allPairs.length, candidates: rules.length, verified: verified.length, reference: consistent.length })} as const;`,
  "",
  `export const MACRO_SECTOR_THRESHOLDS: Readonly<Record<string, { low: number; high: number; unit: string }>> = ${JSON.stringify(thresholds, null, 2)};`,
  "",
  "export interface MacroSectorRule { driver: string; dir: \"up\" | \"down\"; sector: string; level: \"verified\" | \"reference\"; train: { n: number; mean: number; t: number; hit: number }; test: { n: number; mean: number; t: number; hit: number } }",
  "",
  `export const MACRO_SECTOR_RULES: readonly MacroSectorRule[] = ${JSON.stringify([...verified.map((r) => ({ ...r, level: "verified" })), ...consistent.map((r) => ({ ...r, level: "reference" }))].map(({ driver, dir, sector, level, train, test }) => ({ driver, dir, sector, level, train, test })), null, 2)};`,
  "",
].join("\n");
fs.writeFileSync(path.join(process.cwd(), "src", "lib", "global", "macroSectorRules.ts"), ts);
console.log(`組合 ${allPairs.length}、候選 ${rules.length}、已驗證 ${verified.length}、參考 ${consistent.length}`);
for (const r of consistent) console.log(`參考\t${name(r.driver)}\t${r.dir}\t${sec(r.sector)}\t${fmtStat(r.train)}\t${fmtStat(r.test)}`);
for (const r of verified) console.log(`${name(r.driver)}\t${r.dir}\t${sec(r.sector)}\t${fmtStat(r.train)}\t${fmtStat(r.test)}`);
if (lines.length) console.log(lines.join("\n"));
if (process.argv.includes("--top")) {
  console.log("訓練期 |t| 前 30 名（不論門檻）：");
  for (const r of [...allPairs].sort((a, b) => Math.abs(b.train.t) - Math.abs(a.train.t)).slice(0, 30)) console.log(`${name(r.driver)}\t${r.dir}\t${sec(r.sector)}\t${fmtStat(r.train)}\t${fmtStat(r.test)}`);
}
