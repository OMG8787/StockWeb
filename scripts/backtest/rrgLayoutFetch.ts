/**
 * 類股輪動「往哪裡布局」回測的歷史資料下載（2026-12-28 建立，docs/backtest/2026-12-rrg-layout.md）。
 *   npx tsx scripts/backtest/rrgLayoutFetch.ts twse   # 交易日曆＋上市每週類股指數與個股收盤＋每日 T86
 *   npx tsx scripts/backtest/rrgLayoutFetch.ts tpex   # 上櫃每週類股指數（櫃買 sectinx，可跟 twse 平行跑：不同主機）
 *
 * - 存到 <WIDE_CACHE_DIR>/rrg-layout/（本機暫存，不進 git、不進任何資料庫）。已存在的檔跳過，可續跑。
 * - 解析一律用正式站的函式：parseSectorIndexDay／parseOtcSectorIndexDay（sectorIndices.ts）、
 *   fetchTwseInstitutionalTradingAll（twse.ts，T86 外資含外資自營商／投信／自營商）。
 * - 循序、請求間隔 GAP_MS（預設 2 秒）；逾時短暫重試、HTTP 錯誤退避 30／60／120 秒，連續失敗就停（存好的不會丟）。
 * - 為了不碰正式資料庫：偵測到 TURSO／Upstash 環境變數就直接結束（不要用 --env-file=.env.local 跑）。
 */
import fs from "node:fs";
import path from "node:path";
import { WIDE_CACHE_DIR } from "./wideConfig";

for (const k of ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "UPSTASH_REDIS_REST_URL", "KV_REST_API_URL"]) {
  if (process.env[k]) {
    console.error(`偵測到 ${k}，回測不可連正式資料庫，請清空後再跑`);
    process.exit(1);
  }
}

export const RRG_DATA_DIR = path.join(WIDE_CACHE_DIR, "rrg-layout");
/** 類股指數從這個月開始抓（前 26 週當暖機，訊號從 2019-01 起） */
export const INDEX_FROM_MONTH = "2018-06";
/** 法人資料從這天開始抓（訊號 2023-01 起要用前 5 個交易日） */
export const T86_FROM = "2022-12-20";

const GAP_MS = Number(process.env.GAP_MS ?? 2000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withBackoff<T>(label: string, load: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let a = 0; a < 4; a++) {
    try {
      return await load();
    } catch (e) {
      last = e;
      if (a < 3) {
        // 逾時多半是單次連線卡住（curl 同時間正常），短暫重試；HTTP 錯誤（428／503 限流）才長退避
        const timeout = /timeout|aborted|fetch failed/i.test((e as Error).message);
        const wait = timeout ? 5_000 * (a + 1) : 30_000 * 2 ** a;
        console.warn(`${label} 失敗（${(e as Error).message}），退避 ${wait / 1000}s`);
        await sleep(wait);
      }
    }
  }
  throw new Error(`${label} 連續失敗：${(last as Error).message}`);
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function writeJson(fn: string, data: unknown) {
  fs.mkdirSync(path.dirname(fn), { recursive: true });
  fs.writeFileSync(fn, JSON.stringify(data));
}

/** 交易日曆（證交所 FMTQIK 每月市場成交資訊）。當月檔每次重抓，過去月份存檔。 */
async function calendar(): Promise<string[]> {
  const dir = path.join(RRG_DATA_DIR, "calendar");
  const now = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7);
  const all: string[] = [];
  let [y, m] = INDEX_FROM_MONTH.split("-").map(Number);
  while (`${y}-${String(m).padStart(2, "0")}` <= now) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    const fn = path.join(dir, `${ym}.json`);
    let dates: string[];
    if (fs.existsSync(fn) && ym < now) dates = JSON.parse(fs.readFileSync(fn, "utf8"));
    else {
      const j = await withBackoff(`FMTQIK ${ym}`, () =>
        getJson<{ stat?: string; data?: string[][] }>(`https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date=${y}${String(m).padStart(2, "0")}01&response=json`)
      );
      if (j.stat !== "OK" || !j.data) throw new Error(`FMTQIK ${ym} stat=${j.stat}`);
      dates = j.data.map((r) => {
        const [ry, rm, rd] = r[0].split("/").map(Number);
        return `${ry + 1911}-${String(rm).padStart(2, "0")}-${String(rd).padStart(2, "0")}`;
      });
      writeJson(fn, dates);
      await sleep(GAP_MS);
    }
    all.push(...dates);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return all.sort();
}

/** 上市公司產業別（目前名單；已下市公司查不到＝不計入資金，報告註明） */
async function companies() {
  const fn = path.join(RRG_DATA_DIR, "companies-twse.json");
  if (fs.existsSync(fn)) return;
  const { TW_INDUSTRY_NAMES } = await import("@/lib/data/twse");
  const rows = await getJson<Array<{ 公司代號: string; 產業別?: string }>>("https://openapi.twse.com.tw/v1/opendata/t187ap03_L");
  const out: Record<string, string> = {};
  for (const r of rows) if (r.公司代號) out[r.公司代號.trim()] = TW_INDUSTRY_NAMES[r.產業別?.trim() ?? ""] ?? "未分類";
  writeJson(fn, out);
  console.log(`上市公司 ${Object.keys(out).length} 家`);
}

