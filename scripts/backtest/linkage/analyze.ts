/**
 * 跨指數連動（誰先動、牽動誰）事件研究。設定在 src/lib/global/linkageForecastConfig.ts，判斷異動與量反應的函式在
 * src/lib/global/linkageForecastCalc.ts（正式站每日預測共用同一份）。
 * 用法（定期重跑，建議每季一次）：
 *   npx tsx scripts/backtest/linkage/fetch.ts --force
 *   npx tsx scripts/backtest/linkage/analyze.ts
 * 輸出：
 *  - src/lib/global/linkageForecastRules.ts（產生檔：關係庫＋規則，不要手改）
 *  - docs/backtest/2026-12-cross-asset-linkage.md（全部數字的來源）
 */
import fs from "node:fs";
import path from "node:path";
import { loadSeries } from "../macro/fetch";
import { lkId } from "./fetch";
import { ASSET_BY_KEY } from "@/lib/global/assets";
import { rollAdjusted, benjaminiHochberg, HORIZONS, moveOf, normCdf, pearson, responseAfter, triggersAt, TRIGGER_NAMES, BIG_MOVE_Z, SD_WINDOW, MA_DAYS, MA_BREAK_MIN_Z, type Dir, type Series, type TriggerType } from "@/lib/global/linkageForecastCalc";
import { LINKAGE_ASSETS, LK_MIN_LIFT, LK_MAX_TEST_P, LK_MIN_TEST_LIFT, LK_MIN_TEST_N, LK_MIN_TRAIN_N, LK_TEST_FDR, LK_TEST_START, LK_TRAIN_END, LK_TRAIN_FDR, LK_TRAIN_START, LK_SAME_SOURCE_GROUPS, LK_SYNC_MAX, isSameSource } from "./config";

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const data = new Map<string, Series>();
for (const k of LINKAGE_ASSETS) {
  const rows = loadSeries(lkId(k));
  if (!rows?.length) throw new Error(`缺資料 ${k}，請先跑 fetch`);
  const f = rows.filter(([d, v]) => d >= "2008-01-01" && v > 0);
  data.set(k, rollAdjusted(k, { dates: f.map((r) => r[0]), closes: f.map((r) => r[1]) }));
}
const isRate = (k: string) => !!ASSET_BY_KEY.get(k)!.isRate;
const nm = (k: string) => ASSET_BY_KEY.get(k)!.name;
const unit = (k: string) => (isRate(k) ? "個百分點" : "%");

type Period = "train" | "test";
const periodOf = (d: string): Period | null => (d >= LK_TRAIN_START && d <= LK_TRAIN_END ? "train" : d >= LK_TEST_START ? "test" : null);

// ---------- 異動事件 ----------
interface Ev { date: string; idx: number }
const events = new Map<string, Ev[]>(); // key `${A}|${type}|${dir}`
for (const a of LINKAGE_ASSETS) {
  const s = data.get(a)!;
  for (let i = 0; i < s.dates.length; i++) {
    for (const t of triggersAt(s, i, isRate(a))) {
      const key = `${a}|${t.type}|${t.dir}`;
      if (!events.has(key)) events.set(key, []);
      events.get(key)!.push({ date: s.dates[i], idx: i });
    }
  }
}

// ---------- 基準：被牽動資產任一天之後 h 日上漲／下跌的比例 ----------
const baseRate = new Map<string, { up: number; down: number }>(); // `${B}|${h}|${period}`
for (const b of LINKAGE_ASSETS) {
  const s = data.get(b)!;
  for (const h of HORIZONS) {
    const cnt = { train: { up: 0, down: 0, n: 0 }, test: { up: 0, down: 0, n: 0 } };
    for (let i = 0; i + h < s.dates.length; i++) {
      const p = periodOf(s.dates[i]);
      if (!p || (p === "train" && s.dates[i + h] > LK_TRAIN_END)) continue;
      const m = moveOf(s.closes[i], s.closes[i + h], isRate(b));
      cnt[p].n++;
      if (m > 0) cnt[p].up++;
      else if (m < 0) cnt[p].down++;
    }
    for (const p of ["train", "test"] as const) baseRate.set(`${b}|${h}|${p}`, { up: cnt[p].up / cnt[p].n, down: cnt[p].down / cnt[p].n });
  }
}

