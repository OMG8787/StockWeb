import { twQuarterlyEpsPeriodLabel } from "./earningsLabel";
import { chunk, mapWithConcurrency } from "./cache";
import { sanitizeCandles } from "./candleSanity";
import { closedMonthCandles, isClosedYm } from "./closedMonthCache";
import { parseMonthlyRevenueRow, type MonthlyRevenueRow } from "./monthlyRevenue";
import { NO_TRADE_MID_ESTIMATE_NOTE } from "./types";
import type { Candle, ChartRange, Chips, Earnings, Fundamentals, MaterialAnnouncement, Quote, TwDailyBar } from "./types";
import { findInUniverse, type UniverseEntry } from "./universe";
import { fetchTpexJson } from "./tpexHttp";
// HTTPS 傳輸層在 tpexHttp.ts；這裡轉出口，既有 import "./tpex" 不用改
export * from "./tpexHttp";
import { MIS_BATCH_CONCURRENCY, TW_INDUSTRY_NAMES, fetchMisRows, isMisPreOpenTrial, misDateToIso, misPreOpenTrialQuote, misTradeTimeIso } from "./twse";

// TPEx (Taipei Exchange / 證券櫃檯買賣中心) public data endpoints for 上櫃
// (OTC mainboard) stocks. Confirmed live during this module's construction —
// all free, no API key. Deliberately mirrors twse.ts's shape/behaviour
// (never fabricate; return null/undefined/empty when data isn't available)
// but is NOT a straight port: several field names, units, and quirks differ
// from TWSE's equivalents (documented inline below where they do).
//
// Scope boundary: this covers 上櫃 (OTC mainboard) only. 興櫃 (Emerging
// Stock Market) is a separate market with its own different data feed and
// lives in its own sibling module, ./emerging.ts — do not add 興櫃 parsing
// here. What emerging.ts DOES reuse from this file is only the low-level
// transport (TWCA_SSL_SUB_CA_PEM + fetchTpexJson below): both markets are
// published by the same organisation on the same `www.tpex.org.tw` host, so
// they share the exact same TLS-chain and truncated-response problems, and
// duplicating those hard-won workarounds would mean having to fix them twice.
//
// A plain User-Agent header is sent on every request: TPEx has been observed
// to occasionally 302-redirect requests with no UA at all.
function parseTpexNumber(raw: string | undefined): number | undefined {
  if (raw == null) return undefined;
  const n = parseFloat(raw.replace(/,/g, ""));
  return Number.isFinite(n) ? n : undefined;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

/** ROC compact date ("1150910") -> ISO ("2026-09-10"). */
function rocCompactToIso(roc: string): string {
  if (roc.length < 5) return roc;
  const year = parseInt(roc.slice(0, -4), 10) + 1911;
  const month = roc.slice(-4, -2);
  const day = roc.slice(-2);
  return `${year}-${month}-${day}`;
}

/** ROC slash date ("115/09/01", as returned by the per-symbol history
 *  endpoint) -> ISO ("2026-09-01"). Same underlying calendar as TWSE's
 *  STOCK_DAY dates, just re-implemented here to keep this module
 *  self-contained (see us.ts for the same "each exchange owns its own copy
 *  of small date helpers" convention already used in this codebase). */
function rocSlashToIso(roc: string): string {
  const [y, m, d] = roc.split("/").map((n) => parseInt(n, 10));
  return `${y + 1911}-${pad(m)}-${pad(d)}`;
}

// ---------------------------------------------------------------------------
// Quotes
// ---------------------------------------------------------------------------

/**
 * ROOT CAUSE (found live, 2026-09-15, from a user report that a specific
 * OTC stock's price/漲跌幅 "still looked like yesterday's" during today's
 * open): `www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes` (used here
 * previously) is an END-OF-DAY dataset — confirmed by its own `Date` field
 * reading the *previous* trading day well into today's session — not a
 * real-time feed. Every OTC/上櫃 stock (roughly half of the TW universe)
 * was therefore showing yesterday's closing price/change all day, every
 * day, until this endpoint refreshed sometime after today's close — a
 * systemic staleness bug affecting close to a thousand stocks, not a
 * one-off. TWSE-listed stocks never had this problem because twse.ts's
 * quotes already come from `mis.twse.com.tw`'s genuinely real-time MIS
 * endpoint.
 *
 * Fix: that same MIS endpoint also serves OTC quotes — just prefix the
 * `ex_ch` code with `otc_` instead of `tse_` (confirmed live: `y`/`o`/`h`/
 * `l` track the actual current session, and a `trade` sub-object carries a
 * real intraday timestamp). This mirrors twse.ts's fetchTwseQuote /
 * fetchTwseQuotesBatch almost exactly (same host, same row shape, same
 * per-symbol batching via a pipe-separated `ex_ch` list) — deliberately
 * duplicated here rather than imported, per this codebase's existing
 * "each exchange owns its own copy of its small parsing helpers"
 * convention (see the ROC-date helpers above). No TLS workaround is needed
 * for this endpoint (unlike the rest of this file) since it's the same
 * `mis.twse.com.tw` host twse.ts already calls successfully from Vercel.
 */
interface MisRow {
  ts?: string; // 1＝試撮（見 twse.ts isMisPreOpenTrial）
  c: string; // code
  n: string; // name
  z: string; // current price, "-" if no trade yet today
  y: string; // previous close
  o: string; // open
  h: string; // high
  l: string; // low
  v: string; // 累積成交量，單位是「張」，需乘 1000 才是股數（跟 twse.ts 的 MIS 欄位語意一致）
  b?: string; // 揭示買價，最多 5 檔、以 "_" 分隔，第一檔是目前最佳買價
  a?: string; // 揭示賣價，最多 5 檔、以 "_" 分隔，第一檔是目前最佳賣價
  // 最近一筆實際成交（時間+價格），漲跌停鎖住時最可靠的「目前價格」來源——
  // 見下方 rowToOtcQuote 內的說明。
  trade?: { z?: string };
  d?: string; // 交易日 YYYYMMDD（見 twse.ts 的同名欄位）
  t?: string; // 最近成交時間（台北 HH:MM:SS，見 twse.ts）
  tlong?: string; // 最近成交時間 epoch 毫秒
}

function bestDepthPrice(depth: string | undefined): number | undefined {
  if (!depth) return undefined;
  const value = parseFloat(depth.split("_")[0]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function rowToOtcQuote(row: MisRow): Quote | null {
  const prevClose = parseFloat(row.y);
  if (!Number.isFinite(prevClose)) return null; // no real data at all for this code
  if (isMisPreOpenTrial(row)) return misPreOpenTrialQuote(row, prevClose);

  // Same "z is usually '-'; fall back to best bid/ask midpoint" reasoning as
  // twse.ts's rowToQuote — MIS only updates `z` when a trade actually
  // prints, which for most OTC names (thinner volume than TWSE mainboard)
  // means long stretches with a stale/blank `z` even while the book moves.
  //
  // Confirmed live on 驊宏資/6148 while it was limit-up-locked (+10%): top
  // `z` blanked to "-" AND the ask side read "-" (nobody selling at the
  // lock) while the bid side's best entry was itself a "0.0000" sentinel
  // that `bestDepthPrice` correctly rejects — so both `bid`/`ask` came back
  // undefined too, and this fell all the way to `prevClose`, misreporting a
  // stock genuinely locked +10% as flat 0%. `trade.z` (the last actually-
  // executed trade) stays populated through exactly this gap.
  let last = parseFloat(row.z);
  if (!Number.isFinite(last) || row.z === "-" || row.z === "") {
    const tradeLast = row.trade?.z ? parseFloat(row.trade.z) : NaN;
    if (Number.isFinite(tradeLast) && tradeLast > 0) {
      last = tradeLast;
    } else {
      const bid = bestDepthPrice(row.b);
      const ask = bestDepthPrice(row.a);
      last = bid != null && ask != null ? (bid + ask) / 2 : bid ?? ask ?? prevClose;
    }
  }
  const change = last - prevClose;
  const known = findInUniverse(row.c, "TW");
  const volumeShares = (parseInt(row.v, 10) || 0) * 1000;

  return {
    symbol: row.c,
    market: "TW",
    name: row.n || known?.name || row.c,
    price: round2(last),
    change: round2(change),
    changePercent: prevClose ? round2((change / prevClose) * 100) : 0,
    open: round2(parseFloat(row.o) || last),
    high: round2(parseFloat(row.h) || last),
    low: round2(parseFloat(row.l) || last),
    prevClose: round2(prevClose),
    volume: volumeShares,
    currency: "TWD",
    updatedAt: new Date().toISOString(),
    priceNote: volumeShares === 0 ? NO_TRADE_MID_ESTIMATE_NOTE : undefined,
    tradeDate: misDateToIso(row.d),
    tradeTime: misTradeTimeIso(row),
  };
}

// Mirrors twse.ts's QUOTE_BATCH_CHUNK_SIZE exactly, for the same reason
// (keep each request's query string/response to a safe size).
const OTC_QUOTE_BATCH_CHUNK_SIZE = 50;

export async function fetchTpexQuote(stockNo: string): Promise<Quote> {
  // 單檔：開 retryStale（MIS 後端節點新舊不一，見 twse.ts fetchMisRows）。
  const rows = await fetchMisRows<MisRow>(`otc_${stockNo}.tw`, 4000, { retryStale: true });
  const row = rows[0];
  const quote = row && rowToOtcQuote(row);
  if (!quote) throw new Error(`No TPEx quote for ${stockNo}`);
  return quote;
}

export async function fetchTpexQuotesBatch(stockNos: string[]): Promise<Map<string, Quote>> {
  const map = new Map<string, Quote>();
  if (stockNos.length === 0) return map;

  // 併發上限跟 TWSE 那邊共用同一個常數（同一台上游主機，理由見
  // twse.ts 的 MIS_BATCH_CONCURRENCY 說明）。
  const chunks = chunk(stockNos, OTC_QUOTE_BATCH_CHUNK_SIZE);
  const results = await mapWithConcurrency(chunks, MIS_BATCH_CONCURRENCY, async (group) => {
    const chExpr = group.map((s) => `otc_${s}.tw`).join("|");
    try {
      return await fetchMisRows<MisRow>(chExpr, 6000); // 全市場表用：不重打（見 twse.ts fetchMisRows）
    } catch {
      return [];
    }
  });
  for (const row of results.flat()) {
    const quote = rowToOtcQuote(row);
    if (quote) map.set(row.c, quote);
  }
  return map;
}

interface TpexMainboardQuoteRow {
  Date: string; // ROC compact, e.g. "1151002"
  SecuritiesCompanyCode: string;
  Close: string;
  Change: string;
  Open: string;
  High: string;
  Low: string;
  TradingShares: string; // 股
}

/**
 * 上櫃全市場「最近一個交易日」盤後日行情（openapi tpex_mainboard_quotes）。上面
 * ROOT CAUSE 說明過它是盤後資料、盤中會停在前一天——正因如此，它正好是非交易時段
 * 的可靠來源（見 twOffHoursQuote.ts），盤中絕不拿來當即時報價。沒有成交的列
 * （Close 為 "----"）略過。
 */
export async function fetchTpexDailyBarsAll(): Promise<Map<string, TwDailyBar>> {
  const rows = await fetchTpexJson<TpexMainboardQuoteRow[]>("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes");
  const map = new Map<string, TwDailyBar>();
  for (const row of rows) {
    const close = parseTpexNumber(row.Close);
    const open = parseTpexNumber(row.Open);
    const high = parseTpexNumber(row.High);
    const low = parseTpexNumber(row.Low);
    const change = parseTpexNumber(row.Change);
    if (!row.SecuritiesCompanyCode || !row.Date || close == null || close <= 0 || open == null || high == null || low == null || change == null) continue;
    map.set(row.SecuritiesCompanyCode.trim(), {
      date: rocCompactToIso(row.Date),
      open,
      high,
      low,
      close,
      prevClose: round2(close - change),
      volume: parseInt((row.TradingShares ?? "").replace(/,/g, ""), 10) || 0,
    });
  }
  return map;
}

// ---------------------------------------------------------------------------
// Historical daily candles (for charts)
// ---------------------------------------------------------------------------

const RANGE_MONTHS: Partial<Record<ChartRange, number>> = { "1m": 1, "3m": 3, "6m": 6, "1y": 12, "2y": 24, "5y": 60, "10y": 120 };
// 5d/10d are day-COUNT ranges, not month ranges — trimmed by candle count
// after fetching (see fetchTpexCandles below), same convention as twse.ts.
const RANGE_DAYS: Partial<Record<ChartRange, number>> = { "5d": 5, "10d": 10 };
// Same reasoning as twse.ts's MONTH_FETCH_CONCURRENCY: a 10-year chart means
// 120 monthly requests to this legacy per-symbol endpoint for one stock —
// bounded so a long-range chart doesn't fire 120 simultaneous requests.
const MONTH_FETCH_CONCURRENCY = 10;

function taipeiToday(): { year: number; month: number; day: number } {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" })
    .format(new Date())
    .split("-")
    .map((n) => parseInt(n, 10));
  return { year: y, month: m, day: d };
}

function monthsBefore(year: number, month: number, day: number, months: number): string {
  const lastDayOfTarget = new Date(Date.UTC(year, month - months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - months, Math.min(day, lastDayOfTarget)))
    .toISOString()
    .slice(0, 10);
}

interface TpexHistoryResponse {
  tables?: Array<{ data?: string[][] }>;
}

/**
 * Per-symbol historical OHLC — NOT part of openapi/v1 (TPEx doesn't expose
 * per-symbol date-ranged history there); this is TPEx's own website's
 * legacy query endpoint, confirmed live and stable during this build. `date`
 * MUST be Gregorian YYYY/MM/DD (an ROC-formatted date returns
 * `{"stat":"參數輸入錯誤"}`) — the opposite convention from TWSE's
 * STOCK_DAY, which wants an ROC-compact date. Any day-of-month works; the
 * whole calendar month containing it comes back.
 */
async function fetchTpexMonth(stockNo: string, year: number, month: number): Promise<Candle[]> {
  // 已結束的月份走長期快取（記憶體＋Redis，見 closedMonthCache.ts）
  const { year: ty, month: tm } = taipeiToday();
  if (isClosedYm(year, month, { year: ty, month: tm })) {
    return closedMonthCandles(`tpex:${stockNo}:${year}${pad(month)}`, () => fetchTpexMonthRaw(stockNo, year, month));
  }
  return fetchTpexMonthRaw(stockNo, year, month);
}

async function fetchTpexMonthRaw(stockNo: string, year: number, month: number): Promise<Candle[]> {
  const dateParam = `${year}/${pad(month)}/01`;
  const url = `https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock/st43_result.php?l=zh-tw&date=${dateParam}&code=${stockNo}`;
  const data = await fetchTpexJson<TpexHistoryResponse>(url, 6000);
  const rows = data.tables?.[0]?.data;
  if (!Array.isArray(rows)) return [];
  // 原本只檢查 close；open/high/low 若是 "--" 一樣會變 NaN → 圖表 "Value is null"，
  // 統一交給 sanitizeCandles 檢查四個價格（見 candleSanity.ts）。
  return sanitizeCandles(
    rows.map((row): Candle => {
      const [rocDate, lots, , open, high, low, close] = row;
      return {
        time: rocSlashToIso(rocDate),
        open: parseFloat((open ?? "").replace(/,/g, "")),
        high: parseFloat((high ?? "").replace(/,/g, "")),
        low: parseFloat((low ?? "").replace(/,/g, "")),
        close: parseFloat((close ?? "").replace(/,/g, "")),
        // 成交張數 (lots) -> shares, same normalization twse.ts applies to
        // STOCK_DAY's own lot-denominated column, so TW candle volume stays
        // one consistent unit (shares) across both exchanges.
        volume: (parseInt((lots ?? "").replace(/,/g, ""), 10) || 0) * 1000,
      };
    })
  );
}

export async function fetchTpexCandles(stockNo: string, range: ChartRange): Promise<Candle[]> {
  const { year, month, day } = taipeiToday();

  const days = RANGE_DAYS[range];
  if (days != null) {
    const cursor = new Date(Date.UTC(year, month - 1, 1));
    const cursors = Array.from({ length: 2 }, () => {
      const c = { y: cursor.getUTCFullYear(), m: cursor.getUTCMonth() + 1 };
      cursor.setUTCMonth(cursor.getUTCMonth() - 1);
      return c;
    });
    const monthly = await mapWithConcurrency(cursors, MONTH_FETCH_CONCURRENCY, (c) => fetchTpexMonth(stockNo, c.y, c.m));
    const merged = monthly.flat().sort((a, b) => a.time.localeCompare(b.time));
    if (merged.length === 0) throw new Error(`No TPEx candles for ${stockNo}`);
    return merged.slice(-days);
  }

  const months = RANGE_MONTHS[range] ?? 3;
  const cursor = new Date(Date.UTC(year, month - 1, 1));
  const cursors = Array.from({ length: months + 1 }, () => {
    const c = { y: cursor.getUTCFullYear(), m: cursor.getUTCMonth() + 1 };
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
    return c;
  });

  const cutoffIso = monthsBefore(year, month, day, months);
  const monthly = await mapWithConcurrency(cursors, MONTH_FETCH_CONCURRENCY, (c) => fetchTpexMonth(stockNo, c.y, c.m));
  const merged = monthly
    .flat()
    .filter((c) => c.time >= cutoffIso)
    .sort((a, b) => a.time.localeCompare(b.time));
  if (merged.length === 0) throw new Error(`No TPEx candles for ${stockNo}`);
  return merged;
}

// ---------------------------------------------------------------------------
// Fundamentals (P/E, dividend yield, P/B)
// ---------------------------------------------------------------------------

interface TpexPeratioRow {
  SecuritiesCompanyCode: string;
  PriceEarningRatio: string;
  YieldRatio: string;
  PriceBookRatio: string;
}

export async function fetchTpexFundamentalsAll(): Promise<Map<string, Fundamentals>> {
  const rows = await fetchTpexJson<TpexPeratioRow[]>(
    "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis"
  );
  const map = new Map<string, Fundamentals>();
  for (const row of rows) {
    if (!row.SecuritiesCompanyCode) continue;
    const peRatio = parseFloat(row.PriceEarningRatio);
    const dividendYield = parseFloat(row.YieldRatio);
    const pbRatio = parseFloat(row.PriceBookRatio);
    map.set(row.SecuritiesCompanyCode, {
      peRatio: Number.isFinite(peRatio) && peRatio > 0 ? peRatio : undefined,
      dividendYield: Number.isFinite(dividendYield) && dividendYield > 0 ? dividendYield : undefined,
      pbRatio: Number.isFinite(pbRatio) && pbRatio > 0 ? pbRatio : undefined,
    });
  }
  return map;
}

// ---------------------------------------------------------------------------
// Institutional trading (三大法人)
// ---------------------------------------------------------------------------

/**
 * TPEx's field names here are verbose English phrases with genuinely
 * inconsistent whitespace (confirmed live — e.g. a leading space on one
 * "-Total Sell" key, an internal space in "...Include MainlandArea...", and
 * TWO differently-spaced "Dealers ... TotalSell"-looking keys that coexist
 * with different values — this is TPEx's own export quirk, not a fetch bug).
 * Hardcoding exact key strings would be fragile, so keys are normalized
 * (lowercase, whitespace stripped) and matched by stable substring instead.
 * Only the four "-Difference" fields are needed (TPEx already computes
 * buy-minus-sell net for us, unlike TWSE's T86 which this codebase nets
 * itself from two raw components) — verified live that
 * Buy - Sell === Difference for sampled real rows, and that
 * TotalDifference === foreign(incl. mainland, excl. dealer) + foreignDealer
 * + trust + dealer for a sampled row (3293: -962746 + 0 + 35000 + 6571 =
 * -921175 = TotalDifference). Order of the substring checks below matters:
 * "foreigninvestorsincludemainlandareainvestors(foreigndealersexcluded)"
 * itself CONTAINS "foreigndealers" as a substring, so that check must come
 * after the more specific foreign-investors check or it would wrongly steal
 * that row's value.
 *
 * Units: confirmed 股 (shares), same as TWSE's T86 — sanity-checked against
 * 3293's actual TradingShares for the same day (foreign sell of 1,289,306
 * shares against a ~1.9M-share trading day is plausible; it would be an
 * absurd 1000x too large if this were actually 張).
 */
function extractTpexInstiNet(row: Record<string, string | undefined>): {
  foreignNet?: number;
  trustNet?: number;
  dealerNet?: number;
  totalNet?: number;
} {
  let foreignExclDealer: number | undefined;
  let foreignDealer: number | undefined;
  let trust: number | undefined;
  let dealer: number | undefined;
  let total: number | undefined;

  for (const [key, raw] of Object.entries(row)) {
    if (typeof raw !== "string") continue;
    const norm = key.toLowerCase().replace(/\s+/g, "");
    if (norm === "totaldifference") {
      total = parseTpexNumber(raw);
      continue;
    }
    if (!norm.endsWith("-difference")) continue;
    const prefix = norm.slice(0, -"-difference".length);
    if (prefix.includes("foreigninvestorsincludemainlandareainvestors")) {
      foreignExclDealer = parseTpexNumber(raw);
    } else if (prefix.includes("foreigndealers")) {
      foreignDealer = parseTpexNumber(raw);
    } else if (prefix.includes("securitiesinvestmenttrustcompanies")) {
      trust = parseTpexNumber(raw);
    } else if (prefix === "dealers") {
      dealer = parseTpexNumber(raw);
    }
  }

  const foreignNet =
    foreignExclDealer != null || foreignDealer != null ? (foreignExclDealer ?? 0) + (foreignDealer ?? 0) : undefined;
  return { foreignNet, trustNet: trust, dealerNet: dealer, totalNet: total };
}

export async function fetchTpexInstitutionalTradingAll(): Promise<Map<string, Chips>> {
  const rows = await fetchTpexJson<Array<Record<string, string | undefined>>>(
    "https://www.tpex.org.tw/openapi/v1/tpex_3insti_daily_trading"
  );
  const map = new Map<string, Chips>();
  for (const row of rows) {
    const code = row.SecuritiesCompanyCode?.trim();
    if (!code) continue;
    const { foreignNet, trustNet, dealerNet, totalNet } = extractTpexInstiNet(row);
    const date = row.Date && row.Date.length === 7 ? rocCompactToIso(row.Date) : undefined;
    map.set(code, {
      date,
      foreignNetShares: foreignNet,
      trustNetShares: trustNet,
      dealerNetShares: dealerNet,
      institutionalNetShares: totalNet,
    });
  }
  return map;
}

// ---------------------------------------------------------------------------
// Margin trading (融資融券)
// ---------------------------------------------------------------------------

interface TpexMarginRow {
  Date?: string;
  SecuritiesCompanyCode: string;
  MarginPurchaseBalance: string;
  MarginPurchaseBalancePreviousDay: string;
  /** 融資限額（張）——算融資使用率用。同一列的 MarginPurchaseUtilizationRate 是
   *  櫃買中心「無條件捨去」到小數兩位的值，本站統一自己用 餘額÷限額 四捨五入算
   *  （跟市面看盤軟體一致，見 chipsRatios.ts），所以不直接用那個欄位。 */
  MarginPurchaseQuota?: string;
  ShortSaleBalance: string;
  ShortSaleBalancePreviousDay: string;
  /** 融券限額（張）——算融券使用率用；同列的 ShortSaleUtilizationRate 理由同上不直接用。 */
  ShortSaleQuota?: string;
}

/** Confirmed 張 (lots), same unit as TWSE's MI_MARGN — magnitudes for 3293
 *  (MarginPurchaseBalance 2922) are consistent with lots, not shares. */
export async function fetchTpexMarginTradingAll(): Promise<Map<string, Chips>> {
  const rows = await fetchTpexJson<TpexMarginRow[]>(
    "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_margin_balance"
  );
  const map = new Map<string, Chips>();
  for (const row of rows) {
    const code = row.SecuritiesCompanyCode?.trim();
    if (!code) continue;
    const marginBalance = parseTpexNumber(row.MarginPurchaseBalance);
    const marginPrev = parseTpexNumber(row.MarginPurchaseBalancePreviousDay);
    const shortBalance = parseTpexNumber(row.ShortSaleBalance);
    const shortPrev = parseTpexNumber(row.ShortSaleBalancePreviousDay);
    map.set(code, {
      marginBalance,
      marginBalanceChange: marginBalance != null && marginPrev != null ? marginBalance - marginPrev : undefined,
      shortBalance,
      shortBalanceChange: shortBalance != null && shortPrev != null ? shortBalance - shortPrev : undefined,
      marginQuota: parseTpexNumber(row.MarginPurchaseQuota),
      shortQuota: parseTpexNumber(row.ShortSaleQuota),
      marginDate: row.Date && row.Date.length === 7 ? rocCompactToIso(row.Date) : undefined,
    });
  }
  return map;
}

// ---------------------------------------------------------------------------
// Material announcements (重大訊息公告)
// ---------------------------------------------------------------------------

interface TpexAnnouncementRow {
  公司代號?: string;
  SecuritiesCompanyCode?: string;
  發言日期: string;
  // Unlike TWSE's t187ap04_L (whose "主旨" key has a confirmed trailing
  // space — see twse.ts), TPEx's mopsfin_t187ap04_O key here has NO trailing
  // space, confirmed live. Copying TWSE's "主旨 " literally here would
  // silently match nothing.
  主旨: string;
}

export async function fetchTpexMaterialAnnouncementsAll(): Promise<Map<string, MaterialAnnouncement[]>> {
  const rows = await fetchTpexJson<TpexAnnouncementRow[]>(
    "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap04_O"
  );
  const map = new Map<string, MaterialAnnouncement[]>();
  for (const row of rows) {
    const code = (row.SecuritiesCompanyCode ?? row.公司代號)?.trim();
    if (!code || !row.發言日期) continue;
    const subject = row.主旨?.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim();
    if (!subject) continue;
    const list = map.get(code) ?? [];
    list.push({ date: rocCompactToIso(row.發言日期), subject });
    map.set(code, list);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Monthly revenue
// ---------------------------------------------------------------------------

/** Confirmed live: TPEx's field names here are identical to TWSE's
 *  (including the exact "營業收入-去年同月增減(%)" key) — no divergence to
 *  work around, unlike several of the other endpoints. */
export async function fetchTpexMonthlyRevenueAll(): Promise<Map<string, Earnings>> {
  const rows = await fetchTpexJson<MonthlyRevenueRow[]>("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O");
  const map = new Map<string, Earnings>();
  for (const row of rows) {
    const parsed = parseMonthlyRevenueRow(row);
    if (parsed && row.公司代號) map.set(row.公司代號, parsed);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Quarterly EPS
// ---------------------------------------------------------------------------

interface TpexQuarterlyRow {
  Year: string;
  Season: string;
  SecuritiesCompanyCode: string;
  [key: string]: string;
}

/**
 * Unlike TWSE's quarterly endpoint (whose top-level identity fields —
 * 公司代號/年度/季別 — are Chinese), TPEx's mopsfin_t187ap06_O_ci mixes
 * English identity fields (Year/Season/SecuritiesCompanyCode) with Chinese
 * financial-statement line items, confirmed live. The EPS field name itself
 * DOES match TWSE's exactly ("基本每股盈餘（元）"), but it's located
 * dynamically here (searching for a key containing "每股盈餘") rather than
 * hardcoded, since nothing else about this endpoint's shape can be assumed
 * to match TWSE's — if TPEx ever renames it, this degrades to "no EPS
 * entry" rather than silently reading undefined forever.
 */
export async function fetchTpexQuarterlyEpsAll(): Promise<Map<string, Earnings>> {
  const rows = await fetchTpexJson<TpexQuarterlyRow[]>("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_ci");
  const map = new Map<string, Earnings>();
  if (rows.length === 0) return map;
  const epsKey = Object.keys(rows[0]).find((k) => k.includes("每股盈餘"));
  if (!epsKey) return map;
  for (const row of rows) {
    const eps = parseFloat(row[epsKey]);
    if (!row.SecuritiesCompanyCode || !Number.isFinite(eps)) continue;
    map.set(row.SecuritiesCompanyCode, {
      quarterlyEps: round2(eps),
      quarterlyEpsPeriod: twQuarterlyEpsPeriodLabel(row.Year, row.Season),
    });
  }
  return map;
}

// ---------------------------------------------------------------------------
// Company listing / universe
// ---------------------------------------------------------------------------

interface TpexCompanyRow {
  SecuritiesCompanyCode: string;
  CompanyAbbreviation: string;
  SecuritiesIndustryCode: string;
  "Paidin.Capital.NTDollars": string;
}

/**
 * TPEx's official OTC-mainboard company listing, mirrors TWSE's
 * fetchTwseListedCompanies. Confirmed live that SecuritiesIndustryCode uses
 * the SAME two-digit classification table as TWSE's 產業別 (Taiwan's
 * official industry categories are shared across both exchanges per the
 * 上市上櫃公司產業類別劃分及調整要點) — cross-checked 3293 鈊象="32"->文化創意業
 * (also independently confirmed by the monthly-revenue endpoint's own
 * 產業別 text field for the same company), 6274 台燿="28"->電子零組件業,
 * 6488 環球晶="24"->半導體業, all matching real-world expectations.
 *
 * Results are sorted by paid-in capital (Paidin.Capital.NTDollars, a real
 * reported field — not a fabricated ranking) descending, largest first.
 * This isn't just cosmetic: universe.ts's capUniverse() takes the first N
 * TPEx entries when the combined TW universe exceeds its cap, and TPEx's
 * codes are NOT ordered large-cap-first the way TWSE's seed seniority
 * roughly is (e.g. 6274/6488 sort well into the back half by code number) —
 * without this ordering, a naive code-order cap would exclude exactly the
 * well-known OTC names (鈊象/台燿/環球晶/世界先進/信驊 etc.) users actually
 * look for. Verified live: this ordering puts 環球晶(6488) at rank 18,
 * 台燿(6274) at rank 38, 鈊象(3293) at rank 40 out of 891 — comfortably
 * inside any reasonable cap.
 */
/**
 * 上櫃 ETF 清單（例：00679B 元大美債20年）：mopsfin_t187ap03_O 只有上櫃公司，ETF 從 tpex_mainboard_quotes（上櫃全部證券最近一日行情）取代號符合 ETF 格式的列。
 */
export async function fetchTpexEtfList(): Promise<UniverseEntry[]> {
  const rows = await fetchTpexJson<Array<{ SecuritiesCompanyCode?: string; CompanyName?: string }>>("https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes");
  return rows
    .filter((r) => r.SecuritiesCompanyCode && r.CompanyName && /^00\d{2,4}[A-Z]?$/.test(r.SecuritiesCompanyCode.trim()))
    .map((r) => ({
      symbol: r.SecuritiesCompanyCode!.trim(),
      market: "TW" as const,
      name: r.CompanyName!.trim(),
      sector: "ETF",
      currency: "TWD",
      exchange: "TPEx" as const,
      kind: "etf" as const,
    }));
}

export async function fetchTpexListedCompanies(): Promise<UniverseEntry[]> {
  const rows = await fetchTpexJson<TpexCompanyRow[]>("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O");
  return rows
    .filter((r) => r.SecuritiesCompanyCode && r.CompanyAbbreviation)
    .sort(
      (a, b) =>
        (parseFloat(b["Paidin.Capital.NTDollars"]) || 0) - (parseFloat(a["Paidin.Capital.NTDollars"]) || 0)
    )
    .map((r) => ({
      symbol: r.SecuritiesCompanyCode.trim(),
      market: "TW" as const,
      name: r.CompanyAbbreviation.trim(),
      sector: TW_INDUSTRY_NAMES[r.SecuritiesIndustryCode?.trim() ?? ""] ?? "未分類",
      currency: "TWD",
      exchange: "TPEx" as const,
    }));
}
