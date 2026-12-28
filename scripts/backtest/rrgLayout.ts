/**
 * 類股輪動「往哪裡布局」回測（2026-12-28，報告 docs/backtest/2026-12-rrg-layout.md）。
 *   npx tsx scripts/backtest/rrgLayout.ts [twse|tpex] > 輸出.md
 * 先跑 rrgLayoutFetch.ts 下載資料（本機暫存，不進 git／資料庫）。不要用 --env-file=.env.local 跑。
 *
 * 做法：每週最後一個交易日收盤，用正式站同一套函式
 *   buildSectorRrg（sectorIndices.ts，內部 computeRrgSeries／rrgQuadrant）→ 最近 RRG_FETCH_WEEKS 週算 RRG
 *   aggregateSectorFunds＋sumInstiNetShares（rrgSummary.ts／instiRank.ts）→ 該週法人週報估算金額（股數×週收盤價）
 *   buildRrgSummary（rrgSummary.ts）→ 優先布局／觀察等待／避開
 * 量之後 1／4／12 週「類股指數報酬 − 基準指數報酬」（加權指數或櫃買指數，皆為價格指數）。
 * 敏感度（門檻、尾跡定義、名單長度）只是暫時改 RRG_SUMMARY_RULES 或餵給同一個函式的尾跡，不另寫一份規則。
 */
import fs from "node:fs";
import path from "node:path";
import { buildSectorRrg, RRG_FETCH_WEEKS, type SectorIndexDay } from "@/lib/data/sectorIndices";
import { lastTradingDayPerWeek } from "@/lib/market/rrg";
import { RRG_SUMMARY_RULES, aggregateSectorFunds, buildRrgSummary, sectorKey, type RrgSummaryItem, type SectorFundInput, type SectorFunds } from "@/lib/market/rrgSummary";
import { sumInstiNetShares, type InstiDayTable } from "@/lib/market/instiRank";
import { WIDE_CACHE_DIR } from "./wideConfig";

for (const k of ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "UPSTASH_REDIS_REST_URL", "KV_REST_API_URL"]) {
  if (process.env[k]) {
    console.error(`偵測到 ${k}，回測不可連正式資料庫，請清空後再跑`);
    process.exit(1);
  }
}

const EX = (process.argv[2] === "tpex" ? "TPEX" : "TWSE") as "TWSE" | "TPEX";
const DIR = path.join(WIDE_CACHE_DIR, "rrg-layout");
const HORIZONS = [1, 4, 12] as const;
/** 熱力圖／資金統整同一組排除產業（sectorHeatmap.ts SKIP_SECTORS） */
const SKIP_SECTORS = new Set(["未分類", "存託憑證", "ETF"]);

export const PERIODS = [
  { key: "early", label: "早期 2019～2022（僅 RRG，無法人資料）", from: "2019-01-01", to: "2022-12-31" },
  { key: "oos", label: "樣本外 2023～2024", from: "2023-01-01", to: "2024-12-31" },
  { key: "is", label: "樣本內 2025～2026", from: "2025-01-01", to: "2026-12-31" },
  { key: "recent", label: "近期 2026-09～12", from: "2026-09-01", to: "2026-12-31" },
  { key: "flowAll", label: "有法人資料全期 2023～2026", from: "2023-01-01", to: "2026-12-31" },
];

