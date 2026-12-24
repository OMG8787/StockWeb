/**
 * 事件與風險的規則、門檻與文字（純邏輯；個股 API、行事曆、清單警示標籤共用這一份）。
 */
import { formatTwReportDeadline, nextTwReportDeadline, rollWeekendToMonday, type TwReportCategory } from "../twReportDeadline";
import type { AttentionStock, DayTradeStat, DisposalStock, EventWarning, ExDividendEvent, FilingDeadline, SblShortStat } from "./types";

/**
 * 當沖比「過熱」門檻＝60%：證交所／櫃買「公布注意交易資訊」第十三款以「最近六個營業日當沖比超過 60%
 * 且前一營業日當沖比超過 60%」列注意股（證交所作業要點第四條異常標準之詳細數據第 14 條，
 * https://twse-regulation.twse.com.tw/TW/law/DOC01.aspx?FLCODE=FL007226&FLNO=14 ，2026-12-24 查證）。
 * 這裡只看單日，所以叫「接近注意標準」而不是「已達注意標準」。
 */
export const DAY_TRADE_HOT_PCT = 60;
/** 「偏高」門檻：整體市場當沖比約 28%（證交所 TWTB4U 115/12/23 統計 28.28%），40% 以上已明顯高於大盤。 */
export const DAY_TRADE_HIGH_PCT = 40;
/** 借券賣出餘額單日增幅達 10% 且增加 ≥ 200 張才算「明顯增加」（避免小基數的雜訊）。 */
export const SBL_SURGE_PCT = 10;
export const SBL_SURGE_MIN_SHARES = 200_000;
/** 幾天內的除權息要提醒。 */
export const EX_DIVIDEND_SOON_DAYS = 7;
/** 月營收公布期限：每月 10 日以前公布上月營收（證券交易法第 36 條第 1 項第 3 款，https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=G0400001&flno=36 ）。 */
export const MONTHLY_REVENUE_DEADLINE_DAY = 10;

export type DayTradeLevel = "hot" | "high" | "normal";

export function dayTradeLevel(ratioPct: number | undefined): DayTradeLevel | undefined {
  if (ratioPct === undefined) return undefined;
  if (ratioPct >= DAY_TRADE_HOT_PCT) return "hot";
  if (ratioPct >= DAY_TRADE_HIGH_PCT) return "high";
  return "normal";
}

export const DAY_TRADE_LEVEL_LABEL: Record<DayTradeLevel, string> = { hot: "過熱", high: "偏高", normal: "一般" };

export interface SblChange {
  change: number;
  changePct?: number;
  surge: boolean;
}

