/**
 * 抓產業籃子成分股（Yahoo 還原日K）與額外的 FRED 月／週資料，快取在 .cache/macro/（同 scripts/backtest/macro）。
 * 用法：npx tsx scripts/backtest/macroSector/fetch.ts [--force]
 * 先跑過 scripts/backtest/macro/fetch.ts（驅動因子的日資料在那裡）。
 */
import fs from "node:fs";
import path from "node:path";
import { CACHE_DIR, fetchFred, fetchYahoo, loadSeries } from "../macro/fetch";
import { EXTRA_FRED, SECTORS } from "./config";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const stockId = (sym: string) => `STK_${sym.replace(/[^A-Z0-9]/gi, "_")}`;

async function main() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const force = process.argv.includes("--force");
  const jobs: Array<{ id: string; run: () => Promise<[string, number][]> }> = [
    ...SECTORS.flatMap((s) => s.symbols.map((sym) => ({ id: stockId(sym), run: () => fetchYahoo(sym) }))),
    ...EXTRA_FRED.map((code) => ({ id: code, run: () => fetchFred(code) })),
  ];
  for (const j of jobs) {
    if (!force && loadSeries(j.id)) {
      const rows = loadSeries(j.id)!;
      console.log(`${j.id}\t${rows[0]?.[0]}\t${rows.at(-1)?.[0]}\t${rows.length}\t快取`);
      continue;
    }
    try {
      const rows = await j.run();
      fs.writeFileSync(path.join(CACHE_DIR, `${j.id}.csv`), "date,value\n" + rows.map((r) => r.join(",")).join("\n") + "\n");
      console.log(`${j.id}\t${rows[0]?.[0]}\t${rows.at(-1)?.[0]}\t${rows.length}`);
    } catch (e) {
      console.log(`${j.id}\t失敗 ${(e as Error).message}`);
    }
    await sleep(700);
  }
}

if (/macroSector[\\/]fetch/.test(process.argv[1] ?? "")) main();