const readJson = <T>(fn: string): T => JSON.parse(fs.readFileSync(fn, "utf8")) as T;
const cal = readJson<string[]>(path.join(DIR, "calendar.json"));
const weekEnds = lastTradingDayPerWeek(cal, 100_000);
const weekDir = path.join(DIR, EX === "TPEX" ? "tpex-week" : "twse-week");
interface TwseWeek { day: SectorIndexDay; stocks: Record<string, [number, number]> }
const weeks: Array<{ date: string; day: SectorIndexDay; stocks?: Record<string, [number, number]> } | undefined> = weekEnds.map((date) => {
  const fn = path.join(weekDir, `${date}.json`);
  if (!fs.existsSync(fn)) return undefined;
  const raw = readJson<TwseWeek | SectorIndexDay>(fn);
  return "day" in raw ? { date, day: raw.day, stocks: raw.stocks } : { date, day: raw };
});
const companies: Record<string, string> = EX === "TWSE" && fs.existsSync(path.join(DIR, "companies-twse.json")) ? readJson(path.join(DIR, "companies-twse.json")) : {};
/** 法人週報（rrgLayoutFetch.ts instiWeeks，檔名＝該週最後交易日） */
function instiWeek(date: string): { table: InstiDayTable; days: number } | null {
  const fn = path.join(DIR, "insti-week", `${date}.json`);
  if (!fs.existsSync(fn)) return null;
  const r = readJson<{ days: number; rows: InstiDayTable["rows"] }>(fn);
  return { table: { date, rows: r.rows }, days: r.days };
}

/**
 * 第 i 週收盤時的法人資金（跟 sectorFunds.ts getSectorFunds 同一套彙總：aggregateSectorFunds＋sumInstiNetShares）。
 * 法人＝該週週報合計（正式站是最近 5 個交易日；一般週相同），金額＝股數×週收盤價。缺資料回 null。
 */
function fundsAt(i: number): { funds: SectorFunds; turnoverTotal: number } | null {
  const w = weeks[i];
  if (EX !== "TWSE" || !w?.stocks) return null;
  const iw = instiWeek(w.date);
  if (!iw) return null;
  const inputs: SectorFundInput[] = [];
  for (const [symbol, [price, volume]] of Object.entries(w.stocks)) {
    const sector = companies[symbol];
    if (!sector || SKIP_SECTORS.has(sector)) continue;
    inputs.push({ symbol, sector, price, volume });
  }
  const turnoverTotal = inputs.reduce((a, x) => a + x.price * x.volume, 0);
  return { funds: { days: iw.days, instiDate: w.date, tradeDate: w.date, sectors: aggregateSectorFunds(inputs, sumInstiNetShares([iw.table], "total", 1)) }, turnoverTotal };
}

interface WeekSignal {
  i: number;
  date: string;
  items: RrgSummaryItem[];
  funds: SectorFunds | null;
  /** 週末那天全部個股成交值（元），相對門檻用 */
  turnoverTotal: number;
  /** 類股名 → h 週後超額報酬(%) */
  fwd: Record<number, Map<string, number>>;
}

const signals: WeekSignal[] = [];
for (let i = RRG_FETCH_WEEKS - 1; i < weeks.length; i++) {
  const win = weeks.slice(i - RRG_FETCH_WEEKS + 1, i + 1);
  if (win.some((w) => !w)) continue;
  const rrg = buildSectorRrg(win.map((w) => w!.day), RRG_FETCH_WEEKS, false, EX);
  const now = weeks[i]!.day;
  const fwd: WeekSignal["fwd"] = {};
  for (const h of HORIZONS) {
    const m = new Map<string, number>();
    const fut = weeks[i + h]?.day;
    if (fut) {
      for (const it of rrg.items) {
        const s0 = now.sectors[it.name], s1 = fut.sectors[it.name];
        if (s0 > 0 && s1 > 0) m.set(it.name, (s1 / s0 - fut.bench / now.bench) * 100);
      }
    }
    fwd[h] = m;
  }
  const fa = fundsAt(i);
  signals.push({ i, date: now.date, items: rrg.items, funds: fa?.funds ?? null, turnoverTotal: fa?.turnoverTotal ?? 0, fwd });
}

type Heading = "1w" | "2w";
/** relative＝true 時 flowMin 是「法人淨額 ÷ 該類股當週成交值」的比例（例 0.02＝2%），否則是元 */
interface Variant { flowMin: number; heading: Heading; top: number; relative?: boolean }

