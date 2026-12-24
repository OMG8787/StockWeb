/**
 * 事件與風險的對外入口（唯一來源）：行事曆 API／頁面、個股 API／事件區塊、建議清單與模擬組合的警示標籤都呼叫這裡。
 */
import { normalizeSymbol } from "../symbols";
import { getTwCompanyProfile } from "../twCompanyProfile";
import { getEarnings } from "../companyData";
import { activeDisposals, dayTradeRatioPct } from "./parse";
import { dailyVolumeOf, fetchAttention, fetchDayTrades, fetchDisposalsRaw, fetchExDividends, fetchInvestorConferences, fetchSbl } from "./fetch";
import {
  addDays,
  buildStockWarnings,
  dayTradeLevel,
  DAY_TRADE_LEVEL_LABEL,
  disposalLabel,
  exDividendAmountText,
  financialReportDeadlinesBetween,
  monthlyRevenueDeadlinesBetween,
  nextFinancialReportDeadline,
  nextMonthlyRevenueDeadline,
  sblChange,
  taipeiTodayIso,
} from "./risk";
import type { AttentionStock, DayTradeStat, DisposalStock, EventWarning, ExDividendEvent, FilingDeadline, InvestorConference, SblShortStat, StockRiskFlag, TwBoard } from "./types";

export type * from "./types";
export { disposalLabel, taipeiTodayIso } from "./risk";

/** 目前生效中或即將開始的處置股＋最近一個公布日的注意股（上市＋上櫃）。 */
export async function getRiskLists(): Promise<{ today: string; disposals: DisposalStock[]; attention: AttentionStock[]; partial: boolean }> {
  const today = taipeiTodayIso();
  const [d, a] = await Promise.all([fetchDisposalsRaw(), fetchAttention()]);
  return {
    today,
    disposals: activeDisposals([...(d.twse ?? []), ...(d.tpex ?? [])], today),
    attention: [...(a.twse ?? []), ...(a.tpex ?? [])],
    partial: !d.twse || !d.tpex || !a.twse || !a.tpex,
  };
}

/** 批次查詢清單卡片用的風險旗標（只有處置／注意的才會出現在回傳 Map）。 */
export async function getStockRiskFlags(symbols: string[]): Promise<Map<string, StockRiskFlag>> {
  const wanted = new Set(symbols.map((s) => normalizeSymbol(s)));
  const { today, disposals, attention } = await getRiskLists();
  const out = new Map<string, StockRiskFlag>();
  for (const d of disposals) {
    if (!wanted.has(d.symbol)) continue;
    out.set(d.symbol, { symbol: d.symbol, disposal: { startDate: d.startDate, endDate: d.endDate, measuresText: d.measuresText, round: d.round, upcoming: d.startDate > today } });
  }
  for (const a of attention) {
    if (!wanted.has(a.symbol)) continue;
    const prev = out.get(a.symbol) ?? { symbol: a.symbol };
    out.set(a.symbol, { ...prev, attention: { date: a.date, reason: a.reason } });
  }
  return out;
}

export type CalendarItemType = "exDividend" | "conference" | "monthlyRevenue" | "financialReport" | "disposalStart" | "disposalEnd";

export interface CalendarItem {
  type: CalendarItemType;
  date: string;
  symbol?: string;
  name?: string;
  board?: TwBoard;
  text: string;
}

export interface EventCalendar {
  today: string;
  from: string;
  to: string;
  items: CalendarItem[];
  disposals: DisposalStock[];
  attention: AttentionStock[];
  /** 有任一來源這次沒抓到時為 true（畫面註明「部分資料暫時取不到」）。 */
  partial: boolean;
}

/** 行事曆天數上下限。 */
export const CALENDAR_MAX_DAYS = 31;

function inRange(date: string, from: string, to: string): boolean {
  return date >= from && date <= to;
}

