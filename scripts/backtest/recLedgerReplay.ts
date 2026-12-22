/**
 * 推薦紀錄（rec-ledger）實際紀錄重播（2026-12-22，報告 docs/backtest/2026-12-rec-quality.md）：
 *   curl -H "Authorization: Bearer $SERVICE_API_KEY" https://stock-web-rho.vercel.app/api/rec-ledger -o ledger.json
 *   npx tsx scripts/backtest/recLedgerReplay.ts <ledger.json> <日K快取資料夾>
 *
 * 用正式站真的推薦過的每一筆（推薦日、推薦價、排名、把握程度、評等出場價），配上 Yahoo 日K（未還原，跟推薦價同基準），
 * 重播 recQuality.ts 同一組方案：固定持有 5／10／20 日，以及「照建議停損」（收盤跌破停損價以收盤賣、最多 20 日）。
 * 限制：紀錄只有「新進入名單」那一筆，所以縮檔數用「進入時排名」近似；不模擬「移出名單就賣」（跟 recLedgerMath.followOutcome 不同）。
 */
import fs from "node:fs";
import path from "node:path";
import { computeHoldingStop } from "@/lib/ai/holdingStop";
import type { RecEntry } from "@/lib/ai/recLedgerMath";

type C = { time: string; open: number; high: number; low: number; close: number };
const [ledgerFn, cacheDir] = process.argv.slice(2);
const FROM = "2026-06-01";
const TO = "2026-12-23";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toUnix = (d: string) => Math.floor(Date.parse(`${d}T00:00:00+08:00`) / 1000);

async function yahoo(ysym: string): Promise<C[] | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ysym)}?period1=${toUnix(FROM)}&period2=${toUnix(TO)}&interval=1d`;
  for (let a = 0; a < 3; a++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (res.status === 404) return null;
      if (res.ok) {
        const r = ((await res.json()) as { chart: { result?: Array<{ timestamp?: number[]; indicators: { quote: Array<Record<string, (number | null)[]>> } }> } }).chart.result?.[0];
        if (!r?.timestamp?.length) return null;
        const q = r.indicators.quote[0];
        const out: C[] = [];
        r.timestamp.forEach((t, i) => {
          const [o, h, l, c] = [q.open[i], q.high[i], q.low[i], q.close[i]];
          if (o == null || h == null || l == null || c == null || !(c > 0)) return;
          out.push({ time: new Date((t + 8 * 3600) * 1000).toISOString().slice(0, 10), open: o, high: h, low: l, close: c });
        });
        return [...new Map(out.map((c) => [c.time, c])).values()];
      }
    } catch {
      /* 重試 */
    }
    await sleep(20_000 * (a + 1));
  }
  return null;
}

async function candlesOf(sym: string): Promise<C[] | null> {
  const fn = path.join(cacheDir, `${sym.replace(/\^/, "_")}.json`);
  if (fs.existsSync(fn)) return JSON.parse(fs.readFileSync(fn, "utf8")) as C[] | null;
  const ys = sym.startsWith("^") ? [sym] : [`${sym}.TW`, `${sym}.TWO`];
  let got: C[] | null = null;
  for (const y of ys) {
    got = await yahoo(y);
    await sleep(800);
    if (got && got.length > 30) break;
  }
  fs.writeFileSync(fn, JSON.stringify(got));
  return got;
}

interface Pol {
  key: string;
  ai: boolean;
  momentum: boolean;
  maxRank?: number;
  excludeLow?: boolean;
  stop: "recorded" | "near" | "trail";
  weakMaxRank?: number;
  /** 弱的定義：ma60（預設）或 ma200 */
  weakBy?: "ma60" | "ma200";
}
const POLS: Pol[] = [
  { key: "V0 現行（AI 前20＋共振、紀錄的出場價）", ai: true, momentum: true, stop: "recorded" },
  { key: "V0-AI 現行（只看 AI）", ai: true, momentum: false, stop: "recorded" },
  { key: "V1 AI 前5", ai: true, momentum: false, maxRank: 5, stop: "recorded" },
  { key: "V2 AI 排除把握程度低", ai: true, momentum: false, excludeLow: true, stop: "recorded" },
  { key: "V3 AI 近端停損", ai: true, momentum: false, stop: "near" },
  { key: "V4 AI 近端移動停損", ai: true, momentum: false, stop: "trail" },
  { key: "V4m 共振 近端移動停損", ai: false, momentum: true, stop: "trail" },
  { key: "V5 AI 大盤<MA60暫停", ai: true, momentum: false, stop: "recorded", weakMaxRank: 0 },
  { key: "V6 AI 大盤<MA60最多2檔", ai: true, momentum: false, stop: "recorded", weakMaxRank: 2 },
  { key: "C2 AI 前10＋排除低＋移動停損＋弱市最多2檔", ai: true, momentum: false, maxRank: 10, excludeLow: true, stop: "trail", weakMaxRank: 2 },
  { key: "C2-5 AI 前5＋排除低＋移動停損＋弱市最多2檔", ai: true, momentum: false, maxRank: 5, excludeLow: true, stop: "trail", weakMaxRank: 2 },
  { key: "C4 AI 前5＋移動停損（事後組合）", ai: true, momentum: false, maxRank: 5, stop: "trail" },
  { key: "C5 AI 前10＋移動停損（事後組合）", ai: true, momentum: false, maxRank: 10, stop: "trail" },
  { key: "C6 AI 前5＋移動停損＋弱市最多2檔（事後組合）", ai: true, momentum: false, maxRank: 5, stop: "trail", weakMaxRank: 2 },
  { key: "X1 AI 大盤<MA200最多2檔", ai: true, momentum: false, stop: "recorded", weakMaxRank: 2, weakBy: "ma200" },
  { key: "X3 AI 前5＋移動停損＋MA200最多2檔", ai: true, momentum: false, maxRank: 5, stop: "trail", weakMaxRank: 2, weakBy: "ma200" },
  { key: "C8 AI 近端停損＋弱市最多2檔", ai: true, momentum: false, stop: "near", weakMaxRank: 2 },
  { key: "C2m 共振＋移動停損＋弱市最多2檔", ai: false, momentum: true, stop: "trail", weakMaxRank: 2 },
];

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : NaN;
};
const f2 = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(2)}` : "—");
const tstat = (v: number[]) => {
  const m = mean(v);
  const sd = Math.sqrt(mean(v.map((x) => (x - m) ** 2)));
  return sd > 0 ? m / (sd / Math.sqrt(v.length)) : NaN;
};