/** 相對門檻：把每類股法人金額換成「占當週成交值比例×1e10」，門檻同樣×1e10，仍交給同一個 buildRrgSummary 判斷流入／流出 */
const REL_SCALE = 1e10;
function relativeFunds(sig: WeekSignal): SectorFunds | null {
  if (!sig.funds) return null;
  const sectors: SectorFunds["sectors"] = {};
  for (const [k, f] of Object.entries(sig.funds.sectors)) {
    // 週成交值≈週末那天成交值×當週交易天數（只有週末一天的個股成交量）
    const weekTurnover = (f.turnoverShare / 100) * sig.turnoverTotal * sig.funds.days;
    sectors[k] = { netAmount: weekTurnover > 0 ? (f.netAmount / weekTurnover) * REL_SCALE : 0, turnoverShare: f.turnoverShare };
  }
  return { ...sig.funds, sectors };
}
const CURRENT: Variant = { flowMin: RRG_SUMMARY_RULES.flowMinAmount[EX], heading: "1w", top: RRG_SUMMARY_RULES.planTop };

/** 尾跡方向改用 2 週位移：把倒數第 2 點拿掉，toSector 的「前一點」就變成 2 週前 */
function withHeading(items: RrgSummaryItem[], h: Heading): RrgSummaryItem[] {
  if (h === "1w") return items;
  return items.map((it) => (it.tail.length >= 3 ? { ...it, tail: [...it.tail.slice(0, -2), it.tail[it.tail.length - 1]] } : it));
}

/** 用正式的 buildRrgSummary 分組；暫時改門檻與名單長度，跑完還原 */
function classify(sig: WeekSignal, v: Variant, funds: SectorFunds | null) {
  const rules = RRG_SUMMARY_RULES as unknown as { planTop: number; flowMinAmount: Record<string, number> };
  const keep = { top: rules.planTop, min: rules.flowMinAmount[EX] };
  rules.planTop = v.top;
  rules.flowMinAmount[EX] = v.relative ? v.flowMin * REL_SCALE : v.flowMin;
  try {
    const s = buildRrgSummary(withHeading(sig.items, v.heading), funds, EX);
    return { priority: s.plan.priority, watch: s.plan.watch, avoid: s.plan.avoid };
  } finally {
    rules.planTop = keep.top;
    rules.flowMinAmount[EX] = keep.min;
  }
}

/** 純 RRG（不看資金）：餵「每個類股都流入」的假資金、名單不截斷，讀回每類股的象限與尾跡方向（同一個 toSector） */
function rrgOnlyGroups(sig: WeekSignal, h: Heading): Record<string, string[]> {
  const sectors: SectorFunds["sectors"] = {};
  for (const it of sig.items) sectors[sectorKey(it.name)] = { netAmount: 1e15, turnoverShare: 0 };
  const c = classify(sig, { flowMin: 0, heading: h, top: Infinity }, { days: 5, instiDate: sig.date, tradeDate: sig.date, sectors });
  const g: Record<string, string[]> = { "領先＋尾跡右上": [], "領先、尾跡非右上": [], 改善: [], 轉弱: [], 落後: [] };
  for (const s of [...c.priority, ...c.watch, ...c.avoid]) {
    if (s.quadrant === "leading") g[s.heading === "右上" ? "領先＋尾跡右上" : "領先、尾跡非右上"].push(s.name);
    else g[{ improving: "改善", weakening: "轉弱", lagging: "落後" }[s.quadrant as "improving" | "weakening" | "lagging"]].push(s.name);
  }
  return g;
}

