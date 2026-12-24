import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import { fetchWithTimeout, mapWithConcurrency } from "@/lib/data/cache";
import { isMacroConfigured } from "@/lib/data/fred";
import { HEAVY_SWR_MS } from "@/lib/data/swrPolicy";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { shiftDay } from "./calc";
import type { MacroItem } from "./macro";

/**
 * 總經行事曆：美國重要數據公布日（FRED 官方公布排程，免費）＋四大央行利率決議日（各央行公告的年度日程）。
 * 時間一律換算成台北時間，夏令時間由時區資料庫自動處理。市場預期值沒有免費來源，改列前值與實際值。
 */
export const CALENDAR_PAST_DAYS = 14;
export const CALENDAR_FUTURE_DAYS = 35;
const TTL_MS = 12 * 60 * 60_000;
const DEGRADED_TTL_MS = 20 * 60_000;

/** FRED release_id；time＝美東公布時間 */
const RELEASES: Array<{ id: number; title: string; keys: string[]; importance: 1 | 2 | 3 }> = [
  { id: 10, title: "美國 CPI 消費者物價", keys: ["cpi", "coreCpi"], importance: 3 },
  { id: 50, title: "美國就業報告（非農、失業率）", keys: ["payrolls", "unemployment"], importance: 3 },
  { id: 54, title: "美國 PCE 物價與個人支出", keys: ["pce", "corePce"], importance: 3 },
  { id: 53, title: "美國 GDP", keys: ["usGdp"], importance: 2 },
  { id: 9, title: "美國零售銷售", keys: ["retail"], importance: 2 },
  { id: 180, title: "美國初領失業金", keys: ["claims"], importance: 1 },
];
const US_RELEASE_TIME = "08:30";

/**
 * 央行利率決議公布日（當地日期）。來源：
 * - 聯準會 2026-11-12 公告（https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm）；10/26～27 那次不做利率決議，不列。
 * - 歐洲央行行事曆（https://ecb.europa.eu/press/calendars/mgcgc/html/index.en.html）
 * - 日本央行（https://www.boj.or.jp/en/mopo/mpmsche_minu）
 * - 台灣央行 115.12.17 公告（https://www.cbc.gov.tw/tw/cp-302-197354-6795d-1.html）
 * 每年底各央行公布隔年日程後要補；行事曆超過最後一筆時 bankScheduleEndsSoon() 會提醒。
 */
export const CENTRAL_BANKS: Array<{ bank: string; key: string; tz: string; time: string | null; days: string[] }> = [
  { bank: "美國聯準會", key: "fed", tz: "America/New_York", time: "14:00", days: ["2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17", "2028-01-26"] },
  { bank: "歐洲央行", key: "ecb", tz: "Europe/Berlin", time: "14:15", days: ["2027-02-04", "2027-03-18", "2027-04-29", "2027-06-10", "2027-07-22", "2027-09-09", "2027-10-28", "2027-12-16"] },
  { bank: "日本央行", key: "boj", tz: "Asia/Tokyo", time: null, days: ["2027-01-22", "2027-03-18", "2027-04-28", "2027-06-11", "2027-07-22", "2027-09-22", "2027-10-29", "2027-12-17"] },
  { bank: "台灣央行", key: "cbc", tz: "Asia/Taipei", time: null, days: ["2027-03-18", "2027-06-17", "2027-09-23", "2027-12-16"] },
];

export interface CalendarItem {
  /** 台北日期與時間；時間不固定時 time 是 null */
  date: string;
  time: string | null;
  title: string;
  kind: "數據公布" | "利率決議";
  importance: 1 | 2 | 3;
  status: "未公布" | "已公布" | "等待更新";
  /** 公布前是目前最新值；公布後是這次的實際值與前值 */
  values: Array<{ name: string; actual: string | null; prev: string | null; surprise: string }>;
}

