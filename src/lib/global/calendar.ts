import { shiftDay } from "./calc";
import type { MacroItem } from "./macro";

/**
 * 總經行事曆：美國重要數據公布日（官方年度日程）＋四大央行利率決議日（各央行公告的年度日程）。
 * 時間一律換算成台北時間，夏令時間由時區資料庫自動處理。市場預期值沒有免費來源，改列前值與實際值。
 */
export const CALENDAR_PAST_DAYS = 14;
export const CALENDAR_FUTURE_DAYS = 35;

/**
 * 美國數據公布日（美東 08:30）。來源：白宮管理預算局 2027 年主要經濟指標發布日程
 *（https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf）；2026 年 12 月是 FRED 公布紀錄。
 * 每年 9～10 月公布隔年日程，到期前單元測試會先失敗提醒補上。政府停擺時日期可能延後。
 */
export const RELEASES: Array<{ title: string; keys: string[]; importance: 1 | 2 | 3; days: string[] }> = [
  { title: "美國 CPI 消費者物價", keys: ["cpi", "coreCpi"], importance: 3, days: ["2026-12-10", "2027-01-13", "2027-02-11", "2027-03-10", "2027-04-13", "2027-05-12", "2027-06-10", "2027-07-14", "2027-08-11", "2027-09-14", "2027-10-14", "2027-11-10", "2027-12-10"] },
  { title: "美國就業報告（非農、失業率）", keys: ["payrolls", "unemployment"], importance: 3, days: ["2026-12-04", "2027-01-08", "2027-02-05", "2027-03-05", "2027-04-02", "2027-05-07", "2027-06-04", "2027-07-02", "2027-08-06", "2027-09-03", "2027-10-08", "2027-11-05", "2027-12-03"] },
  { title: "美國 PCE 物價與個人支出", keys: ["pce", "corePce"], importance: 3, days: ["2026-12-23", "2027-01-28", "2027-02-25", "2027-03-31", "2027-04-29", "2027-05-27", "2027-06-25", "2027-07-29", "2027-08-25", "2027-09-30", "2027-10-28", "2027-11-24", "2027-12-22"] },
  { title: "美國 GDP", keys: ["usGdp"], importance: 2, days: ["2026-12-23", "2027-01-28", "2027-02-25", "2027-03-31", "2027-04-29", "2027-05-27", "2027-06-25", "2027-07-29", "2027-08-25", "2027-09-30", "2027-10-28", "2027-11-24", "2027-12-22"] },
  { title: "美國零售銷售", keys: ["retail"], importance: 2, days: ["2026-12-16", "2027-01-15", "2027-02-17", "2027-03-16", "2027-04-16", "2027-05-14", "2027-06-16", "2027-07-16", "2027-08-16", "2027-09-16", "2027-10-15", "2027-11-16", "2027-12-15"] },
];
const US_RELEASE_TIME = "08:30";

/**
 * 央行利率決議公布日（當地日期）。來源：
 * - 聯準會 2026-11-12 公告（https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm）；10/26～27 那次不做利率決議，不列。
 * - 歐洲央行行事曆（https://ecb.europa.eu/press/calendars/mgcgc/html/index.en.html）
 * - 日本央行（https://www.boj.or.jp/en/mopo/mpmsche_minu）
 * - 台灣央行 115.12.17 公告（https://www.cbc.gov.tw/tw/cp-302-197354-6795d-1.html）
 * 每年底各央行公布隔年日程後要補；行事曆超過最後一筆時 單元測試會先失敗提醒。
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
  /** 只在「等待更新」時有：為什麼還沒填、超過 24 小時是否算延遲（delayed） */
  waitNote?: { delayed: boolean; text: string };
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
  v == null ? null : unit === "萬人" ? `${v > 0 ? "" : "-"}${Math.abs(v).toFixed(1)} 萬人` : `${v.toFixed(Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? 2 : 3)}${unit}`;

/** 公布日的資料期間：月資料公布的是上個月以前的數字；用「資料期間第一天到公布日的天數」判斷 FRED 是否已更新成這次的值 */
const MAX_LAG_DAYS = { 每日: 5, 每週: 13, 每月: 62, 每季: 190 } as Record<string, number>;

/** 公布後超過幾小時還沒更新算「延遲」 */
export const CALENDAR_DELAY_HOURS = 24;

/** 「等待更新」的原因：來源抓不到，或來源還是上一期（超過 24 小時標延遲） */
export function calendarWaitNote(items: MacroItem[], releasedAtMs: number, nowMs: number): { delayed: boolean; text: string } {
  const hours = (nowMs - releasedAtMs) / 3_600_000;
  const delayed = hours > CALENDAR_DELAY_HOURS;
  if (items.length === 0) return { delayed, text: "資料來源目前抓不到這一項（總經資料缺項），恢復後會自動填入" };
  const m = items[0];
  const period = m.date.slice(0, 7);
  return delayed
    ? { delayed, text: `公布已超過 ${CALENDAR_DELAY_HOURS} 小時，資料來源（${m.source}）最新仍是 ${period} 的上一期，來源延後更新；更新後會自動填入` }
    : { delayed, text: `剛公布，資料來源（${m.source}）通常幾小時內更新，目前仍是 ${period} 的上一期；更新後會自動填入` };
}

export function buildCalendar(macro: MacroItem[], today: string, nowTaipei = ""): CalendarItem[] {
  const byKey = new Map(macro.map((m) => [m.key, m]));
  const from = shiftDay(today, -CALENDAR_PAST_DAYS);
  const to = shiftDay(today, CALENDAR_FUTURE_DAYS);
  const out: CalendarItem[] = [];
  const passed = (date: string, time: string | null) => date < today || (date === today && !!time && nowTaipei >= time);
  for (const r of RELEASES) {
    const { days } = r;
    const lastPassed = days.map((d) => ({ d, t: toTaipei(d, US_RELEASE_TIME, "America/New_York") })).filter((x) => passed(x.t.date, x.t.time)).map((x) => x.d).sort().at(-1);
    for (const day of days) {
      const t = toTaipei(day, US_RELEASE_TIME, "America/New_York");
      if (t.date < from || t.date > to) continue;
      const done = passed(t.date, t.time);
      const latest = done && day === lastPassed;
      const items = r.keys.map((k) => byKey.get(k)).filter((m): m is MacroItem => !!m);
      // 剛公布時 FRED 可能還沒更新：最新資料期間離公布日太久＝還是上一期
      const fresh = items.length > 0 && items.every((m) => (Date.parse(day) - Date.parse(m.date)) / 86_400_000 <= (MAX_LAG_DAYS[m.frequency] ?? 62));
      const waiting = done && latest && !fresh;
      out.push({
        ...t, title: r.title, kind: "數據公布", importance: r.importance,
        status: !done ? "未公布" : waiting ? "等待更新" : "已公布",
        ...(waiting ? { waitNote: calendarWaitNote(items, Date.parse(`${t.date}T${t.time}:00+08:00`), Date.parse(`${today}T${nowTaipei || "00:00"}:00+08:00`)) } : {}),
        values: items.map((m) =>
          latest && fresh
            ? { name: m.name, actual: formatMacro(m.value, m.unit), prev: formatMacro(m.prev, m.unit), surprise: m.meaning ? `較前期${m.change! > 0 ? "上升" : "下降"}：${m.meaning}` : "跟前期差不多" }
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
