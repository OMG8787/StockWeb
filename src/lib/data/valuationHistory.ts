import { fetchWithTimeout, peekCached } from "./cache";
import { cachedWithDegradedNullTtl } from "./degradedCache";
import { buildRiver, currentPosition, valuationConclusion, type River, type ValuationRow } from "@/lib/valuation/river";
import { getChart } from "./chart";
import { ensureTwUniverseWarm, findInUniverse } from "./universe";
import { normalizeSymbol } from "./symbols";

/**
 * 個股估值歷史（本益比、殖利率）與河流圖。台股限定、ETF 沒有本益比。
 * 主要來源：FinMind TaiwanStockPER（免金鑰，一次回 5 年逐日）；失敗時用證交所 BWIBBU／櫃買 peQryStock
 * 只補最近 FALLBACK_MONTHS 個月（歷史較短，百分位可信度較低，回傳會註明）。
 * 收盤價（未還原）跟本益比同一來源 FinMind TaiwanStockPrice 一次抓 5 年——本益比是用當日未還原收盤價算的，
 * 兩者同一天才能反推 EPS。不用站內 getChart("5y")：上市日K一個月一個請求，每看一檔新股票就要打約 60 次證交所，
 * 會讓整站報價一起被限流。只有 FinMind 收盤價抓不到時，才退回站內日K的較短區間（FALLBACK_CHART_RANGE）。
 */

const FINMIND_URL = "https://api.finmindtrade.com/api/v4/data";
const HISTORY_YEARS = 5;
const HISTORY_TTL_MS = 12 * 3600_000;
const HISTORY_DEGRADED_TTL_MS = 60_000;
const FALLBACK_MONTHS = 6;
const FALLBACK_GAP_MS = 2000;
const FALLBACK_CHART_RANGE = "6m";

export type ValuationSource = "finmind" | "exchange";

export interface ValuationHistoryRows {
  rows: ValuationRow[];
  source: ValuationSource;
  /** 每月最後一個交易日的收盤價（日期 → 價）；FinMind 收盤價抓不到時是空的，由呼叫端改用站內日K */
  closes: Record<string, number>;
}

function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const n = Number(v.replace(/,/g, "").trim());
  return v.trim() && Number.isFinite(n) ? n : null;
}

