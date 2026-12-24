import { cached, fetchWithTimeout, mapWithConcurrency, peekCached, writeCached } from "./cache";

/**
 * 期交所盤後統計（2026-12-24 市場儀表板用：散戶指數、主力動向、恐懼指數的 Put/Call 組成）。
 * 全部是期交所官方免費、免金鑰的公開資料（2026-12-24 實測）：
 * - OpenAPI（openapi.taifex.com.tw/v1，JSON）：
 *   - MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate＝三大法人各期貨契約（只有最新一日）
 *   - DailyMarketReportFut＝期貨每日交易行情（只有最新一日，約 800KB；只取需要的契約未平倉量加總）
 *   - PutCallRatio＝臺指選擇權 Put/Call 比（最近約 1 個月）
 * - 官網 www.taifex.com.tw/cht/3/pcRatio（HTML 表格，POST queryStartDate／queryEndDate，一次最多約 1 個月）：
 *   Put/Call 比的過去 12 個月，算 1 年百分位用；已過完的月份不會再變，長效快取。
 * 這些都是盤後（約 15:00～16:00 公布）資料，盤中看到的是前一交易日。
 */

const OPENAPI = "https://openapi.taifex.com.tw/v1";
const PC_RATIO_PAGE = "https://www.taifex.com.tw/cht/3/pcRatio";
const UA = { "User-Agent": "Mozilla/5.0 (compatible; StockWeb/1.0)" };

/** 最新一日的盤後資料：公布後最久 30 分鐘換新。 */
const LATEST_TTL_MS = 30 * 60_000;
/** 已過完的月份長效快取（資料不會再變）。 */
const CLOSED_MONTH_TTL_MS = 40 * 24 * 60 * 60_000;
/** P/C 比要回看幾個月（含本月）。 */
const PC_HISTORY_MONTHS = 13;

