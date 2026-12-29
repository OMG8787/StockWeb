/**
 * 各規則版本「依市況分開」回測（2026-12-29 使用者：「可以都保留嗎?這樣還可以拿來回測看哪個合適，之後可以換，
 * 不同情況不同應用，熊牛市、升降息、通膨、戰爭、崩盤、起漲等各種情況都要又不同邏輯判斷比重」→ 先做「保留各版本」與「依市況分開回測」，
 * 還不自動切換）。
 *
 *   npx tsx scripts/backtest/regimeVariants.ts
 *
 * 版本庫：建議卡＝recQuality.ts 的 POLICIES（V0、V3、V5…，不含要自我訓練的 C3 系列）；
 *         AI 模擬組合＝simRules.ts 的 VARIANTS（B0＝積極派現行、ALL＝保守派引擎＋現行參數…）。兩邊的版本都留在原檔，不刪。
 *
 * 事先登錄（2026-12-29 寫下，看到結果之前；之後不為了結果調整）：
 * - 市況＝src/lib/ai/learning/regime.ts classifyPhase()：加權 20 日跌幅 ≥ 8%＝崩盤；否則收盤在 MA60 上方 2% 以上且 MA60 比 20 日前高＝多頭、
 *   下方 2% 以上且 MA60 向下＝空頭、其餘＝盤整。
 * - 無前視：第 t 日的報酬歸到「第 t−1 日收盤時」判斷的市況（決策當下知道的那個）。
 * - 每個版本在三段期間（樣本內 2024-10～2026-08、近期 2026-09～12-18、樣本外 2022-01～2024-09）各跑一次完整組合，
 *   再把每日報酬依市況分組；合併三段算「該市況下」的累積、年化、最大回撤（只串接該市況的日子），並對照同一批日子的 0050。
 * - 「贏現行」＝在該市況天數 ≥ 20 天的期間裡，年化報酬高於現行版本的期間數（建議卡現行＝V5、組合現行＝B0 積極派與 ALL 保守派）。
 * - 升降息、通膨、戰爭：歷史次數太少（每種 2～5 次），先不分組，只在之後的紀錄上加標籤。
 */
import type { Candle } from "@/lib/data/types";
import { classifyPhase, PHASE_LABEL, type MarketPhase } from "@/lib/ai/learning/regime";
import { OOS, type PeriodConfig } from "./regimeConfig";
import { loadCandlesFor } from "./regimeData";
import { IS_EXT, POLICIES, RECENT_FROM, portfolioStats, simulate as simCard, type PeriodData } from "./recQuality";
import { VARIANTS, loadSimPeriod, simulate as simPortfolio } from "./simRules";

const PHASES: MarketPhase[] = ["bull", "range", "bear", "crash"];
const MIN_PHASE_DAYS = 20;

/** 每個交易日收盤時判斷的市況（加權日K，長期版優先，前面有足夠歷史算 MA60＋20 日斜率）。 */
function phaseByDate(tw: Candle[]): Map<string, MarketPhase> {
  const m = new Map<string, MarketPhase>();
  const cl = tw.map((c) => c.close);
  tw.forEach((c, i) => {
    const ph = classifyPhase(cl.slice(0, i + 1));
    if (ph) m.set(c.time, ph);
  });
  return m;
}

type DayRet = { phase: MarketPhase; r: number; b: number };

/** 把淨值序列切成每日報酬並標上前一日的市況；b＝同一天 0050 報酬。start＝第一天之前的淨值。 */
function tagDays(dates: string[], navs: number[], start: number, tw: Candle[], phases: Map<string, MarketPhase>, bench: Candle[]): DayRet[] {
  const twDates = tw.map((c) => c.time);
  const twPos = new Map(twDates.map((t, i) => [t, i]));
  const bIdx = new Map(bench.map((c, i) => [c.time, i]));
  const out: DayRet[] = [];
  dates.forEach((date, k) => {
    const i = twPos.get(date);
    if (i == null || i === 0) return;
    const ph = phases.get(twDates[i - 1]);
    const bi = bIdx.get(date);
    if (!ph || bi == null || bi === 0) return;
    const prev = k === 0 ? start : navs[k - 1];
    out.push({ phase: ph, r: navs[k] / prev - 1, b: bench[bi].close / bench[bi - 1].close - 1 });
  });
  return out;
}

type Stat = { days: number; total: number; ann: number; mdd: number; bAnn: number };
function stat(xs: DayRet[]): Stat {
  let nav = 1, peak = 1, mdd = 0, bn = 1;
  for (const x of xs) {
    nav *= 1 + x.r;
    bn *= 1 + x.b;
    peak = Math.max(peak, nav);
    mdd = Math.min(mdd, (nav / peak - 1) * 100);
  }
  const n = Math.max(1, xs.length);
  const ann = (v: number) => (Math.pow(v, 252 / n) - 1) * 100;
  return { days: xs.length, total: (nav - 1) * 100, ann: ann(nav), mdd, bAnn: ann(bn) };
}

