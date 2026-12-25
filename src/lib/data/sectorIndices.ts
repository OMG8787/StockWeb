import { cached, fetchWithTimeout, peekCached } from "./cache";
import { dayDataTtl, getTaiexDailyCloses } from "./marketHistory";
import { fetchTpexJson } from "./tpex";
import {
  RRG_MIN_WEEKS,
  RRG_TAIL,
  computeRrgSeries,
  lastTradingDayPerWeek,
  rrgQuadrant,
  type RrgPoint,
  type RrgQuadrant,
} from "@/lib/market/rrg";

/**
 * 證交所上市類股指數（每日收盤行情 MI_INDEX type=IND 的「價格指數(臺灣證券交易所)」表，免金鑰、可帶日期）
 * → 週收盤序列 → RRG（相對輪動圖）。基準＝同一張表的「發行量加權股價指數」，兩邊同源同日。
 * 2026-12-24 實測 12/23：表內 56 列，類股指數 32 個（另有綜合類與槓桿／反向指數，見 EXCLUDED）。
 *
 * - 每個交易日一個請求、依日期快取（已收盤日 7 天、當天 1 小時，同 marketHistory.ts dayDataTtl）。
 * - 冷快取要抓 RRG_FETCH_WEEKS 天：循序、未命中快取的請求之間間隔 FETCH_GAP_MS（證交所限流），
 *   單次呼叫最多花 FETCH_BUDGET_MS，時間到就先回已有的部分（partial=true），下次呼叫接著補。
 * - 當天收盤行情 14:30 前還沒公布，不去抓今天。
 *
 * 上櫃類股（exchange=TPEX）：櫃買中心「櫃買指數暨產業分類指數(日查詢)」www/zh-tw/indexInfo/sectinx（免金鑰、可帶日期；
 * 2026-12-25 實測 12/23 共 23 列＝22 個類股＋櫃買指數，休市日回 totalCount 0），基準＝同表的櫃買指數。
 * 交易日曆沿用加權指數（兩市場同一天開休市）。
 */

const BENCH_NAME = "發行量加權股價指數";
/** 綜合類（由其他類股組成）與槓桿／反向指數，不放進 RRG */
const EXCLUDED = new Set(["水泥窯製類指數", "塑膠化工類指數", "機電類指數", "化學生技醫療類指數", "電子工業類指數"]);
const PUBLISH_MINUTES = 14 * 60 + 30;
export const RRG_FETCH_WEEKS = RRG_MIN_WEEKS + 1;
const FETCH_GAP_MS = 1500;
const FETCH_BUDGET_MS = 20_000;
const RESULT_TTL_MS = 30 * 60_000;

interface MiIndexResponse {
  stat?: string;
  date?: string;
  tables?: Array<{ title?: string; fields?: string[]; data?: string[][] }>;
}

export type RrgExchange = "TWSE" | "TPEX";

const BENCH_LABEL: Record<RrgExchange, string> = { TWSE: "加權指數", TPEX: "櫃買指數" };
const SOURCE_LABEL: Record<RrgExchange, string> = { TWSE: "證交所", TPEX: "櫃買中心" };
const OTC_BENCH_NAME = "櫃買指數";
/** 上櫃的綜合類（由其他類股組成），同上市的 EXCLUDED */
const OTC_EXCLUDED = new Set(["電子工業"]);
/** 連續這麼多天抓不到就先停（來源掛掉時不要每天都等到逾時） */
const MAX_CONSECUTIVE_FAILS = 3;

interface OtcSectorResponse {
  date?: string;
  tables?: Array<{ fields?: string[]; data?: string[][] }>;
}

export interface SectorIndexDay {
  /** YYYY-MM-DD */
  date: string;
  bench: number;
  /** 類股名稱（去掉「類指數」）→ 收盤指數 */
  sectors: Record<string, number>;
}

/** MI_INDEX type=IND JSON → 加權指數與各類股收盤（純函式，有測試）。找不到表或加權指數回 null。 */
export function parseSectorIndexDay(payload: MiIndexResponse, isoDate: string): SectorIndexDay | null {
  const table = payload.tables?.find((t) => t.title?.includes("價格指數(臺灣證券交易所)"));
  const fields = table?.fields ?? [];
  const iName = fields.indexOf("指數");
  const iClose = fields.indexOf("收盤指數");
  if (!table?.data || iName < 0 || iClose < 0) return null;
  let bench: number | undefined;
  const sectors: Record<string, number> = {};
  for (const row of table.data) {
    const name = row[iName]?.trim();
    const close = Number(row[iClose]?.replace(/,/g, ""));
    if (!name || !Number.isFinite(close) || close <= 0) continue;
    if (name === BENCH_NAME) bench = close;
    else if (name.endsWith("類指數") && !EXCLUDED.has(name) && !/兩倍|反向/.test(name)) sectors[name.replace(/類指數$/, "")] = close;
  }
  if (bench == null || Object.keys(sectors).length === 0) return null;
  return { date: isoDate, bench, sectors };
}