// ---------- 每個組合 ----------
interface Stat { n: number; hit: number; base: number; mean: number; z: number; p: number }
interface Combo {
  leader: string; type: TriggerType; dir: Dir; target: string; h: number;
  expect: Dir; train: Stat; test: Stat | null; expectedMove: number | null;
  maxError: number | null; mae: number | null;
  candidate: boolean; verified: boolean;
}

function responses(a: string, type: TriggerType, dir: Dir, b: string, h: number, period: Period): number[] {
  const evs = events.get(`${a}|${type}|${dir}`) ?? [];
  const sb = data.get(b)!;
  const out: number[] = [];
  let lastEnd = -1;
  for (const e of evs) {
    if (periodOf(e.date) !== period) continue;
    const r = responseAfter(sb, e.date, h, isRate(b));
    if (!r) continue;
    // 不重疊樣本：在被牽動資產自己的日曆上，這次反應期間的起點不能早於上一次的終點（處理重疊造成的自相關）
    if (r.baseIdx < lastEnd) continue;
    if (period === "train" && sb.dates[r.endIdx] > LK_TRAIN_END) continue;
    lastEnd = r.endIdx;
    out.push(r.move);
  }
  return out;
}

function stat(xs: number[], expect: Dir, base: number, twoSided: boolean): Stat {
  const n = xs.length;
  const hit = xs.filter((x) => (expect === "up" ? x > 0 : x < 0)).length / Math.max(1, n);
  const se = Math.sqrt((base * (1 - base)) / Math.max(1, n));
  const z = se > 0 ? (hit - base) / se : 0;
  const p = twoSided ? 2 * (1 - normCdf(Math.abs(z))) : 1 - normCdf(z);
  return { n, hit: r3(hit), base: r3(base), mean: r3(xs.reduce((a, b) => a + b, 0) / Math.max(1, n)), z: r2(z), p };
}

// ---------- 關係庫：兩兩相關（2019 年起，日變動） ----------
type Pair = [string, string, number | null, number | null, number | null, number | null];
const pairs: Pair[] = [];
/** 同源／同步配對（樣本內同日相關判斷＋固定群組），不列入預測規則 */
const sameSource = new Set<string>();
for (const a of LINKAGE_ASSETS) {
  const sa = data.get(a)!;
  for (const b of LINKAGE_ASSETS) {
    if (a === b) continue;
    const sb = data.get(b)!;
    const bIdx = new Map(sb.dates.map((d, i) => [d, i]));
    const sync: [number[], number[]] = [[], []];
    const syncTr: [number[], number[]] = [[], []];
    const lead: Array<[number[], number[]]> = [[[], []], [[], []], [[], []]];
    for (let i = 1; i < sa.dates.length; i++) {
      const d = sa.dates[i];
      const ra = moveOf(sa.closes[i - 1], sa.closes[i], isRate(a));
      const j = bIdx.get(d);
      if (d >= LK_TRAIN_START && d <= LK_TRAIN_END && j != null && j > 0 && sb.dates[j - 1] === sa.dates[i - 1]) {
        syncTr[0].push(ra);
        syncTr[1].push(moveOf(sb.closes[j - 1], sb.closes[j], isRate(b)));
      }
      if (d < LK_TEST_START) continue;
      if (j != null && j > 0 && sb.dates[j - 1] === sa.dates[i - 1]) {
        sync[0].push(ra);
        sync[1].push(moveOf(sb.closes[j - 1], sb.closes[j], isRate(b)));
      }
      const r1 = responseAfter(sb, d, 3, isRate(b));
      if (!r1) continue;
      for (let L = 1; L <= 3; L++) {
        const k = r1.baseIdx + L;
        lead[L - 1][0].push(ra);
        lead[L - 1][1].push(moveOf(sb.closes[k - 1], sb.closes[k], isRate(b)));
      }
    }
    const c = (x: [number[], number[]]) => {
      const v = pearson(x[0], x[1]);
      return v == null ? null : r3(v);
    };
    pairs.push([a, b, c(sync), c(lead[0]), c(lead[1]), c(lead[2])]);
    if (isSameSource(a, b, c(syncTr))) sameSource.add(`${a}|${b}`);
  }
}

