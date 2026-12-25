/**
 * 抓連動預測要用的資產長期日 K（Yahoo 公開端點，免費），快取在 .cache/macro/LK_<key>.csv。
 * 用法：npx tsx scripts/backtest/linkage/fetch.ts [--force]
 * 循序抓、每筆間隔 1 秒，避免被限流。
 */
import fs from "node:fs";
import path from "node:path";
import { CACHE_DIR, fetchYahoo, loadSeries } from "../macro/fetch";
import { ASSET_BY_KEY } from "@/lib/global/assets";
import { LINKAGE_ASSETS } from "./config";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const lkId = (key: string) => `LK_${key}`;

async function main() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const force = process.argv.includes("--force");
  for (const key of LINKAGE_ASSETS) {
    const id = lkId(key);
    const cachedRows = force ? null : loadSeries(id);
    if (cachedRows) {
      console.log(`${id}\t${cachedRows[0]?.[0]}\t${cachedRows.at(-1)?.[0]}\t${cachedRows.length}\t快取`);
      continue;
    }
    try {
      const rows = await fetchYahoo(ASSET_BY_KEY.get(key)!.symbol);
      fs.writeFileSync(path.join(CACHE_DIR, `${id}.csv`), "date,value\n" + rows.map((r) => r.join(",")).join("\n") + "\n");
      console.log(`${id}\t${rows[0]?.[0]}\t${rows.at(-1)?.[0]}\t${rows.length}`);
    } catch (e) {
      console.log(`${id}\t失敗 ${(e as Error).message}`);
    }
    await sleep(1000);
  }
}

if (/linkage[\\/]fetch/.test(process.argv[1] ?? "")) main();