/** 未來 N 天的事件（除權息、法說、財報／月營收期限、處置起訖）＋目前處置股、注意股清單。 */
export async function getEventCalendar(days = 14): Promise<EventCalendar> {
  const span = Math.max(1, Math.min(CALENDAR_MAX_DAYS, Math.floor(days) || 14));
  const today = taipeiTodayIso();
  const to = addDays(today, span - 1);
  const months = new Set([today.slice(0, 7), to.slice(0, 7)]);
  const [risk, exDiv, confLists] = await Promise.all([
    getRiskLists(),
    fetchExDividends(),
    Promise.all([...months].map((ym) => fetchInvestorConferences(Number(ym.slice(0, 4)), Number(ym.slice(5, 7))))),
  ]);
  const items: CalendarItem[] = [];
  for (const e of exDiv) {
    if (!inRange(e.date, today, to)) continue;
    items.push({ type: "exDividend", date: e.date, symbol: e.symbol, name: e.name, board: e.board, text: `${e.kind}${exDividendAmountText(e)}` });
  }
  for (const c of confLists.flat()) {
    if (!inRange(c.date, today, to)) continue;
    items.push({ type: "conference", date: c.date, symbol: c.symbol, name: c.name, board: c.board, text: `法說會${c.time ? ` ${c.time}` : ""}${c.summary ? `：${c.summary}` : ""}` });
  }
  for (const d of monthlyRevenueDeadlinesBetween(today, to)) items.push({ type: "monthlyRevenue", date: d.date, text: `月營收公布期限（${d.period}）` });
  for (const d of financialReportDeadlinesBetween(today, to)) items.push({ type: "financialReport", date: d.date, text: `財報公布期限（一般公司 ${d.period}；金融業期限不同）` });
  for (const d of risk.disposals) {
    if (inRange(d.startDate, today, to) && d.startDate > today) items.push({ type: "disposalStart", date: d.startDate, symbol: d.symbol, name: d.name, board: d.board, text: `開始處置：${d.measuresText}` });
    if (inRange(d.endDate, today, to)) items.push({ type: "disposalEnd", date: d.endDate, symbol: d.symbol, name: d.name, board: d.board, text: "處置最後一天" });
  }
  const typeOrder: Record<CalendarItemType, number> = { disposalStart: 0, disposalEnd: 1, exDividend: 2, conference: 3, financialReport: 4, monthlyRevenue: 5 };
  items.sort((a, b) => a.date.localeCompare(b.date) || typeOrder[a.type] - typeOrder[b.type] || (a.symbol ?? "").localeCompare(b.symbol ?? ""));
  return { today, from: today, to, items, disposals: risk.disposals, attention: risk.attention, partial: risk.partial };
}

export interface StockEvents {
  symbol: string;
  today: string;
  disposal?: DisposalStock & { label: string };
  attention?: AttentionStock;
  exDividend?: ExDividendEvent & { daysUntil: number };
  conference?: InvestorConference;
  monthlyRevenueDeadline: FilingDeadline;
  financialReportDeadline?: FilingDeadline;
  dayTrade?: DayTradeStat & { level?: "hot" | "high" | "normal"; levelLabel?: string };
  sbl?: SblShortStat & { change: number; changePct?: number; surge: boolean };
  warnings: EventWarning[];
}

/** 單檔事件與風險（處置／注意、除權息、法說、財報與月營收期限、當沖比、借券賣出、warnings）。 */
export async function getStockEvents(symbolInput: string): Promise<StockEvents> {
  const symbol = normalizeSymbol(symbolInput);
  const today = taipeiTodayIso();
  const ym = today.slice(0, 7);
  const nextYm = addDays(`${ym}-01`, 32).slice(0, 7);
  const [risk, exDiv, dayTrades, sbls, confA, confB, profile, earnings] = await Promise.all([
    getRiskLists(),
    fetchExDividends(),
    fetchDayTrades(),
    fetchSbl(),
    fetchInvestorConferences(Number(ym.slice(0, 4)), Number(ym.slice(5, 7))),
    fetchInvestorConferences(Number(nextYm.slice(0, 4)), Number(nextYm.slice(5, 7))),
    getTwCompanyProfile(symbol).catch(() => undefined),
    getEarnings(symbol, "TW").catch(() => null),
  ]);

  const disposal = risk.disposals.find((d) => d.symbol === symbol);
  const attention = risk.attention.find((a) => a.symbol === symbol);
  const exDividend = exDiv.filter((e) => e.symbol === symbol && e.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
  const conference = [...confA, ...confB].filter((c) => c.symbol === symbol && c.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];

  let dayTrade: StockEvents["dayTrade"];
  const dt = dayTrades.find((d) => d.symbol === symbol);
  if (dt) {
    const vol = await dailyVolumeOf(symbol, dt.board);
    const ratioPct = vol && vol.date === dt.date ? dayTradeRatioPct(dt.dayTradeShares, vol.volume) : undefined;
    const level = dayTradeLevel(ratioPct);
    dayTrade = { ...dt, ...(ratioPct !== undefined ? { ratioPct } : {}), ...(level ? { level, levelLabel: DAY_TRADE_LEVEL_LABEL[level] } : {}) };
  }
  const sblRow = sbls.find((s) => s.symbol === symbol);
  const sbl = sblRow ? { ...sblRow, ...sblChange(sblRow) } : undefined;

  const warnings = buildStockWarnings({ today, disposal, attention, exDividend, dayTrade, sbl });
  return {
    symbol,
    today,
    ...(disposal ? { disposal: { ...disposal, label: disposalLabel(disposal, today) } } : {}),
    ...(attention ? { attention } : {}),
    ...(exDividend ? { exDividend: { ...exDividend, daysUntil: Math.round((Date.parse(exDividend.date) - Date.parse(today)) / 86_400_000) } } : {}),
    ...(conference ? { conference } : {}),
    monthlyRevenueDeadline: nextMonthlyRevenueDeadline(),
    ...(profile ? { financialReportDeadline: nextFinancialReportDeadline(profile.reportCategory, earnings?.quarterlyEpsPeriod) } : {}),
    ...(dayTrade ? { dayTrade } : {}),
    ...(sbl ? { sbl } : {}),
    warnings,
  };
}