/** FinMind 的 PER 為 0 代表虧損／無資料，一律轉 null。 */
export function parseFinMindPer(payload: unknown): ValuationRow[] {
  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: ValuationRow[] = [];
  for (const r of data as Record<string, unknown>[]) {
    const date = typeof r?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
    if (!date) continue;
    const per = num(r.PER);
    const y = num(r.dividend_yield);
    out.push({ date, per: per != null && per > 0 ? per : null, yieldPct: y != null && y > 0 ? y : null });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** FinMind TaiwanStockPrice → 每月最後一個「有估值資料」的交易日收盤價（河流圖只取樣月底，不必存整份日K） */
export function parseFinMindMonthlyCloses(payload: unknown, rows: ValuationRow[]): Record<string, number> {
  const data = (payload as { data?: unknown })?.data;
  if (!Array.isArray(data)) return {};
  const valued = new Set(rows.map((r) => r.date));
  const last = new Map<string, { date: string; close: number }>();
  for (const r of data as Record<string, unknown>[]) {
    const date = typeof r?.date === "string" ? r.date : "";
    const close = num(r?.close);
    if (!valued.has(date) || close == null || close <= 0) continue;
    const month = date.slice(0, 7);
    if (date > (last.get(month)?.date ?? "")) last.set(month, { date, close });
  }
  return Object.fromEntries([...last.values()].map((x) => [x.date, x.close]));
}

/** "115年12月01日"／"115/12/01" → "2026-12-01" */
export function rocToIso(s: string): string | null {
  const m = /^(\d{2,3})\D(\d{1,2})\D(\d{1,2})/.exec(s.trim());
  if (!m) return null;
  return `${Number(m[1]) + 1911}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

/** 證交所 BWIBBU 個股月表：fields 日期、殖利率、股利年度、本益比、股價淨值比、財報年/季 */
export function parseTwseBwibbu(payload: unknown): ValuationRow[] {
  const p = payload as { stat?: string; data?: unknown };
  if (p?.stat !== "OK" || !Array.isArray(p.data)) return [];
  const out: ValuationRow[] = [];
  for (const r of p.data as unknown[][]) {
    const date = typeof r?.[0] === "string" ? rocToIso(r[0]) : null;
    if (!date) continue;
    const y = num(r[1]);
    const per = num(r[3]);
    out.push({ date, per: per != null && per > 0 ? per : null, yieldPct: y != null && y > 0 ? y : null });
  }
  return out;
}

/** 櫃買 peQryStock：tables[0].data 日期、本益比、殖利率、股利年度、淨值比、財報季（順序跟證交所不同）。 */
export function parseTpexPe(payload: unknown): ValuationRow[] {
  const data = (payload as { tables?: { data?: unknown }[] })?.tables?.[0]?.data;
  if (!Array.isArray(data)) return [];
  const out: ValuationRow[] = [];
  for (const r of data as unknown[][]) {
    const date = typeof r?.[0] === "string" ? rocToIso(r[0]) : null;
    if (!date) continue;
    const per = num(r[1]);
    const y = num(r[2]);
    out.push({ date, per: per != null && per > 0 ? per : null, yieldPct: y != null && y > 0 ? y : null });
  }
  return out;
}

function taipeiToday(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

async function fetchFinMindDataset(dataset: string, symbol: string): Promise<unknown> {
  const start = `${Number(taipeiToday().slice(0, 4)) - HISTORY_YEARS}-${taipeiToday().slice(5)}`;
  const res = await fetchWithTimeout(`${FINMIND_URL}?dataset=${dataset}&data_id=${encodeURIComponent(symbol)}&start_date=${start}`, 15_000);
  return res.json();
}

async function fetchFinMind(symbol: string): Promise<ValuationHistoryRows> {
  const [per, price] = await Promise.all([
    fetchFinMindDataset("TaiwanStockPER", symbol),
    fetchFinMindDataset("TaiwanStockPrice", symbol).catch(() => null),
  ]);
  const rows = parseFinMindPer(per);
  if (rows.length < 30) throw new Error(`FinMind PER ${symbol}: only ${rows.length} rows`);
  return { rows, source: "finmind", closes: parseFinMindMonthlyCloses(price, rows) };
}

async function fetchExchangeRecent(symbol: string, exchange: "TWSE" | "TPEx"): Promise<ValuationRow[]> {
  const rows: ValuationRow[] = [];
  const now = new Date(Date.now() + 8 * 3600_000);
  for (let i = FALLBACK_MONTHS - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    try {
      if (exchange === "TWSE") {
        const res = await fetchWithTimeout(`https://www.twse.com.tw/rwd/zh/afterTrading/BWIBBU?date=${y}${m}01&stockNo=${symbol}&response=json`, 8000);
        rows.push(...parseTwseBwibbu(await res.json()));
      } else {
        const res = await fetchWithTimeout(`https://www.tpex.org.tw/www/zh-tw/afterTrading/peQryStock?code=${symbol}&date=${y}/${m}/01&response=json`, 8000);
        rows.push(...parseTpexPe(await res.json()));
      }
    } catch {
      /* 缺哪個月就少哪個月 */
    }
    if (i > 0) await new Promise((r) => setTimeout(r, FALLBACK_GAP_MS));
  }
  if (rows.length < 20) throw new Error(`exchange PER ${symbol}: only ${rows.length} rows`);
  return rows;
}

const rowsKey = (symbol: string) => `valuation:rows:${symbol}:v2`;

export function getValuationRows(symbol: string, exchange: "TWSE" | "TPEx"): Promise<ValuationHistoryRows | null> {
  return cachedWithDegradedNullTtl<ValuationHistoryRows>(rowsKey(symbol), HISTORY_TTL_MS, HISTORY_DEGRADED_TTL_MS, async () => {
    try {
      return await fetchFinMind(symbol);
    } catch (err) {
      console.error("[valuation] FinMind failed:", symbol, err instanceof Error ? err.message : err);
    }
    try {
      return { rows: await fetchExchangeRecent(symbol, exchange), source: "exchange", closes: {} };
    } catch (err) {
      console.error("[valuation] exchange fallback failed:", symbol, err instanceof Error ? err.message : err);
      return null;
    }
  });
}

// ---------- 本益比百分位（選股條件用） ----------

export interface PerPercentile {
  /** 最新一筆估值資料日 */
  asOf: string;
  /** 最新一天的本益比；虧損或沒有資料是 null */
  per: number | null;
  /** 看 1～5 年各自的百分位與實際資料起日；有效天數太少是 null */
  byYears: Record<number, { percentile: number; start: string } | null>;
}

/** 純函式：逐日估值 → 1～5 年的本益比百分位（算法＝河流圖的 currentPosition）。 */
export function summarizePerPercentile(rows: ValuationRow[]): PerPercentile | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
  const latest = sorted[sorted.length - 1];
  const byYears: PerPercentile["byYears"] = {};
  for (let years = 1; years <= HISTORY_YEARS; years++) {
    const cutoff = `${Number(latest.date.slice(0, 4)) - years}${latest.date.slice(4)}`;
    const win = sorted.filter((r) => r.date >= cutoff);
    // 最新一天沒有本益比（轉虧損）時不能拿幾個月前的舊值當現在
    const pos = latest.per != null ? currentPosition("per", win) : null;
    byYears[years] = pos ? { percentile: pos.percentile, start: win[0].date } : null;
  }
  return { asOf: latest.date, per: latest.per, byYears };
}