const combos: Combo[] = [];
let skippedSame = 0;
for (const a of LINKAGE_ASSETS)
  for (const type of ["bigMove", "maBreak"] as const)
    for (const dir of ["up", "down"] as const)
      for (const b of LINKAGE_ASSETS) {
        if (b === a) continue;
        if (sameSource.has(`${a}|${b}`)) {
          skippedSame += HORIZONS.length;
          continue;
        }
        for (const h of HORIZONS) {
          const xs = responses(a, type, dir, b, h, "train");
          if (xs.length < 10) continue;
          const br = baseRate.get(`${b}|${h}|train`)!;
          const upFrac = xs.filter((x) => x > 0).length / xs.length, downFrac = xs.filter((x) => x < 0).length / xs.length;
          const expect: Dir = upFrac - br.up >= downFrac - br.down ? "up" : "down";
          const train = stat(xs, expect, br[expect], true);
          combos.push({ leader: a, type, dir, target: b, h, expect, train, test: null, expectedMove: null, maxError: null, mae: null, candidate: false, verified: false });
        }
      }

// 樣本內多重比較控制：全部組合一起做 BH
const passTrain = benjaminiHochberg(combos.map((c) => c.train.p), LK_TRAIN_FDR);
combos.forEach((c, i) => {
  c.candidate = passTrain.has(i) && c.train.n >= LK_MIN_TRAIN_N && c.train.hit - c.train.base >= LK_MIN_LIFT;
});
const candidates = combos.filter((c) => c.candidate);
for (const c of candidates) {
  const trainXs = responses(c.leader, c.type, c.dir, c.target, c.h, "train");
  const m = trainXs.reduce((a, b) => a + b, 0) / trainXs.length;
  c.expectedMove = Math.sign(m) === (c.expect === "up" ? 1 : -1) ? r3(m) : null;
  const xs = responses(c.leader, c.type, c.dir, c.target, c.h, "test");
  if (xs.length === 0) continue;
  c.test = stat(xs, c.expect, baseRate.get(`${c.target}|${c.h}|test`)![c.expect], false);
  if (c.expectedMove != null) {
    const errs = xs.map((x) => Math.abs(x - c.expectedMove!));
    c.maxError = r3(Math.max(...errs));
    c.mae = r3(errs.reduce((a, b) => a + b, 0) / errs.length);
  }
}
// 樣本外：候選之間再做一次 BH
const withTest = candidates.filter((c) => c.test && c.test.n >= LK_MIN_TEST_N);
const passTest = benjaminiHochberg(withTest.map((c) => c.test!.p), LK_TEST_FDR);
withTest.forEach((c, i) => {
  c.verified = passTest.has(i) && c.test!.p <= LK_MAX_TEST_P && c.test!.hit - c.test!.base >= LK_MIN_TEST_LIFT && c.expectedMove != null;
});
const verified = candidates.filter((c) => c.verified);