const f1 = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(1)}` : "—");

type Lane = { key: string; note?: string; bySplit: DayRet[][] };
type Split = { label: string; p: PeriodConfig; from: string; to: string };

const SPLITS: Split[] = [
  { label: "樣本內", p: IS_EXT, from: "2024-10-01", to: "2026-08-31" },
  { label: "近期", p: IS_EXT, from: RECENT_FROM, to: "2026-12-18" },
  { label: "樣本外", p: OOS, from: "2022-01-01", to: "2024-09-30" },
];

const card = new Map<string, Lane>();
const port = new Map<string, Lane>();
const phaseDays: Array<Record<MarketPhase, number>> = [];
const cardPolicies = POLICIES.filter((p) => !p.learned);

for (const p of [IS_EXT, OOS]) {
  const t0 = Date.now();
  const d: PeriodData = loadSimPeriod(p);
  console.error(`${p.label} 評等完成 ${((Date.now() - t0) / 1000).toFixed(0)}s，${d.used} 檔`);
  const tw = loadCandlesFor(p, "_TWII_long") ?? loadCandlesFor(p, "_TWII")!;
  const phases = phaseByDate(tw);
  const cardSims = cardPolicies.map((pol) => ({ pol, ...simCard(d, pol, new Map()) }));
  for (const sp of SPLITS.filter((s) => s.p === p)) {
    const si = SPLITS.indexOf(sp);
    const dates = d.cal.filter((x) => x >= sp.from && x <= sp.to);
    const cnt = { bull: 0, range: 0, bear: 0, crash: 0 } as Record<MarketPhase, number>;
    dates.forEach((x) => {
      const i = tw.findIndex((c) => c.time === x);
      const ph = i > 0 ? phases.get(tw[i - 1].time) : undefined;
      if (ph) cnt[ph]++;
    });
    phaseDays[si] = cnt;
    for (const sm of cardSims) {
      const navs: number[] = [];
      portfolioStats(sm.trades.filter((t) => t.date >= sp.from && t.date <= sp.to), dates, sm.pol.limit, undefined, navs);
      const lane = card.get(sm.pol.key) ?? { key: sm.pol.key, bySplit: [] };
      lane.bySplit[si] = tagDays(dates, navs, 1, tw, phases, d.bench);
      card.set(sm.pol.key, lane);
    }
    for (const v of VARIANTS) {
      const r = simPortfolio(d, v, sp.from, sp.to);
      const lane = port.get(v.key) ?? { key: v.key, note: v.note, bySplit: [] };
      lane.bySplit[si] = tagDays(r.dates, r.navs, 1_000_000, tw, phases, d.bench);
      port.set(v.key, lane);
    }
    console.error(`${sp.label} 完成`);
  }
}

console.log("# 各規則版本依市況分開回測\n");
console.log("市況天數（第 t 日報酬歸到 t−1 日收盤的市況）：\n");
console.log(`| 期間 | ${PHASES.map((x) => PHASE_LABEL[x]).join(" | ")} |`);
console.log(`|---|${PHASES.map(() => "---:").join("|")}|`);
SPLITS.forEach((sp, i) => console.log(`| ${sp.label} ${sp.from}～${sp.to} | ${PHASES.map((x) => phaseDays[i]?.[x] ?? 0).join(" | ")} |`));

function table(title: string, lanes: Map<string, Lane>, baseKeys: string[]) {
  console.log(`\n## ${title}\n`);
  for (const ph of PHASES) {
    const sel = (l: Lane, si: number) => (l.bySplit[si] ?? []).filter((x) => x.phase === ph);
    const all = [...lanes.values()];
    const pooled0 = stat(all[0].bySplit.flatMap((xs) => xs.filter((x) => x.phase === ph)));
    console.log(`\n### ${PHASE_LABEL[ph]}（三段合計 ${pooled0.days} 天；同期 0050 年化 ${f1(pooled0.bAnn)}%）\n`);
    if (pooled0.days < MIN_PHASE_DAYS) console.log(`> 天數不到 ${MIN_PHASE_DAYS} 天，數字只供參考。\n`);
    const heads = baseKeys.map((k) => `贏${k.split(" ")[0]}的期間`);
    console.log(`| 版本 | 年化% | 累積% | 該市況最大回撤% | 相對0050年化 | ${SPLITS.map((s) => `${s.label}年化`).join(" | ")} | ${heads.join(" | ")} |`);
    console.log(`|---|---:|---:|---:|---:|${SPLITS.map(() => "---:").join("|")}|${heads.map(() => "---:").join("|")}|`);
    const bases = baseKeys.map((k) => lanes.get(k)!);
    for (const l of all) {
      const s = stat(l.bySplit.flatMap((_, si) => sel(l, si)));
      const per = SPLITS.map((_, si) => sel(l, si));
      const perCell = per.map((xs) => (xs.length >= MIN_PHASE_DAYS ? f1(stat(xs).ann) : xs.length ? `(${xs.length}天)` : "—"));
      const beat = bases.map((b) => {
        if (b === l) return "—";
        let n = 0, m = 0;
        SPLITS.forEach((_, si) => {
          const a = sel(l, si), c = sel(b, si);
          if (a.length < MIN_PHASE_DAYS) return;
          m++;
          if (stat(a).ann > stat(c).ann) n++;
        });
        return m ? `${n}/${m}` : "—";
      });
      console.log(`| ${l.key} | ${f1(s.ann)} | ${f1(s.total)} | ${f1(s.mdd)} | ${f1(s.ann - s.bAnn)} | ${perCell.join(" | ")} | ${beat.join(" | ")} |`);
    }
  }
}

table("建議卡（名單照建議操作的等權組合，空位＝現金）", card, [cardPolicies.find((p) => p.key.startsWith("V5"))!.key]);
table("AI 模擬組合（100 萬帳本）", port, [VARIANTS[0].key, VARIANTS.find((v) => v.key.startsWith("ALL"))!.key]);