async function twseWeeks(weekEnds: string[]) {
  const { parseSectorIndexDay } = await import("@/lib/data/sectorIndices");
  for (const date of weekEnds) {
    const fn = path.join(RRG_DATA_DIR, "twse-week", `${date}.json`);
    if (fs.existsSync(fn)) continue;
    const compact = date.replace(/-/g, "");
    const rec = await withBackoff(`MI_INDEX ${date}`, async () => {
      const j = await getJson<{ stat?: string; date?: string; tables?: Array<{ title?: string; fields?: string[]; data?: string[][] }> }>(
        `https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?response=json&date=${compact}&type=ALLBUT0999`
      );
      if (j.stat !== "OK" || j.date !== compact) throw new Error(`stat=${j.stat}`);
      const day = parseSectorIndexDay(j, date);
      if (!day) throw new Error("no sector table");
      const t = j.tables?.find((x) => x.fields?.includes("證券代號") && x.fields.includes("收盤價"));
      const stocks: Record<string, [number, number]> = {};
      if (t?.fields && t.data) {
        const iC = t.fields.indexOf("證券代號"), iP = t.fields.indexOf("收盤價"), iV = t.fields.indexOf("成交股數");
        for (const r of t.data) {
          const code = r[iC]?.trim();
          const p = Number(r[iP]?.replace(/,/g, ""));
          if (code && /^\d{4}$/.test(code) && p > 0) stocks[code] = [p, Number(r[iV]?.replace(/,/g, "")) || 0];
        }
      }
      return { day, stocks };
    });
    writeJson(fn, rec);
    console.log(`上市 ${date} 類股 ${Object.keys(rec.day.sectors).length}、個股 ${Object.keys(rec.stocks).length}`);
    await sleep(GAP_MS);
  }
}

async function t86Days(dates: string[]) {
  const { fetchTwseInstitutionalTradingAll } = await import("@/lib/data/twse");
  for (const date of dates) {
    const fn = path.join(RRG_DATA_DIR, "t86", `${date}.json`);
    if (fs.existsSync(fn)) continue;
    const rows = await withBackoff(`T86 ${date}`, async () => {
      const map = await fetchTwseInstitutionalTradingAll(date.replace(/-/g, ""), "ALLBUT0999");
      if (map.size === 0) throw new Error("empty");
      const out: Record<string, [number, number, number]> = {};
      for (const [code, c] of map) {
        if (c.date && c.date !== date) throw new Error(`date mismatch ${c.date}`);
        if (/^\d{4}$/.test(code)) out[code] = [c.foreignNetShares ?? 0, c.trustNetShares ?? 0, c.dealerNetShares ?? 0];
      }
      return out;
    });
    writeJson(fn, rows);
    console.log(`T86 ${date} ${Object.keys(rows).length} 檔`);
    await sleep(GAP_MS);
  }
}

async function tpexWeeks(weekEnds: string[]) {
  const { parseOtcSectorIndexDay } = await import("@/lib/data/sectorIndices");
  for (const date of weekEnds) {
    const fn = path.join(RRG_DATA_DIR, "tpex-week", `${date}.json`);
    if (fs.existsSync(fn)) continue;
    const day = await withBackoff(`sectinx ${date}`, async () => {
      const j = await getJson<{ date?: string; tables?: Array<{ fields?: string[]; data?: string[][] }> }>(
        `https://www.tpex.org.tw/www/zh-tw/indexInfo/sectinx?date=${date.replace(/-/g, "/")}&response=json`
      );
      if (j.date !== date.replace(/-/g, "")) throw new Error(`date=${j.date}`);
      const d = parseOtcSectorIndexDay(j, date);
      if (!d) throw new Error("no table");
      return d;
    });
    writeJson(fn, day);
    console.log(`上櫃 ${date} 類股 ${Object.keys(day.sectors).length}`);
    await sleep(GAP_MS);
  }
}

async function main() {
  const which = process.argv[2] ?? "twse";
  const { lastTradingDayPerWeek } = await import("@/lib/market/rrg");
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const cal = (await calendar()).filter((d) => d < today);
  writeJson(path.join(RRG_DATA_DIR, "calendar.json"), cal);
  const weekEnds = lastTradingDayPerWeek(cal, 100_000);
  console.log(`交易日 ${cal.length}（${cal[0]}～${cal[cal.length - 1]}），週末交易日 ${weekEnds.length}`);
  if (which === "tpex") return tpexWeeks(weekEnds);
  await companies();
  // 新的先抓：時間不夠時缺的是最舊的
  await twseWeeks([...weekEnds].reverse());
  await t86Days(cal.filter((d) => d >= T86_FROM).reverse());
  console.log("上市完成");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
