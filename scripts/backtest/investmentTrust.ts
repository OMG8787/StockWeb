/**
 * 投信籌碼訊號回測（2026-12-27 使用者：「投信的數據…股票買賣超投信買賣多少，方便判斷預測，之後看到哪些股票有動作時就可以預測漲跌」）。
 *   npx tsx scripts/backtest/investmentTrust.ts
 *
 * 資料：既有回測快取（regimeConfig 的 IS／OOS 股票池＋日K＋daily-chips 逐檔三大法人，dailyChipsFetch.ts 下載，FinMind 免費 API）。
 * 規則全部在看結果之前寫死（不依結果調參）：
 * - 訊號日 d 只用 d 當天收盤後已公布的投信買賣超（T86 約 16 點公布）；報酬從 d+1 開盤進場、持有 h 日後收盤出場（h＝5／10／20）。
 * - 超額＝個股報酬 −「同一訊號日、同市值層級（大／中／小型）所有股票」同一窗口平均報酬；另列相對 0050 同窗口（同樣 d+1 開盤進場）。
 * - t 值＝以訊號日為單位的平均超額序列做 Newey-West（落後期數＝持有日數，持有期重疊）。
 * 訊號（事件型，只在條件「剛成立」那天記一筆，避免同一段連買重複計數）：
 *   A 投信連買滿 3 日（當天恰為連續買超第 3 日）
 *   B 投信連買滿 5 日
 *   C 投信由賣轉買（今天買超、前一日賣超、且前 5 日累計賣超）
 *   D 投信單日大買（今日買超 ≥ 近 20 日平均成交量的 5%，且前一日未達此門檻）
 *   E 近 5 日投信累計買超占近 5 日成交量比例：每日橫斷面前 10%（且 >0）——狀態型，每天都記
 *   F 投信連賣滿 3 日（反向對照，預期落後）
 *   G 投信由買轉賣（C 的鏡像對照：若 G 也有同樣超額，代表 C 的超額來自「投信有在動的股票」而不是買超方向）
 * 占股本比例：回測快取沒有歷史股本，不測（正式站功能有股本才算）。
 */
import fs from "node:fs";
import path from "node:path";
import type { Candle } from "@/lib/data/types";
import type { Tier } from "./wideData";
import { IS, OOS, type PeriodConfig } from "./regimeConfig";
import { buildUniverseFor, loadCandlesFor } from "./regimeData";

const HS = [5, 10, 20] as const;
type H = (typeof HS)[number];
interface DayChips { date: string; trust: number }
interface Obs { date: string; sym: string; tier: Tier; ex: Record<H, number | null>; ex50: Record<H, number | null>; raw: Record<H, number | null> }

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
function nwT(series: number[], lag: number): number {
  const T = series.length;
  if (T < 4) return NaN;
  const mu = mean(series);
  const dev = series.map((x) => x - mu);
  const gamma = (l: number) => dev.slice(l).reduce((a, x, k) => a + x * dev[k], 0) / T;
  let v = gamma(0);
  for (let l = 1; l <= lag; l++) v += 2 * (1 - l / (lag + 1)) * gamma(l);
  return v > 0 ? mu / Math.sqrt(v / T) : NaN;
}
const fwd = (cs: Candle[], i: number, h: number) => (cs[i + 1] && cs[i + h] ? (cs[i + h].close / cs[i + 1].open - 1) * 100 : null);

function loadChips(p: PeriodConfig, sym: string): DayChips[] | null {
  const fn = path.join(p.cacheDir, "daily-chips", `${sym}.json`);
  if (!fs.existsSync(fn)) return null;
  const rows = (JSON.parse(fs.readFileSync(fn, "utf8")) as { rows: DayChips[] }).rows;
  return rows?.length ? rows : null;
}

const SIGNALS = ["A 連買滿3日", "B 連買滿5日", "C 由賣轉買", "D 單日大買≥均量5%", "E 5日買超占量前10%", "F 連賣滿3日(反向)", "G 由買轉賣(C的對照)"] as const;
type Sig = (typeof SIGNALS)[number];

