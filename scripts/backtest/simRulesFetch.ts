/**
 * simRules.ts（組合規則回測）需要、但既有快取沒有的日K：00632R（反向）、00631L（2 倍槓桿）、長期加權指數（算 250 日線）。
 *   npx tsx scripts/backtest/simRulesFetch.ts
 * 已存在的檔跳過。不 import regimeFetch.ts／wideFetch.ts：它們載入時就會執行 main()。
 * 價格用 Yahoo 還原權息（同 regimeFetch.ts）。
 */
import fs from "node:fs";
import path from "node:path";
import { IS, OOS, type PeriodConfig } from "./regimeConfig";

const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toUnix = (d: string) => Math.floor(new Date(`${d}T00:00:00+08:00`).getTime() / 1000);

interface YahooChart {
  chart: { result?: Array<{ timestamp?: number[]; indicators: { quote: Array<Record<"open" | "high" | "low" | "close" | "volume", (number | null)[]>>; adjclose?: Array<{ adjclose: (number | null)[] }> } }> };
}

async function fetchYahoo(ysym: string, from: string, to: string, fn: string): Promise<void> {
  if (fs.existsSync(fn)) return console.log(`已有 ${path.basename(fn)}`);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ysym)}?period1=${toUnix(from)}&period2=${toUnix(to)}&interval=1d&events=div%2Csplit`;
  const res = await fetch(url, { headers: UA });
  await sleep(1500);
  if (!res.ok) throw new Error(`Yahoo ${ysym} HTTP ${res.status}`);
  const r = ((await res.json()) as YahooChart).chart.result?.[0];
  if (!r?.timestamp?.length) throw new Error(`Yahoo ${ysym} 沒有資料`);
  const q = r.indicators.quote[0];
  const adj = r.indicators.adjclose?.[0]?.adjclose;
  const byDay = new Map<string, { time: string; open: number; high: number; low: number; close: number; volume: number }>();
  r.timestamp.forEach((ts, i) => {
    const [o, h, l, c] = [q.open[i], q.high[i], q.low[i], q.close[i]];
    if (o == null || h == null || l == null || c == null || !(c > 0)) return;
    const f = adj?.[i] != null ? adj[i]! / c : 1;
    const time = new Date((ts + 8 * 3600) * 1000).toISOString().slice(0, 10);
    byDay.set(time, { time, open: o * f, high: h * f, low: l * f, close: c * f, volume: q.volume[i] ?? 0 });
  });
  fs.writeFileSync(fn, JSON.stringify({ symbol: ysym, candles: [...byDay.values()] }));
  console.log(`Yahoo ${ysym} → ${path.basename(fn)}（${byDay.size} 根）`);
}

async function main() {
  for (const p of [IS, OOS] as PeriodConfig[]) {
    const dir = path.join(p.cacheDir, "charts");
    // 長期指數：往前多抓約 1.5 年，期初就有 250 日線
    const longFrom = `${Number(p.chartFrom.slice(0, 4)) - 2}${p.chartFrom.slice(4)}`;
    await fetchYahoo("^TWII", longFrom, p.chartTo, path.join(dir, "_TWII_long.json"));
    await fetchYahoo("00632R.TW", p.chartFrom, p.chartTo, path.join(dir, "_00632R.json"));
    await fetchYahoo("00631L.TW", p.chartFrom, p.chartTo, path.join(dir, "_00631L.json"));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