// ---------- 統計 ----------
function nwT(x: number[], lag: number): number {
  const n = x.length;
  if (n < 3) return NaN;
  const m = x.reduce((a, b) => a + b, 0) / n;
  const d = x.map((v) => v - m);
  let v = d.reduce((a, b) => a + b * b, 0) / n;
  for (let l = 1; l <= lag && l < n; l++) {
    let g = 0;
    for (let t = l; t < n; t++) g += d[t] * d[t - l];
    v += 2 * (1 - l / (lag + 1)) * (g / n);
  }
  return v > 0 ? m / Math.sqrt(v / n) : NaN;
}
const median = (x: number[]) => {
  if (!x.length) return NaN;
  const s = [...x].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const f2 = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(2)}` : "—");

/** groupsOf(sig) → 組名 → 類股名單。回傳每組每個 horizon 的統計列 */
function evaluate(sigs: WeekSignal[], groupsOf: (s: WeekSignal) => Record<string, string[]> | null) {
  const out: Record<string, Record<number, { obs: number[]; weekMeans: number[]; diffs: number[] }>> = {};
  let usedWeeks = 0;
  for (const sig of sigs) {
    const groups = groupsOf(sig);
    if (!groups) continue;
    usedWeeks++;
    const all = sig.items.map((it) => it.name);
    const withAll = { ...groups, 全部類股平均: all };
    for (const h of HORIZONS) {
      const fwd = sig.fwd[h];
      const allVals = all.map((n) => fwd.get(n)).filter((v): v is number => v != null);
      if (!allVals.length) continue;
      const allMean = allVals.reduce((a, b) => a + b, 0) / allVals.length;
      for (const [g, names] of Object.entries(withAll)) {
        const vals = names.map((n) => fwd.get(n)).filter((v): v is number => v != null);
        const e = ((out[g] ??= {})[h] ??= { obs: [], weekMeans: [], diffs: [] });
        if (!vals.length) continue;
        const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
        e.obs.push(...vals);
        e.weekMeans.push(mean);
        e.diffs.push(mean - allMean);
      }
    }
  }
  return { out, usedWeeks };
}

function table(title: string, res: ReturnType<typeof evaluate>): string {
  const lines = [`#### ${title}（訊號週數 ${res.usedWeeks}）`, "", "| 組別 | 期間 | 樣本(類股週) | 有訊號週數 | 平均超額% | 中位數% | 勝率% | t值 | 減全部類股平均% | 差距t值 |", "|---|---|---|---|---|---|---|---|---|---|"];
  for (const [g, byH] of Object.entries(res.out)) {
    for (const h of HORIZONS) {
      const e = byH[h];
      if (!e || !e.obs.length) {
        lines.push(`| ${g} | ${h}週 | 0 | 0 | — | — | — | — | — | — |`);
        continue;
      }
      const mean = e.obs.reduce((a, b) => a + b, 0) / e.obs.length;
      const win = (e.obs.filter((v) => v > 0).length / e.obs.length) * 100;
      const dm = e.diffs.reduce((a, b) => a + b, 0) / e.diffs.length;
      const isAll = g === "全部類股平均";
      lines.push(`| ${g} | ${h}週 | ${e.obs.length} | ${e.weekMeans.length} | ${f2(mean)} | ${f2(median(e.obs))} | ${win.toFixed(1)} | ${f2(nwT(e.weekMeans, h))} | ${isAll ? "—" : f2(dm)} | ${isAll ? "—" : f2(nwT(e.diffs, h))} |`);
    }
  }
  return lines.join("\n");
}

function planGroups(v: Variant) {
  return (sig: WeekSignal) => {
    if (!sig.funds) return null;
    const c = classify(sig, v, v.relative ? relativeFunds(sig) : sig.funds);
    const pr = c.priority.map((s) => s.name), wa = c.watch.map((s) => s.name), av = c.avoid.map((s) => s.name);
    const used = new Set([...pr, ...wa, ...av]);
    // 對照組：當週成交比重最大的 5 個類股（檢查分組是不是只是在挑大類股）
    const big = [...sig.items].sort((a, b) => (sig.funds!.sectors[sectorKey(b.name)]?.turnoverShare ?? 0) - (sig.funds!.sectors[sectorKey(a.name)]?.turnoverShare ?? 0)).slice(0, 5).map((i) => i.name);
    return { 優先布局: pr, 觀察等待: wa, 避開: av, 其他: sig.items.map((i) => i.name).filter((n) => !used.has(n)), "成交比重前5（對照）": big };
  };
}

/**
 * 候選改法（只回測、不上線）：從正式 buildRrgSummary 不截斷的分組結果讀回每類股的象限與資金方向再篩，不另寫判斷。
 * 強且流入＝RS-Ratio ≥ 100（領先或轉弱）且法人流入；強勢＝RS-Ratio ≥ 100（不看資金與尾跡）。
 */