/** FinMind 回限流（402／429）後暫停多久不再打，避免整批掃描一直撞、連河流圖一起被擋 */
const FINMIND_PAUSE_MS = 10 * 60_000;
let finMindPausedUntil = 0;

/**
 * 選股條件用：只抓本益比歷史（一檔一個 FinMind 請求），快取的是算好的百分位（很小）。
 * 不退回證交所／櫃買逐月備援——那只有半年（不足以算百分位），整批掃描還會把證交所打到限流。
 * 抓不到回 null（呼叫端要顯示「資料不足」）。
 */
export function getPerPercentile(symbol: string): Promise<PerPercentile | null> {
  return cachedWithDegradedNullTtl<PerPercentile>(`valuation:per-pct:${symbol}:v1`, HISTORY_TTL_MS, HISTORY_DEGRADED_TTL_MS, async () => {
    // 河流圖剛算過同一檔就直接用，不重抓
    const river = await peekCached<ValuationHistoryRows | null>(rowsKey(symbol)).catch(() => undefined);
    if (river?.source === "finmind") return summarizePerPercentile(river.rows);
    if (Date.now() < finMindPausedUntil) return null;
    try {
      const rows = parseFinMindPer(await fetchFinMindDataset("TaiwanStockPER", symbol));
      return rows.length < 30 ? null : summarizePerPercentile(rows);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/HTTP (402|429)/.test(message)) finMindPausedUntil = Date.now() + FINMIND_PAUSE_MS;
      console.error("[valuation] PER history failed:", symbol, message);
      return null;
    }
  });
}

export interface ValuationResult {
  symbol: string;
  name: string;
  source: ValuationSource;
  /** 最新一筆估值資料日 */
  asOf: string;
  historyDays: number;
  historyStart: string;
  per: River;
  yield: River;
  conclusion: string;
  notes: string[];
}

export type ValuationError = { error: "not-tw" | "etf" | "not-found" | "unavailable"; message: string };

export async function getValuation(symbolInput: string): Promise<ValuationResult | ValuationError> {
  const symbol = normalizeSymbol(symbolInput);
  await ensureTwUniverseWarm();
  const entry = findInUniverse(symbol, "TW");
  if (!entry) return { error: "not-found", message: `找不到台股代碼 ${symbol}` };
  if (entry.kind === "etf") return { error: "etf", message: "ETF 是一籃子股票，沒有單一的本益比與殖利率河流圖；請改看估計淨值折溢價。" };
  if (entry.exchange === "Emerging") return { error: "unavailable", message: "興櫃股票沒有每日本益比資料。" };
  const exchange = entry.exchange === "TPEx" ? "TPEx" : "TWSE";

  const hist = await getValuationRows(symbol, exchange);
  if (!hist || hist.rows.length === 0) return { error: "unavailable", message: "估值歷史資料暫時取不到，請稍後再試。" };
  let closes = new Map<string, number>(Object.entries(hist.closes));
  const shortCloses = closes.size === 0;
  if (shortCloses) closes = new Map((await getChart(symbol, FALLBACK_CHART_RANGE, "TW"))?.candles.map((c) => [c.time, c.close]) ?? []);
  if (closes.size === 0) return { error: "unavailable", message: "日K收盤價暫時取不到，無法推算河流圖，請稍後再試。" };

  const per = buildRiver("per", hist.rows, closes);
  const yld = buildRiver("yield", hist.rows, closes);
  const rows = hist.rows;
  const notes: string[] = [];
  if (hist.source === "exchange") notes.push(`免費歷史來源暫時不可用，改用證交所／櫃買近 ${FALLBACK_MONTHS} 個月資料，百分位的參考性較低。`);
  else if (shortCloses) notes.push("5 年收盤價暫時抓不到，圖只畫最近半年；百分位仍是用近 5 年本益比與殖利率算的。");
  if (per.skippedMonths > 0) notes.push(`有 ${per.skippedMonths} 個月本益比為負（虧損）或沒有資料，本益比河流不畫這些月份。`);
  if (yld.skippedMonths > 0) notes.push(`有 ${yld.skippedMonths} 個月沒有配息資料，殖利率河流不畫這些月份。`);
  if (per.lines.length === 0) notes.push("近年有效的本益比資料太少（可能長期虧損），無法畫本益比河流。");
  return {
    symbol,
    name: entry.name,
    source: hist.source,
    asOf: rows[rows.length - 1].date,
    historyDays: rows.length,
    historyStart: rows[0].date,
    per,
    yield: yld,
    conclusion: valuationConclusion(per.current, yld.current),
    notes,
  };
}