function num(raw: string | undefined): number | null {
  if (raw == null) return null;
  const n = Number(String(raw).replace(/[,%\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function isoFromCompact(d: string): string {
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
}

async function getJson<T>(path: string, timeoutMs: number): Promise<T> {
  const res = await fetchWithTimeout(`${OPENAPI}/${path}`, timeoutMs, { headers: UA });
  if (!res.ok) throw new Error(`TAIFEX ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Put/Call 比
// ---------------------------------------------------------------------------

export interface PutCallDay {
  /** YYYY-MM-DD */
  date: string;
  /** 買賣權成交量比率（%）＝賣權成交量 ÷ 買權成交量 × 100 */
  volumeRatio: number;
  /** 買賣權未平倉量比率（%） */
  oiRatio: number;
}

/** pcRatio 頁面 HTML → 每日資料（純函式，有測試）。日期格式 2026/6/30 或 2026/06/30。 */
export function parsePcRatioHtml(html: string): PutCallDay[] {
  const out: PutCallDay[] = [];
  for (const tr of html.split(/<tr[\s>]/i).slice(1)) {
    const cells = Array.from(tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi), (m) => m[1].replace(/<[^>]*>/g, "").replace(/\s+/g, ""));
    const m = cells[0]?.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (!m || cells.length < 7) continue;
    const volumeRatio = num(cells[3]);
    const oiRatio = num(cells[6]);
    if (volumeRatio == null || oiRatio == null) continue;
    out.push({ date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`, volumeRatio, oiRatio });
  }
  return out;
}

async function fetchPcRatioMonth(year: number, month: number): Promise<PutCallDay[]> {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  const body = new URLSearchParams({ queryStartDate: `${year}/${mm}/01`, queryEndDate: `${year}/${mm}/${last}` });
  const res = await fetchWithTimeout(PC_RATIO_PAGE, 10_000, {
    method: "POST",
    headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`TAIFEX pcRatio ${year}-${mm}: HTTP ${res.status}`);
  const days = parsePcRatioHtml(await res.text());
  if (days.length === 0) throw new Error(`TAIFEX pcRatio ${year}-${mm}: no rows`);
  return days;
}

interface RawPutCall {
  Date: string;
  "PutCallVolumeRatio%": string;
  "PutCallOIRatio%": string;
}

async function fetchPcRatioRecent(): Promise<PutCallDay[]> {
  const rows = await getJson<RawPutCall[]>("PutCallRatio", 10_000);
  const out: PutCallDay[] = [];
  for (const r of rows) {
    const volumeRatio = num(r["PutCallVolumeRatio%"]);
    const oiRatio = num(r["PutCallOIRatio%"]);
    if (/^\d{8}$/.test(r.Date) && volumeRatio != null && oiRatio != null) out.push({ date: isoFromCompact(r.Date), volumeRatio, oiRatio });
  }
  if (out.length === 0) throw new Error("TAIFEX PutCallRatio: no rows");
  return out;
}

function taipeiYearMonth(offsetMonths: number): { year: number; month: number } {
  const now = new Date(Date.now() + 8 * 60 * 60_000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offsetMonths, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

/**
 * 近 1 年 Put/Call 比（舊到新，日期不重複）。最近約 1 個月走 OpenAPI（30 分鐘快取），更早的月份逐月查官網
 * （已過完的月份長效快取，冷快取時最多查 12 次、並行 2）。每一段各自 fail open：查不到的月份就少那段，
 * 全部查不到回空陣列。
 */
export async function getPutCallHistory(): Promise<PutCallDay[]> {
  const recent = cached("taifex:pc-ratio:recent:v1", LATEST_TTL_MS, fetchPcRatioRecent).catch(() => [] as PutCallDay[]);
  const months = Array.from({ length: PC_HISTORY_MONTHS - 1 }, (_, i) => taipeiYearMonth(i + 1));
  const older = mapWithConcurrency(months, 2, ({ year, month }) =>
    cached(`taifex:pc-ratio:${year}-${String(month).padStart(2, "0")}:v1`, CLOSED_MONTH_TTL_MS, () => fetchPcRatioMonth(year, month)).catch(
      () => [] as PutCallDay[]
    )
  );
  const [recentDays, olderMonths] = await Promise.all([recent, older]);
  const byDate = new Map<string, PutCallDay>();
  for (const d of olderMonths.flat()) byDate.set(d.date, d);
  for (const d of recentDays) byDate.set(d.date, d);
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ---------------------------------------------------------------------------
// 三大法人期貨部位＋契約總未平倉量
// ---------------------------------------------------------------------------

interface RawInstitutionalFutures {
  Date: string;
  ContractCode: string;
  Item: string;
  "TradingVolume(Net)": string;
  "OpenInterest(Net)": string;
}

interface RawFuturesReport {
  Date: string;
  Contract: string;
  OpenInterest: string;
  TradingSession: string;
}

/** 單一期貨契約的法人部位（口）。淨未平倉的日變化＝當日淨交易口數（買進口數 − 賣出口數），不需要前一日資料。 */
export interface FuturesInstitutionalPosition {
  foreignNetOI: number;
  foreignNetChange: number;
  /** 三大法人（自營商＋投信＋外資）合計 */
  institutionalNetOI: number;
  institutionalNetChange: number;
  /** 契約所有月份（含週契約）一般交易時段未平倉量合計；查不到 null */
  totalOI: number | null;
}

export interface FuturesPositioning {
  /** 資料日期 YYYY-MM-DD */
  date: string;
  /** 臺股期貨（大台） */
  tx: FuturesInstitutionalPosition | null;
  /** 小型臺指期貨 */
  mtx: FuturesInstitutionalPosition | null;
  /** 微型臺指期貨 */
  tmf: FuturesInstitutionalPosition | null;
}

const CONTRACTS = {
  tx: { name: "臺股期貨", code: "TX" },
  mtx: { name: "小型臺指期貨", code: "MTX" },
  tmf: { name: "微型臺指期貨", code: "TMF" },
} as const;

/** OpenAPI 兩份原始資料 → 各契約法人部位（純函式，有測試）。兩份日期不同時未平倉總量不採用（null）。 */
export function buildFuturesPositioning(inst: RawInstitutionalFutures[], report: RawFuturesReport[] | null): FuturesPositioning | null {
  const date = inst[0]?.Date;
  if (!date || !/^\d{8}$/.test(date)) return null;
  const pick = (key: keyof typeof CONTRACTS): FuturesInstitutionalPosition | null => {
    const rows = inst.filter((r) => r.Date === date && r.ContractCode === CONTRACTS[key].name);
    if (rows.length === 0) return null;
    let iOI = 0, iChg = 0, fOI: number | null = null, fChg: number | null = null;
    for (const r of rows) {
      const oi = num(r["OpenInterest(Net)"]);
      const chg = num(r["TradingVolume(Net)"]);
      if (oi == null || chg == null) return null;
      iOI += oi;
      iChg += chg;
      if (r.Item.startsWith("外資")) {
        fOI = oi;
        fChg = chg;
      }
    }
    if (fOI == null || fChg == null) return null;
    let totalOI: number | null = null;
    const sameDay = report?.filter((r) => r.Date === date && r.Contract === CONTRACTS[key].code && r.TradingSession === "一般") ?? [];
    if (sameDay.length > 0) {
      totalOI = sameDay.reduce((s, r) => s + (num(r.OpenInterest) ?? 0), 0);
      if (totalOI <= 0) totalOI = null;
    }
    return { foreignNetOI: fOI, foreignNetChange: fChg, institutionalNetOI: iOI, institutionalNetChange: iChg, totalOI };
  };
  return { date: isoFromCompact(date), tx: pick("tx"), mtx: pick("mtx"), tmf: pick("tmf") };
}

async function loadFuturesPositioning(): Promise<FuturesPositioning | null> {
  const [inst, report] = await Promise.all([
    getJson<RawInstitutionalFutures[]>("MarketDataOfMajorInstitutionalTradersDetailsOfFuturesContractsBytheDate", 15_000),
    // 每日行情約 800KB：只留三個契約的列再交給純函式，失敗時只少「總未平倉量」。
    getJson<RawFuturesReport[]>("DailyMarketReportFut", 25_000)
      .then((rows) => rows.filter((r) => r.Contract === "TX" || r.Contract === "MTX" || r.Contract === "TMF"))
      .catch(() => null),
  ]);
  return buildFuturesPositioning(inst, report);
}

/** 最新一日三大法人期貨部位（30 分鐘快取）；抓不到回 null。 */
export async function getFuturesPositioning(): Promise<FuturesPositioning | null> {
  return cached("taifex:futures-positioning:v1", LATEST_TTL_MS, async () => {
    const v = await loadFuturesPositioning();
    if (!v) throw new Error("TAIFEX futures positioning: no data");
    return v;
  }).catch(() => null);
}

// ---------------------------------------------------------------------------
// 散戶多空比的逐日紀錄（算「較前一日」用）
// ---------------------------------------------------------------------------

export interface RetailRatioDay {
  date: string;
  /** 小台散戶多空比（%） */
  mtx: number | null;
  /** 微台散戶多空比（%） */
  tmf: number | null;
}

const RETAIL_HISTORY_KEY = "taifex:retail-ratio:days:v1";
const RETAIL_HISTORY_DAYS = 30;
const RETAIL_HISTORY_TTL_MS = 120 * 24 * 60 * 60_000;

/**
 * 把今天的散戶多空比記進本站自己留存的逐日紀錄（OpenAPI 只給最新一日），回傳「今天之前最近一筆」。
 * 比照 majorHolders.ts 週快照的作法：零額外上游請求；讀寫 Redis 失敗都 fail open（只是少了「較前一日」）。
 */
export async function recordRetailRatio(today: RetailRatioDay): Promise<RetailRatioDay | undefined> {
  const hist = (await peekCached<RetailRatioDay[]>(RETAIL_HISTORY_KEY).catch(() => undefined)) ?? [];
  const prev = hist.filter((d) => d.date < today.date).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!hist.some((d) => d.date === today.date)) {
    const next = [today, ...hist.filter((d) => d.date !== today.date)]
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, RETAIL_HISTORY_DAYS);
    await writeCached(RETAIL_HISTORY_KEY, next, RETAIL_HISTORY_TTL_MS).catch(() => undefined);
  }
  return prev;
}