// ---------- 輸出 ----------
/** 亞洲交易時段收盤的資產（台幣匯率以台北外匯市場為準） */
const ASIA = new Set(["taiex", "n225", "ks11", "hsi", "sse", "usdtwd"]);
const today = new Date().toISOString().slice(0, 10);
const fmtS = (s: Stat | null) => (s ? `${(s.hit * 100).toFixed(0)}%（基準 ${(s.base * 100).toFixed(0)}%、${s.n} 次、z ${s.z}）` : "樣本不足");
const fmtMove = (c: Combo) => (c.expectedMove == null ? "—" : `${c.expectedMove > 0 ? "+" : ""}${c.expectedMove}${unit(c.target)}`);
const row = (c: Combo) =>
  `| ${nm(c.leader)} ${TRIGGER_NAMES[c.type]}${c.dir === "up" ? "↑" : "↓"} | ${nm(c.target)} ${c.expect === "up" ? "上漲" : "下跌"} | ${c.h} 日 | ${fmtS(c.train)} | ${fmtS(c.test)} | ${fmtMove(c)} | ${c.test ? `${c.test.mean > 0 ? "+" : ""}${c.test.mean}${unit(c.target)}` : "—"} | ${c.maxError ?? "—"} |`;
const head = ["| 誰先動 | 牽動誰（預期） | 時間窗 | 樣本內命中率 | 樣本外命中率 | 預期幅度（樣本內平均） | 樣本外平均反應 | 樣本外最大誤差 |", "|---|---|---|---|---|---|---|---|"];
const topPairs = [...pairs].filter((p) => p[3] != null).sort((x, y) => Math.abs(y[3]!) - Math.abs(x[3]!)).slice(0, 25);