/** 櫃買中心 indexInfo/sectinx JSON → 櫃買指數與上櫃各類股收盤（純函式，有測試）。休市日或格式不符回 null。 */
export function parseOtcSectorIndexDay(payload: OtcSectorResponse, isoDate: string): SectorIndexDay | null {
  const table = payload.tables?.[0];
  const iName = table?.fields?.indexOf("類股名稱") ?? -1;
  const iClose = table?.fields?.indexOf("收市") ?? -1;
  if (!table?.data || iName < 0 || iClose < 0) return null;
  let bench: number | undefined;
  const sectors: Record<string, number> = {};
  for (const row of table.data) {
    const name = row[iName]?.trim();
    const close = Number(row[iClose]?.replace(/,/g, ""));
    if (!name || !Number.isFinite(close) || close <= 0) continue;
    if (name === OTC_BENCH_NAME) bench = close;
    // 名稱照櫃買中心原樣
    else if (!OTC_EXCLUDED.has(name)) sectors[name] = close;
  }
  if (bench == null || Object.keys(sectors).length === 0) return null;
  return { date: isoDate, bench, sectors };
}

function dayKey(isoDate: string, exchange: RrgExchange): string {
  return exchange === "TPEX" ? `sector-index-tpex:${isoDate}:v1` : `sector-index:${isoDate}:v1`;
}

async function fetchDay(isoDate: string): Promise<SectorIndexDay> {
  const compact = isoDate.replace(/-/g, "");
  const res = await fetchWithTimeout(`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?response=json&date=${compact}&type=IND`, 8000);
  const payload = (await res.json()) as MiIndexResponse;
  if (payload.stat !== "OK" || payload.date !== compact) throw new Error(`MI_INDEX IND ${isoDate}: no data`);
  const day = parseSectorIndexDay(payload, isoDate);
  if (!day) throw new Error(`MI_INDEX IND ${isoDate}: no sector table`);
  return day;
}

async function fetchOtcDay(isoDate: string): Promise<SectorIndexDay> {
  const url = `https://www.tpex.org.tw/www/zh-tw/indexInfo/sectinx?date=${isoDate.replace(/-/g, "/")}&response=json`;
  const payload = await fetchTpexJson<OtcSectorResponse>(url, 5000);
  if (payload.date !== isoDate.replace(/-/g, "")) throw new Error(`TPEx sectinx ${isoDate}: no data`);
  const day = parseOtcSectorIndexDay(payload, isoDate);
  if (!day) throw new Error(`TPEx sectinx ${isoDate}: no sector table`);
  return day;
}

function loadDay(isoDate: string, exchange: RrgExchange): Promise<SectorIndexDay> {
  return cached(dayKey(isoDate, exchange), dayDataTtl(isoDate), () => (exchange === "TPEX" ? fetchOtcDay(isoDate) : fetchDay(isoDate)));
}

function taipeiNow(): { today: string; minutes: number } {
  const now = new Date(Date.now() + 8 * 60 * 60_000);
  return { today: now.toISOString().slice(0, 10), minutes: now.getUTCHours() * 60 + now.getUTCMinutes() };
}

export interface SectorRrgItem {
  name: string;
  quadrant: RrgQuadrant;
  /** 最新一週的類股指數收盤與週漲跌幅(%) */
  close: number;
  weekChangePercent?: number;
  /** 尾跡（舊到新，最後一點＝最新） */
  tail: RrgPoint[];
}

export interface SectorRrg {
  /** 最新一週所用的交易日 */
  asOf: string | null;
  /** 抓到幾週／需要幾週；未補齊時 partial=true（下次呼叫會接著補） */
  loadedWeeks: number;
  neededWeeks: number;
  partial: boolean;
  items: SectorRrgItem[];
  method: string;
  generatedAt: string;
  exchange: RrgExchange;
  /** 比較基準指數名稱 */
  benchmark: string;
  /** 畫不出來或不完整時的原因（資料齊全時沒有） */
  reason?: string;
}

export function rrgMethodNote(exchange: RrgExchange): string {
  const bench = BENCH_LABEL[exchange];
  return `以${SOURCE_LABEL[exchange]}類股指數週收盤對${bench}計算：RS＝100×ln(類股÷${exchange === "TPEX" ? "櫃買" : "加權"})、RS-Ratio＝100＋RS 的 10 週 z 分數、RS-Momentum＝100＋RS-Ratio 週變化的 10 週 z 分數（JdK 原始公式未公開，此為公開近似）`;
}