function run(p: PeriodConfig, from: string, to: string, label: string) {
  const { universe } = buildUniverseFor(p);
  const bench = loadCandlesFor(p, "_0050")!;
  const bIdx = new Map(bench.map((c, i) => [c.time, i]));
  const tierAcc = new Map<string, number[]>();
  interface Pre { sym: string; tier: Tier; date: string; raw: Record<H, number | null>; r50: Record<H, number | null>; flags: Set<Sig>; ratio5: number | null }
  const pre: Pre[] = [];
  let used = 0;
  for (const u of universe) {
    const cs = loadCandlesFor(p, u.sym);
    const dc = loadChips(p, u.sym);
    if (!cs || !dc) continue;
    used++;
    const trustBy = new Map(dc.map((r) => [r.date, r.trust]));
    // 以日K交易日為軸；某日沒有籌碼列＝投信 0（FinMind 該日無資料時視為無買賣）
    const t = cs.map((c) => trustBy.get(c.time) ?? 0);
    let buyStreak = 0, sellStreak = 0;
    for (let i = 0; i < cs.length; i++) {
      buyStreak = t[i] > 0 ? buyStreak + 1 : 0;
      sellStreak = t[i] < 0 ? sellStreak + 1 : 0;
      const date = cs[i].time;
      if (date < from || date > to || i < 21 || cs[i].volume === 0) continue;
      const raw = {} as Record<H, number | null>, r50 = {} as Record<H, number | null>;
      const bi = bIdx.get(date);
      for (const h of HS) {
        raw[h] = fwd(cs, i, h);
        r50[h] = bi != null ? fwd(bench, bi, h) : null;
        if (raw[h] != null) {
          const k = `${date}|${u.tier}|${h}`;
          const arr = tierAcc.get(k);
          if (arr) arr.push(raw[h]!); else tierAcc.set(k, [raw[h]!]);
        }
      }
      const flags = new Set<Sig>();
      if (buyStreak === 3) flags.add("A 連買滿3日");
      if (buyStreak === 5) flags.add("B 連買滿5日");
      const prev5 = t.slice(i - 5, i).reduce((a, x) => a + x, 0);
      if (t[i] > 0 && t[i - 1] < 0 && prev5 < 0) flags.add("C 由賣轉買");
      const avgVol = (k: number) => cs.slice(k - 20, k).reduce((a, c) => a + c.volume, 0) / 20;
      const big = (k: number) => { const av = avgVol(k); return av > 0 && t[k] >= av * 0.05; };
      if (big(i) && !big(i - 1)) flags.add("D 單日大買≥均量5%");
      if (sellStreak === 3) flags.add("F 連賣滿3日(反向)");
      if (t[i] < 0 && t[i - 1] > 0 && prev5 > 0) flags.add("G 由買轉賣(C的對照)");
      const vol5 = cs.slice(i - 4, i + 1).reduce((a, c) => a + c.volume, 0);
      const net5 = t.slice(i - 4, i + 1).reduce((a, x) => a + x, 0);
      pre.push({ sym: u.sym, tier: u.tier, date, raw, r50, flags, ratio5: vol5 > 0 ? net5 / vol5 : null });
    }
  }
  // E：每日橫斷面前 10%（且 > 0）
  const byDate = new Map<string, Pre[]>();
  for (const x of pre) { const a = byDate.get(x.date); if (a) a.push(x); else byDate.set(x.date, [x]); }
  for (const arr of byDate.values()) {
    const ok = arr.filter((x) => x.ratio5 != null).sort((a, b) => b.ratio5! - a.ratio5!);
    const n = Math.max(1, Math.floor(ok.length * 0.1));
    for (const x of ok.slice(0, n)) if (x.ratio5! > 0) x.flags.add("E 5日買超占量前10%");
  }
  const tierAvg = new Map<string, number>();
  for (const [k, v] of tierAcc) tierAvg.set(k, mean(v));
  const obsBy = new Map<Sig, Obs[]>(SIGNALS.map((s) => [s, []]));
  for (const x of pre) {
    if (!x.flags.size) continue;
    const ex = {} as Record<H, number | null>, ex50 = {} as Record<H, number | null>;
    for (const h of HS) {
      const avg = tierAvg.get(`${x.date}|${x.tier}|${h}`);
      ex[h] = x.raw[h] != null && avg != null ? x.raw[h]! - avg : null;
      ex50[h] = x.raw[h] != null && x.r50[h] != null ? x.raw[h]! - x.r50[h]! : null;
    }
    for (const s of x.flags) obsBy.get(s)!.push({ date: x.date, sym: x.sym, tier: x.tier, ex, ex50, raw: x.raw });
  }
  const f2 = (v: number) => (Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}` : "—");
  const series = (os: Obs[], get: (o: Obs) => number | null) => {
    const by = new Map<string, number[]>();
    for (const o of os) { const v = get(o); if (v != null) { const a = by.get(o.date); if (a) a.push(v); else by.set(o.date, [v]); } }
    return [...by.keys()].sort().map((k) => mean(by.get(k)!));
  };
  console.log(`\n### ${label}（股票池 ${used} 檔，訊號期 ${from}～${to}）\n`);
  console.log("| 訊號 | 筆數 | 訊號日數 | 5日 超額同層級（t） | 10日 超額同層級（t） | 20日 超額同層級（t） | 20日 超額0050（t） | 20日 勝率（報酬>0） |");
  console.log("|---|---|---|---|---|---|---|---|");
  for (const s of SIGNALS) {
    const os = obsBy.get(s)!;
    const cells = HS.map((h) => {
      const ss = series(os, (o) => o.ex[h]);
      return `${f2(mean(os.map((o) => o.ex[h]).filter((v): v is number => v != null)))}（${f2(nwT(ss, h))}）`;
    });
    const e50 = os.map((o) => o.ex50[20]).filter((v): v is number => v != null);
    const r20 = os.map((o) => o.raw[20]).filter((v): v is number => v != null);
    console.log(`| ${s} | ${os.length} | ${new Set(os.map((o) => o.date)).size} | ${cells.join(" | ")} | ${f2(mean(e50))}（${f2(nwT(series(os, (o) => o.ex50[20]), 20))}） | ${r20.length ? ((r20.filter((v) => v > 0).length / r20.length) * 100).toFixed(1) : "—"}% |`);
  }
}

run(IS, IS.signalStart, IS.signalEnd, IS.label);
run(OOS, OOS.signalStart, OOS.signalEnd, OOS.label);
run(IS, "2026-09-01", "2026-11-20", "近期 2026-09～11（樣本內延伸，20 日窗口需到 12/22）");
