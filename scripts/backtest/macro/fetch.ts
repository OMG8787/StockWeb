/**
 * 長期跨資產資料抓取（零花費：FRED 公開 CSV 免金鑰、Yahoo chart 公開端點）。
 * 快取在 .cache/macro/<id>.csv（date,value），已存在就不重抓；加 --force 重抓。
 * 用法：npx tsx scripts/backtest/macro/fetch.ts
 */
import fs from "node:fs";
import path from "node:path";

export const CACHE_DIR = path.join(process.cwd(), ".cache", "macro");

export type Src = { id: string; kind: "fred" | "yahoo"; code: string; desc: string; freq: "D" | "M" | "W" };

export const SERIES: Src[] = [
  { id: "TWII", kind: "yahoo", code: "^TWII", desc: "台股加權指數", freq: "D" },
  { id: "TW0050", kind: "yahoo", code: "0050.TW", desc: "元大台灣50", freq: "D" },
  { id: "SPX", kind: "yahoo", code: "^GSPC", desc: "S&P 500", freq: "D" },
  { id: "NASDAQ", kind: "fred", code: "NASDAQCOM", desc: "那斯達克綜合指數", freq: "D" },
  { id: "SOX", kind: "yahoo", code: "^SOX", desc: "費城半導體指數", freq: "D" },
  { id: "N225", kind: "yahoo", code: "^N225", desc: "日經225", freq: "D" },
  { id: "KOSPI", kind: "yahoo", code: "^KS11", desc: "韓國綜合", freq: "D" },
  { id: "HSI", kind: "yahoo", code: "^HSI", desc: "恆生指數", freq: "D" },
  { id: "VIX", kind: "fred", code: "VIXCLS", desc: "VIX 恐慌指數", freq: "D" },
  { id: "DGS2", kind: "fred", code: "DGS2", desc: "美國2年公債殖利率", freq: "D" },
  { id: "DGS10", kind: "fred", code: "DGS10", desc: "美國10年公債殖利率", freq: "D" },
  { id: "T10Y2Y", kind: "fred", code: "T10Y2Y", desc: "殖利率曲線 10Y-2Y", freq: "D" },
  { id: "T10Y3M", kind: "fred", code: "T10Y3M", desc: "殖利率曲線 10Y-3M", freq: "D" },
  { id: "HYOAS", kind: "fred", code: "BAMLH0A0HYM2", desc: "美國高收益債信用利差", freq: "D" },
  { id: "USDTWD", kind: "fred", code: "DEXTAUS", desc: "台幣兌美元", freq: "D" },
  { id: "USD_BROAD", kind: "fred", code: "DTWEXBGS", desc: "美元廣義指數", freq: "D" },
  { id: "USD_MAJOR", kind: "fred", code: "DTWEXM", desc: "美元主要貨幣指數(舊版)", freq: "D" },
  { id: "WTI", kind: "fred", code: "DCOILWTICO", desc: "WTI 原油", freq: "D" },
  { id: "GOLD", kind: "yahoo", code: "GC=F", desc: "黃金期貨", freq: "D" },
  { id: "COPPER", kind: "yahoo", code: "HG=F", desc: "銅期貨", freq: "D" },
  { id: "BTC", kind: "fred", code: "CBBTCUSD", desc: "比特幣", freq: "D" },
  { id: "NFCI", kind: "fred", code: "NFCI", desc: "芝加哥聯準銀行金融狀況指數", freq: "W" },
  { id: "STLFSI", kind: "fred", code: "STLFSI4", desc: "聖路易金融壓力指數", freq: "W" },
  { id: "BUND10", kind: "fred", code: "IRLTLT01DEM156N", desc: "德國10年公債(月)", freq: "M" },
  { id: "JGB10", kind: "fred", code: "IRLTLT01JPM156N", desc: "日本10年公債(月)", freq: "M" },
  { id: "GILT10", kind: "fred", code: "IRLTLT01GBM156N", desc: "英國10年公債(月)", freq: "M" },
  { id: "KR10", kind: "fred", code: "IRLTLT01KRM156N", desc: "韓國10年公債(月)", freq: "M" },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string): Promise<string> {
  let err: unknown;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(40000) });
      if (r.ok) return await r.text();
      err = new Error(`HTTP ${r.status}`);
    } catch (e) {
      err = e;
    }
    await sleep(2000 * (i + 1));
  }
  throw err;
}

export async function fetchFred(code: string): Promise<[string, number][]> {
  const t = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${code}`);
  const out: [string, number][] = [];
  for (const line of t.split("\n").slice(1)) {
    const [d, v] = line.trim().split(",");
    const n = Number(v);
    if (d && v && v !== "." && Number.isFinite(n)) out.push([d, n]);
  }
  return out;
}

export async function fetchYahoo(code: string): Promise<[string, number][]> {
  const now = Math.floor(Date.now() / 1000);
  const t = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}?period1=0&period2=${now}&interval=1d&events=div%7Csplit`);
  const j = JSON.parse(t);
  const r = j.chart.result[0];
  const ts: number[] = r.timestamp ?? [];
  const adj = r.indicators.adjclose?.[0]?.adjclose as (number | null)[] | undefined;
  const cl = r.indicators.quote[0].close as (number | null)[];
  const off = (r.meta.gmtoffset ?? 0) as number;
  const out: [string, number][] = [];
  for (let i = 0; i < ts.length; i++) {
    const v = (adj ?? cl)[i];
    if (v == null || !Number.isFinite(v)) continue;
    out.push([new Date((ts[i] + off) * 1000).toISOString().slice(0, 10), v]);
  }
  return out;
}

export function loadSeries(id: string): [string, number][] | null {
  const f = path.join(CACHE_DIR, `${id}.csv`);
  if (!fs.existsSync(f)) return null;
  return fs.readFileSync(f, "utf8").trim().split("\n").slice(1).map((l) => {
    const [d, v] = l.split(",");
    return [d, Number(v)] as [string, number];
  });
}

async function main() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const force = process.argv.includes("--force");
  console.log("id\tstart\tend\tn\tsource");
  for (const s of SERIES) {
    const f = path.join(CACHE_DIR, `${s.id}.csv`);
    let rows: [string, number][] | null = force ? null : loadSeries(s.id);
    if (!rows) {
      try {
        rows = s.kind === "fred" ? await fetchFred(s.code) : await fetchYahoo(s.code);
        if (rows.length) fs.writeFileSync(f, "date,value\n" + rows.map((r) => r.join(",")).join("\n") + "\n");
      } catch (e) {
        console.log(`${s.id}\t-\t-\t0\tFAILED ${(e as Error).message}`);
        continue;
      }
      await sleep(800);
    }
    if (!rows.length) { console.log(`${s.id}\t-\t-\t0\tEMPTY ${s.code}`); continue; }
    console.log(`${s.id}\t${rows[0][0]}\t${rows[rows.length - 1][0]}\t${rows.length}\t${s.kind}:${s.code}`);
  }
}

if (process.argv[1]?.includes("fetch")) main();