/** 某時區的當地時間 → 台北日期與時間 */
export function toTaipei(day: string, time: string, tz: string): { date: string; time: string } {
  const guess = Date.parse(`${day}T${time}:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(guess).map((p) => [p.type, p.value]));
  const seen = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
  const tpe = new Date(guess + (guess - seen) + 8 * 3_600_000).toISOString();
  return { date: tpe.slice(0, 10), time: tpe.slice(11, 16) };
}

export const formatMacro = (v: number | null, unit: string): string | null =>
  v == null ? null : unit === "萬人" ? `${v > 0 ? "" : "-"}${Math.abs(v).toFixed(1)} 萬人` : `${v.toFixed(Number.isInteger(v * 100) ? 2 : 3)}${unit}`;

/** 公布日的資料期間：月資料公布的是上個月以前的數字；用「資料期間結束到公布日的天數」判斷 FRED 是否已更新成這次的值 */
const MAX_LAG_DAYS = { 每日: 5, 每週: 13, 每月: 62, 每季: 125 } as Record<string, number>;

export function buildCalendar(releaseDays: Array<{ id: number; days: string[] }>, macro: MacroItem[], today: string, nowTaipei = ""): CalendarItem[] {
  const byKey = new Map(macro.map((m) => [m.key, m]));
  const from = shiftDay(today, -CALENDAR_PAST_DAYS);
  const to = shiftDay(today, CALENDAR_FUTURE_DAYS);
  const out: CalendarItem[] = [];
  const passed = (date: string, time: string | null) => date < today || (date === today && !!time && nowTaipei >= time);
  for (const r of RELEASES) {
    const days = releaseDays.find((x) => x.id === r.id)?.days ?? [];
    const lastPassed = days.map((d) => ({ d, t: toTaipei(d, US_RELEASE_TIME, "America/New_York") })).filter((x) => passed(x.t.date, x.t.time)).map((x) => x.d).sort().at(-1);
    for (const day of new Set(days)) {
      const t = toTaipei(day, US_RELEASE_TIME, "America/New_York");
      if (t.date < from || t.date > to) continue;
      const done = passed(t.date, t.time);
      const latest = done && day === lastPassed;
      const items = r.keys.map((k) => byKey.get(k)).filter((m): m is MacroItem => !!m);
      // 剛公布時 FRED 可能還沒更新：最新資料期間離公布日太久＝還是上一期
      const fresh = items.length > 0 && items.every((m) => (Date.parse(day) - Date.parse(m.date)) / 86_400_000 <= (MAX_LAG_DAYS[m.frequency] ?? 62));
      out.push({
        ...t, title: r.title, kind: "數據公布", importance: r.importance,
        status: !done ? "未公布" : latest && !fresh ? "等待更新" : "已公布",
        values: items.map((m) =>
          latest && fresh
            ? { name: m.name, actual: formatMacro(m.value, m.unit), prev: formatMacro(m.prev, m.unit), surprise: m.meaning ? `較前期${m.change! > 0 ? "上升" : "下降"}：${m.meaning}` : "跟前期相同" }
            : { name: m.name, actual: null, prev: done ? null : formatMacro(m.value, m.unit), surprise: "" },
        ),
      });
    }
  }
  for (const b of CENTRAL_BANKS) {
    const m = byKey.get(b.key);
    for (const day of b.days) {
      const t = b.time ? toTaipei(day, b.time, b.tz) : { date: day, time: null };
      if (t.date < from || t.date > to) continue;
      out.push({
        ...t, title: `${b.bank}利率決議`, kind: "利率決議", importance: 3,
        status: passed(t.date, t.time) ? "已公布" : "未公布",
        values: m ? [{ name: m.name, actual: null, prev: formatMacro(m.value, m.unit), surprise: "" }] : [],
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "99").localeCompare(b.time ?? "99"));
}

async function fetchReleaseDays(id: number, from: string): Promise<{ id: number; days: string[] }> {
  const key = process.env.FRED_API_KEY ?? "";
  const res = await fetchWithTimeout(
    `https://api.stlouisfed.org/fred/release/dates?release_id=${id}&api_key=${encodeURIComponent(key)}&file_type=json&include_release_dates_with_no_data=true&sort_order=desc&limit=60`,
    8000,
  );
  const d = (await res.json()) as { release_dates?: Array<{ date: string }> };
  return { id, days: (d.release_dates ?? []).map((x) => x.date).filter((x) => x >= from) };
}

interface ReleaseData {
  releases: Array<{ id: number; days: string[] }>;
  missing: string[];
}

export function getReleaseDays(): Promise<ReleaseData> {
  const from = shiftDay(taipeiDayKey(), -CALENDAR_PAST_DAYS - 45);
  return cachedWithDegradedPredicate(
    "global:releases:v1",
    TTL_MS,
    DEGRADED_TTL_MS,
    (v) => v.missing.length > 0,
    async () => {
      if (!isMacroConfigured()) return { releases: [], missing: RELEASES.map((r) => r.title) };
      const rows = await mapWithConcurrency(RELEASES, 3, (r) => fetchReleaseDays(r.id, from).catch(() => null));
      return { releases: rows.filter((x): x is { id: number; days: string[] } => !!x), missing: RELEASES.filter((_, i) => !rows[i]?.days.length).map((r) => r.title) };
    },
    { staleWhileRevalidateMs: HEAVY_SWR_MS * 12 },
  );
}