const md = [
  `# 跨指數連動：誰先動、牽動誰（${today} 由 scripts/backtest/linkage/analyze.ts 產生）`,
  "",
  `資產 ${LINKAGE_ASSETS.length} 檔（Yahoo 日收盤）：${LINKAGE_ASSETS.map(nm).join("、")}。`,
  "",
  "## 方法",
  "",
  `- 異動：單日變動 ≥ 前 ${SD_WINDOW} 日標準差 ${BIG_MOVE_Z} 倍＝「單日大漲跌」；收盤站上／跌破 ${MA_DAYS} 日均線且當天變動 ≥ ${MA_BREAK_MIN_Z} 倍標準差＝「突破均線」。只用當天以前的資料。`,
  "- 天然氣用連續近月，換月價差不是真的漲跌：最後交易日（交割月前一個月倒數第三個營業日）與次一交易日的漲跌當成 0（rollAdjusted，回測與正式站共用）；其他期貨不調整。美債 2 年期不列入（沒有 2010 起的免費殖利率來源可供正式站當天使用）。",
  `- 反應：被牽動資產從異動當天（或之前最後一個）收盤，到之後第 1／3／5 個自己的交易日收盤的變動。只量「之後才發生」的反應（例如美股當天收盤後，台股從隔天起算），同一天因時差先後的反應不算，偏保守。`,
  "- 命中率＝反應方向跟預期相同的比例；基準＝同一期間任一天之後同樣天數上漲（或下跌）的比例（無條件同向比例）。檢定的是「命中率 − 基準」這個增量，不是命中率本身（大盤長期往上，「會漲」本來就容易猜中）。",
  "- 偏誤處理（2026-12-26 核對）：",
  "  1. 時間先後：異動用先動資產 t 日收盤判斷；反應起點是被牽動資產 t 日（或之前最後一個）收盤，終點是它自己之後第 h 根收盤，所以至少從 t+1 根起算。美股 t 日收盤晚於台股 t 日收盤 → 美國→台灣對到台股 t 日收盤到 t+1 日收盤（預測當下台股 t+1 收盤還沒發生）；台股 t 日收盤早於美股 t 日收盤 → 台灣→美國的起點是美股 t 日收盤，同一天美股的反應不算領先。",
  `  2. 同源／同步配對不檢定、不預測：固定群組 ${LK_SAME_SOURCE_GROUPS.map((g) => g.map(nm).join("／")).join("；")}，以及樣本內同日相關 |r| ≥ ${LK_SYNC_MAX} 的配對（關係庫標「同源」）。`,
  "  3. 增量檢定：z＝(命中率 − 基準) ÷ √(基準×(1−基準)÷事件數)；樣本內雙尾、樣本外單尾。",
  "  4. 重疊與自相關：改用不重疊樣本——在被牽動資產自己的日曆上，下一次事件的反應起點不能早於上一次反應的終點，重疊的事件直接捨去，所以每個事件的反應期間互不重疊，可用一般標準誤。基準比例用全部交易日（數千筆）估計，它本身的誤差忽略不計。",
  `- 樣本內 ${LK_TRAIN_START}～${LK_TRAIN_END} 找規則：所有組合一起做 Benjamini–Hochberg 多重比較控制（FDR ${LK_TRAIN_FDR * 100}%）、命中率比基準高 ≥ ${LK_MIN_LIFT * 100} 個百分點、事件 ≥ ${LK_MIN_TRAIN_N} 次＝候選。預期方向是樣本內決定的。`,
  `- 樣本外 ${LK_TEST_START} 起驗證：同方向、候選之間再做一次 BH（FDR ${LK_TEST_FDR * 100}%，單尾）、命中率比基準高 ≥ ${LK_MIN_TEST_LIFT * 100} 個百分點、該條自己單尾 p ≤ ${LK_MAX_TEST_P}、事件 ≥ ${LK_MIN_TEST_N} 次＝已驗證。只有已驗證的規則會進每日預測；其餘標「未驗證」，畫面與 API 看得到但不預測。`,
  "- 預期幅度＝樣本內平均反應；最大誤差＝樣本外每次實際反應與預期幅度差距的最大值。",
  "",
  "## 結果摘要",
  "",
  `- 檢定組合 ${combos.length} 組（${LINKAGE_ASSETS.length} 檔 × 其他 ${LINKAGE_ASSETS.length - 1} 檔 × 2 種異動 × 2 個方向 × 3 個時間窗；同源／同步配對 ${sameSource.size} 組先排除、不檢定（少 ${skippedSame} 組），樣本內事件不足 10 次的不列）。`,
  `- 樣本外通過比例偏高的原因：候選門檻本身很嚴（全部組合一起做 BH，這次候選的樣本內 |z| 最小 ${Math.min(...candidates.map((c) => Math.abs(c.train.z)))}），而通過的規則絕大多數是「美股／歐股／VIX／銅 t 日收盤 → 亞洲股市隔天」這類時差造成的領先（亞洲市場還沒交易、隔天開盤才反應），這種關係本來就穩定。它是可預測的「方向」，但多數反應在亞洲開盤跳空就完成，不代表收盤買得到。`,
  `- 已驗證之中「歐美收盤較晚的資產 → 亞洲市場（${[...ASIA].map(nm).join("、")}）」有 ${verified.filter((c) => !ASIA.has(c.leader) && ASIA.has(c.target)).length} 條，其餘 ${verified.filter((c) => !(!ASIA.has(c.leader) && ASIA.has(c.target))).length} 條（多為美股 → 德股，德股收盤早於美股，同樣是時差；以及銅、原油、殖利率、黃金 → 美股／美元日圓）。`,
  `- 樣本內候選 ${candidates.length} 條；樣本外已驗證 ${verified.length} 條；候選但樣本外沒通過（未驗證）${candidates.length - verified.length} 條。`,
  "",
  "限制：一次檢定很多組合，即使經過多重比較控制與樣本外驗證，仍可能有少數是巧合；期貨用連續近月，換月時可能有假異動；Yahoo 的匯率（美元／日圓、美元／台幣）與期貨日 K 收盤時點不一定跟交易所一致，以它們為對象的規則，時間先後的判斷比股市不確定；指數與匯率沒有可靠的免費成交量，量能異常沒有列入；過去關係不保證未來。",
  "",
  "## 已驗證（進每日預測）",
  "",
  ...head,
  ...verified.map(row),
  "",
  "## 樣本內候選、樣本外沒通過（未驗證，不預測）",
  "",
  ...head,
  ...candidates.filter((c) => !c.verified).map(row),
  "",
  `## 關係庫：領先一天相關最強的 25 組（${LK_TEST_START} 起日變動）`,
  "",
  "| 先動 | 後動 | 同日相關 | 領先 1 日 | 領先 2 日 | 領先 3 日 | 同源 |",
  "|---|---|---|---|---|---|---|",
  ...topPairs.map((p) => `| ${nm(p[0])} | ${nm(p[1])} | ${p[2] ?? "—"} | ${p[3] ?? "—"} | ${p[4] ?? "—"} | ${p[5] ?? "—"} | ${sameSource.has(`${p[0]}|${p[1]}`) ? "是" : ""} |`),
  "",
  `完整兩兩關係（${pairs.length} 組）在 src/lib/global/linkageForecastRules.ts 的 LINKAGE_PAIRS，API：/api/global/linkage-forecast。`,
  "",
].join("\n");
fs.mkdirSync(path.join(process.cwd(), "docs", "backtest"), { recursive: true });
fs.writeFileSync(path.join(process.cwd(), "docs", "backtest", "2026-12-cross-asset-linkage.md"), md);