function candidateGroups(sig: WeekSignal): Record<string, string[]> | null {
  if (!sig.funds) return null;
  const c = classify(sig, { ...CURRENT, top: Infinity }, sig.funds);
  const listed = [...c.priority, ...c.watch];
  const strongInflow = listed.filter((x) => (x.quadrant === "leading" || x.quadrant === "weakening") && x.flow === "inflow").map((x) => x.name);
  const rrg = rrgOnlyGroups(sig, "1w");
  const base = planGroups({ ...CURRENT, top: Infinity })(sig)!;
  return {
    "現行優先布局": base["優先布局"],
    "候選①強且法人流入": strongInflow,
    "候選②強勢（RS-Ratio≥100）": [...rrg["領先＋尾跡右上"], ...rrg["領先、尾跡非右上"], ...rrg["轉弱"]],
    "成交比重前5（對照）": base["成交比重前5（對照）"],
  };
}

/** 兩組的每週平均差（a − b），只取兩組當週都有類股的週 */
function spreadTable(title: string, sigs: WeekSignal[], groupsOf: (s: WeekSignal) => Record<string, string[]> | null, pairs: Array<[string, string]>): string {
  const lines = [`#### ${title}`, "", "| 比較 | 期間 | 週數 | 平均差% | t值 | 差>0 週比例% |", "|---|---|---|---|---|---|"];
  const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
  for (const [a, b] of pairs) {
    for (const h of HORIZONS) {
      const d: number[] = [];
      for (const sig of sigs) {
        const g = groupsOf(sig);
        if (!g) continue;
        const va = (g[a] ?? []).map((n) => sig.fwd[h].get(n)).filter((v): v is number => v != null);
        const vb = (g[b] ?? []).map((n) => sig.fwd[h].get(n)).filter((v): v is number => v != null);
        if (va.length && vb.length) d.push(mean(va) - mean(vb));
      }
      lines.push(`| ${a} − ${b} | ${h}週 | ${d.length} | ${d.length ? f2(mean(d)) : "—"} | ${f2(nwT(d, h))} | ${d.length ? ((d.filter((x) => x > 0).length / d.length) * 100).toFixed(1) : "—"} |`);
    }
  }
  return lines.join("\n");
}
const PAIRS: Array<[string, string]> = [["優先布局", "避開"], ["優先布局", "觀察等待"], ["優先布局", "成交比重前5（對照）"], ["觀察等待", "其他"]];
const RRG_PAIRS: Array<[string, string]> = [["領先＋尾跡右上", "落後"], ["領先＋尾跡右上", "轉弱"], ["改善", "落後"]];

// ---------- 輸出 ----------
const md: string[] = [];
const loaded = weeks.filter(Boolean).length;
const flowWeeks = signals.filter((s) => s.funds).length;
md.push(`# RRG 布局回測輸出（${EX === "TWSE" ? "上市，基準＝加權指數" : "上櫃，基準＝櫃買指數"}）`, "");
md.push(`- 週資料 ${loaded}／${weekEnds.length} 週（${weekEnds[0]}～${weekEnds[weekEnds.length - 1]}）；可算訊號 ${signals.length} 週（${signals[0]?.date}～${signals[signals.length - 1]?.date}），其中有法人週報 ${flowWeeks} 週。`);
md.push(`- 現行規則：門檻 ${CURRENT.flowMin / 1e8} 億、尾跡＝最近 1 週位移、每組最多 ${CURRENT.top} 名（畫面看到的名單）。t 值＝每週組內平均的時間序列，Newey-West（落後期數＝持有週數）。`, "");