/** 由已載入的每週資料組 RRG（純函式，有測試）。days：舊到新。 */
export function buildSectorRrg(days: SectorIndexDay[], neededWeeks: number, partial: boolean, exchange: RrgExchange = "TWSE", reason?: string): SectorRrg {
  const names = days.length > 0 ? Object.keys(days[days.length - 1].sectors) : [];
  const dates = days.map((d) => d.date);
  const bench = days.map((d) => d.bench);
  const items: SectorRrgItem[] = [];
  for (const name of names) {
    const series = days.map((d) => d.sectors[name] ?? NaN);
    const pts = computeRrgSeries(dates, series, bench);
    if (pts.length === 0) continue;
    const tail = pts.slice(-RRG_TAIL);
    const last = series[series.length - 1];
    const prev = series[series.length - 2];
    items.push({
      name,
      quadrant: rrgQuadrant(tail[tail.length - 1]),
      close: last,
      weekChangePercent: prev > 0 ? Math.round(((last / prev - 1) * 100) * 100) / 100 : undefined,
      tail: tail.map((p) => ({ date: p.date, ratio: Math.round(p.ratio * 100) / 100, momentum: Math.round(p.momentum * 100) / 100 })),
    });
  }
  return {
    asOf: dates[dates.length - 1] ?? null,
    loadedWeeks: days.length,
    neededWeeks,
    partial,
    items,
    method: rrgMethodNote(exchange),
    generatedAt: new Date().toISOString(),
    exchange,
    benchmark: BENCH_LABEL[exchange],
    ...(reason ? { reason } : {}),
  };
}

/** 本週以前每週最後一個交易日（舊到新）；今天未到公布時間就不算今天。 */
async function weeklyDates(): Promise<string[]> {
  const closes = await getTaiexDailyCloses();
  const { today, minutes } = taipeiNow();
  const trading = closes.map((c) => c.date).filter((d) => d < today || (d === today && minutes >= PUBLISH_MINUTES));
  return lastTradingDayPerWeek(trading, RRG_FETCH_WEEKS);
}

async function loadWeeklyDays(exchange: RrgExchange): Promise<{ days: SectorIndexDay[]; partial: boolean; needed: number; reason?: string }> {
  let dates: string[];
  try {
    dates = await weeklyDates();
  } catch (err) {
    console.error("[market] rrg trading calendar failed:", err);
    return { days: [], partial: true, needed: RRG_FETCH_WEEKS, reason: "交易日曆（加權指數日收盤）暫時取不到" };
  }
  const got = new Map<string, SectorIndexDay>();
  const started = Date.now();
  let partial = false;
  let fetchedFromNetwork = false;
  let fails = 0;
  let failedDate: string | undefined;
  // 新的先抓：預算用完時缺的是最舊那幾週
  for (const date of [...dates].reverse()) {
    const hit = await peekCached<SectorIndexDay>(dayKey(date, exchange)).catch(() => undefined);
    if (hit) {
      got.set(date, hit);
      continue;
    }
    if (Date.now() - started > FETCH_BUDGET_MS || fails >= MAX_CONSECUTIVE_FAILS) {
      partial = true;
      break;
    }
    if (fetchedFromNetwork) await new Promise((r) => setTimeout(r, FETCH_GAP_MS));
    fetchedFromNetwork = true;
    const day = await loadDay(date, exchange).catch((err) => {
      console.warn("[market] rrg day failed:", err instanceof Error ? err.message : err);
      return null;
    });
    if (day) {
      got.set(date, day);
      fails = 0;
    } else {
      fails++;
      failedDate ??= date;
    }
  }
  // 今天的類股指數還沒公布時，先用到上一週為止，不要整張圖空白
  let usable = dates;
  if (dates.length > 1 && dates[dates.length - 1] === taipeiNow().today && !got.has(dates[dates.length - 1])) {
    usable = dates.slice(0, -1);
    partial = true;
  }
  // 只留「從最新一週往回連續」的部分，中間缺一週就截斷，避免週距不等
  const days: SectorIndexDay[] = [];
  for (const date of [...usable].reverse()) {
    const d = got.get(date);
    if (!d) break;
    days.unshift(d);
  }
  if (days.length < dates.length) partial = true;
  const reason = failedDate && partial ? `${SOURCE_LABEL[exchange]} ${failedDate} 的類股指數取不到（尚未公布或來源暫時拒絕連線）` : undefined;
  return { days, partial, needed: dates.length, reason };
}

/** 類股 RRG（預設上市）。資料未補齊時 partial=true、items 可能較少或為空（reason 寫原因），不丟錯。 */
export async function getSectorRrg(exchange: RrgExchange = "TWSE"): Promise<SectorRrg> {
  const dates = await weeklyDates().catch(() => [] as string[]);
  const latest = dates[dates.length - 1] ?? "none";
  const key = `sector-rrg:${exchange}:${latest}:v2`;
  const hit = await peekCached<SectorRrg>(key).catch(() => undefined);
  if (hit) return hit;
  const { days, partial, needed, reason } = await loadWeeklyDays(exchange);
  const result = buildSectorRrg(days, needed, partial, exchange, reason);
  if (!partial) await cached(key, RESULT_TTL_MS, async () => result).catch(() => undefined);
  return result;
}