const pick = (c: Combo) => ({
  leader: c.leader, type: c.type, dir: c.dir, target: c.target, h: c.h, expect: c.expect, verified: c.verified,
  expectedMove: c.expectedMove, maxError: c.maxError, mae: c.mae,
  train: { n: c.train.n, hit: c.train.hit, base: c.train.base, mean: c.train.mean, z: c.train.z },
  test: c.test ? { n: c.test.n, hit: c.test.hit, base: c.test.base, mean: c.test.mean, z: c.test.z } : null,
});
const ts = [
  "/**",
  ` * 跨指數連動回測結果（${today} 由 scripts/backtest/linkage/analyze.ts 產生，不要手改；重跑方法見該檔開頭）。`,
  " * 方法與全部數字：docs/backtest/2026-12-cross-asset-linkage.md。verified＝樣本外驗證通過（才會進每日預測）。",
  " */",
  `export const LINKAGE_FORECAST_META = ${JSON.stringify({ generated: today, train: [LK_TRAIN_START, LK_TRAIN_END], testStart: LK_TEST_START, combos: combos.length, sameSourcePairs: sameSource.size, candidates: candidates.length, verified: verified.length })} as const;`,
  "",
  "export interface LinkageStat { n: number; hit: number; base: number; mean: number; z: number }",
  "export interface LinkageRule { leader: string; type: \"bigMove\" | \"maBreak\"; dir: \"up\" | \"down\"; target: string; h: number; expect: \"up\" | \"down\"; verified: boolean; expectedMove: number | null; maxError: number | null; mae: number | null; train: LinkageStat; test: LinkageStat | null }",
  "",
  `export const LINKAGE_RULES: readonly LinkageRule[] = ${JSON.stringify(candidates.map(pick))};`,
  "",
  "/** 兩兩關係（2019 起日變動）：[先動, 後動, 同日相關, 領先1日, 領先2日, 領先3日] */",
  "/** 同源／同步配對（不列入預測規則）：`先動|後動` */",
  `export const LINKAGE_SAME_SOURCE: readonly string[] = ${JSON.stringify([...sameSource].sort())};`,
  "",
  `export const LINKAGE_PAIRS: ReadonlyArray<readonly [string, string, number | null, number | null, number | null, number | null]> = ${JSON.stringify(pairs)};`,
  "",
].join("\n");
fs.writeFileSync(path.join(process.cwd(), "src", "lib", "global", "linkageForecastRules.ts"), ts);
console.log(`組合 ${combos.length}、候選 ${candidates.length}、已驗證 ${verified.length}`);
for (const c of verified) console.log(row(c));