for (const p of PERIODS) {
  const sigs = signals.filter((s) => s.date >= p.from && s.date <= p.to);
  if (!sigs.length) continue;
  md.push(`## ${p.label}`, "");
  md.push(table("A. 純 RRG 分組（象限＋尾跡 1 週，不看資金）", evaluate(sigs, (s) => rrgOnlyGroups(s, "1w"))), "");
  md.push(spreadTable("A'. 純 RRG 組間差", sigs, (s) => rrgOnlyGroups(s, "1w"), RRG_PAIRS), "");
  if (p.key === "early" || EX === "TPEX") continue;
  md.push(table("B. 現行規則（畫面名單，每組最多 5 名）", evaluate(sigs, planGroups(CURRENT))), "");
  md.push(table("C. 現行規則、名單不截斷", evaluate(sigs, planGroups({ ...CURRENT, top: Infinity }))), "");
  md.push(spreadTable("B'. 現行規則（畫面名單）組間差", sigs, planGroups(CURRENT), PAIRS), "");
  md.push(spreadTable("C'. 現行規則（不截斷）組間差", sigs, planGroups({ ...CURRENT, top: Infinity }), PAIRS), "");
  md.push(table("E. 候選改法（只回測）", evaluate(sigs, candidateGroups)), "");
  md.push(spreadTable("E'. 候選改法組間差", sigs, candidateGroups, [["候選①強且法人流入", "現行優先布局"], ["候選②強勢（RS-Ratio≥100）", "現行優先布局"], ["候選①強且法人流入", "成交比重前5（對照）"]]), "");
  for (const rel of [0.01, 0.03]) {
    md.push(table(`D. 改用相對門檻：法人淨額占當週成交值 ≥ ${rel * 100}%（名單不截斷）`, evaluate(sigs, planGroups({ ...CURRENT, top: Infinity, relative: true, flowMin: rel }))), "");
    md.push(spreadTable(`D'. 相對門檻 ${rel * 100}% 組間差`, sigs, planGroups({ ...CURRENT, top: Infinity, relative: true, flowMin: rel }), PAIRS), "");
  }
}

// 敏感度：有法人資料全期＋兩段（上櫃沒有抓法人資料，不做）
if (EX === "TWSE") md.push("## 敏感度（名單不截斷；只列優先布局與觀察等待的 4 週、12 週）", "",
  "| 期間 | 門檻(億) | 尾跡 | 組別 | 4週平均% | 4週減全部% | 4週差距t | 12週平均% | 12週減全部% | 12週差距t | 樣本(4週) |", "|---|---|---|---|---|---|---|---|---|---|---|");
for (const p of PERIODS.filter((x) => x.key !== "early" && EX === "TWSE")) {
  const sigs = signals.filter((s) => s.date >= p.from && s.date <= p.to);
  for (const heading of ["1w", "2w"] as Heading[]) {
    for (const min of EX === "TWSE" ? [0, 2e8, 5e8, 10e8] : [0, 1e8, 3e8]) {
      const r = evaluate(sigs, planGroups({ flowMin: min, heading, top: Infinity })).out;
      for (const g of ["優先布局", "觀察等待"]) {
        const cell = (h: number) => {
          const e = r[g]?.[h];
          if (!e?.obs.length) return ["—", "—", "—"];
          const mean = e.obs.reduce((a, b) => a + b, 0) / e.obs.length;
          const dm = e.diffs.reduce((a, b) => a + b, 0) / e.diffs.length;
          return [f2(mean), f2(dm), f2(nwT(e.diffs, h))];
        };
        md.push(`| ${p.label} | ${min / 1e8} | ${heading === "1w" ? "1週" : "2週"} | ${g} | ${cell(4).join(" | ")} | ${cell(12).join(" | ")} | ${r[g]?.[4]?.obs.length ?? 0} |`);
      }
    }
  }
}
md.push("");
// 純 RRG 尾跡 2 週
md.push("## 純 RRG、尾跡改 2 週位移（全部有資料期間 2019～2026）", "");
md.push(table("A2. 純 RRG 分組（尾跡 2 週）", evaluate(signals.filter((s) => s.date >= "2019-01-01"), (s) => rrgOnlyGroups(s, "2w"))), "");
md.push(table("A1. 純 RRG 分組（尾跡 1 週，對照）", evaluate(signals.filter((s) => s.date >= "2019-01-01"), (s) => rrgOnlyGroups(s, "1w"))), "");

console.log(md.join("\n"));