(async () => {
  fs.mkdirSync(cacheDir, { recursive: true });
  const led = JSON.parse(fs.readFileSync(ledgerFn, "utf8")) as { entries: RecEntry[]; bench: Record<string, number> };
  const syms = [...new Set(led.entries.map((e) => e.symbol))];
  const cs = new Map<string, C[]>();
  for (const s of syms) {
    const c = await candlesOf(s);
    if (c) cs.set(s, c);
  }
  const twii = (await candlesOf("^TWII"))!;
  const b50 = (await candlesOf("0050"))!;
  const weak = new Set<string>();
  twii.forEach((c, k) => {
    if (k >= 59 && c.close < twii.slice(k - 59, k + 1).reduce((a, x) => a + x.close, 0) / 60) weak.add(c.time);
  });
  // 200 日線：另讀長期加權日K（argv[4]，recQuality 用的 _TWII_long.json 同一份）
  const longFn = process.argv[4];
  const tl = longFn && fs.existsSync(longFn) ? (JSON.parse(fs.readFileSync(longFn, "utf8")) as { candles: C[] }).candles : twii;
  const weak200 = new Set<string>();
  tl.forEach((c, k) => {
    if (k >= 199 && c.close < tl.slice(k - 199, k + 1).reduce((a, x) => a + x.close, 0) / 200) weak200.add(c.time);
  });
  const bIdx = new Map(b50.map((c, i) => [c.time, i]));
  const days = [...new Set(led.entries.map((e) => e.day))].sort();
  console.log(`紀錄 ${led.entries.length} 筆、${syms.length} 檔（日K抓到 ${cs.size} 檔）、${days.length} 個推薦日；大盤<MA60 的推薦日 ${days.filter((d) => weak.has(d)).length} 天、<MA200 ${days.filter((d) => weak200.has(d)).length} 天\n`);
  console.log("| 方案 | 筆數 | 每推薦日新增 | 5日 勝率／平均 | 10日 勝率／平均 | 20日 勝率／平均／中位／最差 | 20日相對0050 | 照建議停損 勝率／平均／中位／最差（t） | 停損相對0050 | 去掉最好5%後平均 | 組合累積% | 組合最大回撤% |");
  console.log("|---|---:|---:|---|---|---|---:|---|---:|---:|---:|---:|");
  const skipped = new Set<string>();
  for (const pol of POLS) {
    const fixed: Record<number, number[]> = { 5: [], 10: [], 20: [] };
    const fx20: number[] = [];
    const fol: number[] = [];
    const folX: number[] = [];
    const dayRets = new Map<string, number[]>();
    let n = 0;
    for (const e of led.entries) {
      if ((e.source === "ai" && !pol.ai) || (e.source === "momentum" && !pol.momentum)) continue;
      const rank = e.rank ?? 99;
      if (pol.maxRank != null && rank > pol.maxRank) continue;
      if (pol.excludeLow && /把握程度：低/.test(e.confidence ?? "")) continue;
      if (pol.weakMaxRank != null && (pol.weakBy === "ma200" ? weak200 : weak).has(e.day) && rank > pol.weakMaxRank) continue;
      const c = cs.get(e.symbol);
      if (!c) continue;
      const i = c.findIndex((x) => x.time === e.day);
      if (i < 20) continue;
      // Yahoo 資料對不上紀錄（例：6870 騰雲 Yahoo 隔日 123、紀錄收盤 492）就略過，避免假的大虧損
      const bad = e.path.some(([d, close]) => {
        const k = c.findIndex((x) => x.time === d);
        return k >= 0 && Math.abs(c[k].close / close - 1) > 0.1;
      });
      if (bad) {
        skipped.add(e.symbol);
        continue;
      }
      n++;
      const p0 = e.price;
      for (const h of [5, 10, 20]) if (c[i + h]) fixed[h].push((c[i + h].close / p0 - 1) * 100);
      const bi = bIdx.get(e.day);
      if (c[i + 20] && bi != null && bIdx.has(c[i + 20].time)) fx20.push((c[i + 20].close / p0 - 1) * 100 - (b50[bIdx.get(c[i + 20].time)!].close / b50[bi].close - 1) * 100);
      let stop: number | null =
        pol.stop === "recorded" ? (e.stop ?? null) : (computeHoldingStop({ candles: c.slice(0, i + 1), price: p0, market: "TW" })?.price ?? null);
      let k = i + 1;
      let out: number | null = null;
      for (; k <= i + 20 && k < c.length; k++) {
        if (stop != null && c[k].close <= stop) {
          out = c[k].close;
          break;
        }
        if (k === i + 20) {
          out = c[k].close;
          break;
        }
        if (pol.stop === "trail") {
          const ns = computeHoldingStop({ candles: c.slice(0, k + 1), price: c[k].close, market: "TW" })?.price ?? null;
          if (ns != null && (stop == null || ns > stop)) stop = ns;
        }
      }
      // 組合模擬用：每天的報酬（含還沒結算的持有中部位，算到最新一天）
      for (let j = i + 1; j <= Math.min(k, c.length - 1); j++) {
        const r = (c[j].close / (j === i + 1 ? p0 : c[j - 1].close) - 1) * 100 - (j === i + 1 ? 0.4 : 0);
        dayRets.set(c[j].time, [...(dayRets.get(c[j].time) ?? []), r]);
      }
      if (out == null) continue; // 還沒結算（持有中）
      const r = (out / p0 - 1) * 100 - 0.4;
      fol.push(r);
      const be = bIdx.get(c[k].time);
      if (bi != null && be != null) folX.push(r + 0.4 - (b50[be].close / b50[bi].close - 1) * 100);
    }
    let nav = 1, peak = 1, mdd = 0;
    for (const cd of b50.filter((x) => x.time > days[0])) {
      const rs = dayRets.get(cd.time);
      const slots = pol.maxRank ?? 20;
      nav *= 1 + (rs ?? []).reduce((a, b) => a + b, 0) / Math.max(slots, rs?.length ?? 0) / 100;
      peak = Math.max(peak, nav);
      mdd = Math.min(mdd, (nav / peak - 1) * 100);
    }
    const cell = (v: number[], worst = false) =>
      `${((v.filter((x) => x > 0).length / Math.max(1, v.length)) * 100).toFixed(0)}%／${f2(mean(v))}${worst ? `／${f2(median(v))}／${f2(Math.min(...v))}` : ""}`;
    const sorted = [...fol].sort((a, b) => a - b);
    const cut = sorted.slice(0, Math.max(1, Math.floor(sorted.length * 0.95)));
    console.log(
      `| ${pol.key} | ${n} | ${(n / days.length).toFixed(1)} | ${cell(fixed[5])} | ${cell(fixed[10])} | ${cell(fixed[20], true)}（n=${fixed[20].length}） | ${f2(mean(fx20))} | ${cell(fol, true)}（${f2(tstat(fol))}，n=${fol.length}） | ${f2(mean(folX))} | ${f2(mean(cut))} | ${f2((nav - 1) * 100)} | ${f2(mdd)} |`
    );
  }
  {
    const bs = b50.filter((x) => x.time >= days[0]);
    let pk = bs[0].close, md = 0;
    for (const x of bs) {
      pk = Math.max(pk, x.close);
      md = Math.min(md, (x.close / pk - 1) * 100);
    }
    console.log(`\n同期 0050（${days[0]}～${bs[bs.length - 1].time}）：累積 ${f2((bs[bs.length - 1].close / bs[0].close - 1) * 100)}%、最大回撤 ${f2(md)}%（組合模擬：資金分成「名單上限」份（沒有上限＝20）、每檔 1 份、空位＝現金、扣來回成本 0.4%）`);
  }
  console.log(`\nYahoo 日K與紀錄收盤差超過 10% 而略過的股票：${[...skipped].join("、") || "無"}`);
})();
