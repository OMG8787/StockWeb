import { cached, fetchWithTimeout, peekCached } from "./cache";
import { dayDataTtl, getTaiexDailyCloses } from "./marketHistory";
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

function dayKey(isoDate: string): string {
  return `sector-index:${isoDate}:v1`;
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

function loadDay(isoDate: string): Promise<SectorIndexDay> {
  return cached(dayKey(isoDate), dayDataTtl(isoDate), () => fetchDay(isoDate));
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
}

export const RRG_METHOD_NOTE =
  "以證交所類股指數週收盤對加權指數計算：RS＝100×ln(類股÷加權)、RS-Ratio＝100＋RS 的 10 週 z 分數、RS-Momentum＝100＋RS-Ratio 週變化的 10 週 z 分數（JdK 原始公式未公開，此為公開近似）";

/** 由已載入的每週資料組 RRG（純函式，有測試）。days：舊到新。 */
export function buildSectorRrg(days: SectorIndexDay[], neededWeeks: number, partial: boolean): SectorRrg {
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
    method: RRG_METHOD_NOTE,
    generatedAt: new Date().toISOString(),
  };
}

/** 本週以前每週最後一個交易日（舊到新）；今天未到公布時間就不算今天。 */
async function weeklyDates(): Promise<string[]> {
  const closes = await getTaiexDailyCloses();
  const { today, minutes } = taipeiNow();
  const trading = closes.map((c) => c.date).filter((d) => d < today || (d === today && minutes >= PUBLISH_MINUTES));
  return lastTradingDayPerWeek(trading, RRG_FETCH_WEEKS);
}

async function loadWeeklyDays(): Promise<{ days: SectorIndexDay[]; partial: boolean; needed: number }> {
  const dates = await weeklyDates();
  const got = new Map<string, SectorIndexDay>();
  const started = Date.now();
  let partial = false;
  let fetchedFromNetwork = false;
  // 新的先抓：預算用完時缺的是最舊那幾週
  for (const date of [...dates].reverse()) {
    const hit = await peekCached<SectorIndexDay>(dayKey(date)).catch(() => undefined);
    if (hit) {
      got.set(date, hit);
      continue;
    }
    if (Date.now() - started > FETCH_BUDGET_MS) {
      partial = true;
      break;
    }
    if (fetchedFromNetwork) await new Promise((r) => setTimeout(r, FETCH_GAP_MS));
    fetchedFromNetwork = true;
    const day = await loadDay(date).catch(() => null);
    if (day) got.set(date, day);
  }
  // 只留「從最新一週往回連續」的部分，中間缺一週就截斷，避免週距不等
  const days: SectorIndexDay[] = [];
  for (const date of [...dates].reverse()) {
    const d = got.get(date);
    if (!d) break;
    days.unshift(d);
  }
  if (days.length < dates.length) partial = true;
  return { days, partial, needed: dates.length };
}

/** 上市類股 RRG。資料未補齊時 partial=true、items 可能較少或為空，不丟錯。 */
export async function getSectorRrg(): Promise<SectorRrg> {
  const dates = await weeklyDates().catch(() => [] as string[]);
  const latest = dates[dates.length - 1] ?? "none";
  const key = `sector-rrg:${latest}:v1`;
  const hit = await peekCached<SectorRrg>(key).catch(() => undefined);
  if (hit) return hit;
  const { days, partial, needed } = await loadWeeklyDays();
  const result = buildSectorRrg(days, needed, partial);
  if (!partial) await cached(key, RESULT_TTL_MS, async () => result).catch(() => undefined);
  return result;
}