export function sblChange(s: Pick<SblShortStat, "prevBalance" | "balance">): SblChange {
  const change = s.balance - s.prevBalance;
  const changePct = s.prevBalance > 0 ? Math.round((change / s.prevBalance) * 1000) / 10 : undefined;
  const surge = change >= SBL_SURGE_MIN_SHARES && (changePct === undefined || changePct >= SBL_SURGE_PCT);
  return { change, ...(changePct !== undefined ? { changePct } : {}), surge };
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function taipeiParts(now: Date): { y: number; m: number; d: number; iso: string } {
  const t = new Date(now.getTime() + 8 * 60 * 60_000);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth() + 1;
  const d = t.getUTCDate();
  return { y, m, d, iso: `${y}-${pad(m)}-${pad(d)}` };
}

/** 台北今天 YYYY-MM-DD。 */
export function taipeiTodayIso(now: Date = new Date()): string {
  return taipeiParts(now).iso;
}

/** 兩個 YYYY-MM-DD 相差幾天（b − a）。 */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** 加 n 天。 */
export function addDays(iso: string, n: number): string {
  const t = new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 某年某月的月營收期限（每月 10 日，遇週末順延到週一；國定假日不推算，同 twReportDeadline.ts）。 */
function monthlyRevenueDeadlineOf(y: number, m: number): FilingDeadline {
  const r = rollWeekendToMonday(y, m, MONTHLY_REVENUE_DEADLINE_DAY);
  const date = `${r.y}-${pad(r.m)}-${pad(r.d)}`;
  const prevM = m === 1 ? 12 : m - 1;
  const prevY = m === 1 ? y - 1 : y;
  const period = `${prevY - 1911}年${prevM}月營收`;
  return { kind: "monthlyRevenue", date, period, label: `依法最晚 ${date.replaceAll("-", "/")} 前公布（${period}）` };
}

/** 下一個月營收公布期限（今天以後最近的一個，含今天）。 */
export function nextMonthlyRevenueDeadline(now: Date = new Date()): FilingDeadline {
  const t = taipeiParts(now);
  const thisMonth = monthlyRevenueDeadlineOf(t.y, t.m);
  if (thisMonth.date >= t.iso) return thisMonth;
  return t.m === 12 ? monthlyRevenueDeadlineOf(t.y + 1, 1) : monthlyRevenueDeadlineOf(t.y, t.m + 1);
}

/** 期間 [from, to] 內的月營收期限（行事曆用）。 */
export function monthlyRevenueDeadlinesBetween(from: string, to: string): FilingDeadline[] {
  const out: FilingDeadline[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (let i = 0; i < 3; i++) {
    const d = monthlyRevenueDeadlineOf(y, m);
    if (d.date >= from && d.date <= to) out.push(d);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** 下一份財報期限（沿用 twReportDeadline.ts 的唯一來源規則）。 */
export function nextFinancialReportDeadline(category: TwReportCategory, latestEpsPeriodLabel: string | undefined, now: Date = new Date()): FilingDeadline {
  const d = nextTwReportDeadline(category, latestEpsPeriodLabel, now);
  return { kind: "financialReport", date: d.date, period: d.period, label: formatTwReportDeadline(d) };
}

/** 期間 [from, to] 內一般公司的財報期限（行事曆用；金融業期限不同，個股頁另依公司類別計算）。 */
export function financialReportDeadlinesBetween(from: string, to: string): FilingDeadline[] {
  const out: FilingDeadline[] = [];
  let cursor = from;
  for (let i = 0; i < 4; i++) {
    const d = nextFinancialReportDeadline("general", undefined, new Date(`${cursor}T00:00:00+08:00`));
    if (d.date > to) break;
    if (!out.some((x) => x.date === d.date)) out.push(d);
    cursor = addDays(d.date, 1);
  }
  return out;
}

function fmtDate(iso: string): string {
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

function lots(shares: number): string {
  return `${Math.round(shares / 1000).toLocaleString("zh-TW")} 張`;
}

/** 處置標籤文字（清單卡片、個股頁共用）。 */
export function disposalLabel(d: Pick<DisposalStock, "startDate" | "endDate" | "round">, today: string): string {
  const round = d.round ? `第${d.round}次` : "";
  const prefix = d.startDate > today ? `即將${round}處置` : `${round}處置中`;
  return `${prefix} ${fmtDate(d.startDate)}～${fmtDate(d.endDate)}`;
}

export interface StockEventInputs {
  today: string;
  disposal?: DisposalStock;
  attention?: AttentionStock;
  exDividend?: ExDividendEvent;
  dayTrade?: DayTradeStat;
  sbl?: SblShortStat;
}

/** 整理好的 warnings 陣列（嚴重度高的在前）。 */
export function buildStockWarnings(i: StockEventInputs): EventWarning[] {
  const out: EventWarning[] = [];
  if (i.disposal) {
    const upcoming = i.disposal.startDate > i.today;
    out.push({
      level: "danger",
      code: upcoming ? "disposalUpcoming" : "disposal",
      text: `${disposalLabel(i.disposal, i.today)}：${i.disposal.measuresText}。處置期間成交受限、價格容易失真，買賣前先確認能否成交。`,
    });
  }
  if (i.attention) {
    out.push({ level: "warn", code: "attention", text: `${fmtDate(i.attention.date)} 列注意股：${i.attention.reason}` });
  }
  const level = dayTradeLevel(i.dayTrade?.ratioPct);
  if (i.dayTrade && (level === "hot" || level === "high")) {
    out.push({
      level: level === "hot" ? "danger" : "warn",
      code: level === "hot" ? "dayTradeHot" : "dayTradeHigh",
      text: `${fmtDate(i.dayTrade.date)} 當沖比 ${i.dayTrade.ratioPct}%（${DAY_TRADE_LEVEL_LABEL[level]}${level === "hot" ? "，接近交易所注意標準 60%" : ""}），短線籌碼不穩。`,
    });
  }
  if (i.sbl) {
    const c = sblChange(i.sbl);
    if (c.surge) {
      out.push({
        level: "warn",
        code: "sblSurge",
        text: `${fmtDate(i.sbl.date)} 借券賣出餘額增加 ${lots(c.change)}${c.changePct !== undefined ? `（+${c.changePct}%）` : ""}，法人放空部位明顯增加。`,
      });
    }
  }
  if (i.exDividend) {
    const days = daysBetween(i.today, i.exDividend.date);
    if (days >= 0 && days <= EX_DIVIDEND_SOON_DAYS) {
      out.push({ level: "info", code: "exDividendSoon", text: `${days === 0 ? "今天" : `${days} 天後（${fmtDate(i.exDividend.date)}）`}${i.exDividend.kind}${exDividendAmountText(i.exDividend)}` });
    }
  }
  const order = { danger: 0, warn: 1, info: 2 } as const;
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

/** 「，現金 2.8 元、配股 0.1 股」；沒有金額就空字串。 */
export function exDividendAmountText(e: Pick<ExDividendEvent, "cashDividend" | "stockDividendRatio">): string {
  const parts: string[] = [];
  if (e.cashDividend) parts.push(`現金 ${e.cashDividend} 元`);
  if (e.stockDividendRatio) parts.push(`每股配 ${e.stockDividendRatio} 股`);
  return parts.length ? `，${parts.join("、")}` : "";
}
