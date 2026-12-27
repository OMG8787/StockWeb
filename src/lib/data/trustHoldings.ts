import { after } from "next/server";
import { peekCached, writeCached } from "./cache";
import { redis } from "./kv";
import { SITCA_COMPANIES, SITCA_FUND_CLASSES } from "@/lib/market/sitcaCompanies";
import {
  companyHoldings,
  companyName,
  diffCompanyHoldings,
  parseSitcaMonths,
  parseSitcaTop10,
  prevMonth,
  symbolHolders,
  type CompanyHoldingDiff,
  type FundTop,
  type SymbolHolder,
} from "@/lib/market/trustHoldings";

/**
 * 投信基金月前十大持股（SITCA 投信投顧公會「基金投資明細-月前十大」，免費公開、免金鑰）。
 * 抓法（2026-12-27 實測）：GET 查詢頁取 __VIEWSTATE 等隱藏欄位 → 依「類型」POST（國內股票型 AA1、國內股票 ETF AH11、
 * 國內主動式股票 ETF AL11），一次涵蓋所有投信；回應是 HTML 表格（AA1 約 1.3MB、要 10 幾秒）。
 * 公布時間：次月第 10 個營業日左右，查詢頁下拉選單的最新月份就是目前最新資料。
 *
 * 省 Redis：每個「月份×類型」解析後只留台股持股存一個 key（過去月份不會再變，TTL 40 天）；可用月份清單 12 小時。
 * 不進預熱排程，只在有人查時抓。
 * 2026-12-27 修：原本在請求裡同步抓（每類最多等 40 秒），Vercel 上 AA1 抓不完就沒寫快取，之後每個請求都重抓一次
 * → API 超過 60 秒沒回應、白耗 Vercel CPU。改成：請求只讀快取、缺的類型在回應送出後才背景補抓（after()），
 * 跨 instance 用 Redis 鎖只讓一台抓、失敗記 1 小時不重試；手動補抓用 scripts/fill-trust-holdings.ts（mode "now"）。
 */

const PAGE_URL = "https://www.sitca.org.tw/ROC/Industry/IN2629.aspx?pid=IN22601_04";
const UA = "Mozilla/5.0 (compatible; StockRadar/1.0)";
const MONTH_TTL_MS = 40 * 24 * 60 * 60_000;
const MONTHS_TTL_MS = 12 * 60 * 60_000;
/** 背景補抓的單次逾時：route 的 maxDuration 是 120 秒，AA1 本機實測約 16 秒、1.3MB */
const FETCH_TIMEOUT_MS = 90_000;
const CACHE_VERSION = "v2"; // v2：修正非最新月份只抓到兆豐一家（v1 的上月資料錯誤，一併作廢）
/** 抓失敗後多久內不再試（秒） */
const FAIL_TTL_S = 60 * 60;
/** 補抓鎖（秒）：同一時間只讓一台 instance 去抓 */
const LOCK_TTL_S = 150;

const monthsKey = `trust-holdings:months:${CACHE_VERSION}`;
const classKey = (ym: string, cls: string) => `trust-holdings:${ym}:${cls}:${CACHE_VERSION}`;
const failKey = (ym: string, cls: string) => `trust-holdings:fail:${ym}:${cls}:${CACHE_VERSION}`;
const lockKey = (ym: string) => `trust-holdings:lock:${ym}:${CACHE_VERSION}`;
const failMemo = new Map<string, number>();

async function fetchText(init?: RequestInit): Promise<string> {
  const res = await fetch(PAGE_URL, { ...init, headers: { "User-Agent": UA, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new Error(`SITCA HTTP ${res.status}`);
  return res.text();
}

function hidden(html: string, id: string): string {
  return html.match(new RegExp(`id="${id}" value="([^"]*)"`))?.[1] ?? "";
}

let formPage: { html: string; at: number } | null = null;
async function getFormPage(): Promise<string> {
  // 只放實例記憶體（含 40KB 的 __VIEWSTATE，不寫 Redis）
  if (formPage && Date.now() - formPage.at < 10 * 60_000) return formPage.html;
  const html = await fetchText();
  formPage = { html, at: Date.now() };
  return html;
}

/** 可查的月份（新到舊，YYYYMM） */
export async function getTrustHoldingMonths(): Promise<string[]> {
  const hit = await peekCached<string[]>(monthsKey).catch(() => undefined);
  if (hit?.length) return hit;
  const months = parseSitcaMonths(await getFormPage());
  if (months.length) await writeCached(monthsKey, months, MONTHS_TTL_MS).catch(() => undefined);
  return months;
}

const P = "ctl00$ContentPlaceHolder1$";

/** 帶隱藏欄位回送表單（ASP.NET WebForms） */
async function postForm(page: string, fields: Record<string, string>): Promise<string> {
  const body = new URLSearchParams({
    __VIEWSTATE: hidden(page, "__VIEWSTATE"),
    __VIEWSTATEGENERATOR: hidden(page, "__VIEWSTATEGENERATOR"),
    __EVENTVALIDATION: hidden(page, "__EVENTVALIDATION"),
    ...fields,
  });
  return fetchText({ method: "POST", body: body.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
}

/**
 * 2026-12-27 實測：直接拿預設頁的隱藏欄位查「非最新月份」，公會網站只回預設公司（A0001 兆豐）的 30 檔，
 * 上月比較整個錯。要照瀏覽器的順序：先切「依類型」、再切月份（各一次 postback 取得新的 __VIEWSTATE），最後才查詢。
 */
async function fetchClass(ym: string, cls: string): Promise<FundTop[]> {
  const base = { [`${P}ddlQ_YM`]: ym, [`${P}rdo1`]: "rbClass" };
  let page = await getFormPage();
  page = await postForm(page, { __EVENTTARGET: `${P}rdo1`, __EVENTARGUMENT: "", ...base });
  page = await postForm(page, { __EVENTTARGET: `${P}ddlQ_YM`, __EVENTARGUMENT: "", ...base });
  const html = await postForm(page, { ...base, [`${P}ddlQ_Class`]: cls, [`${P}BtnQuery`]: "查詢" });
  const funds = parseSitcaTop10(html, cls);
  if (funds.length === 0) throw new Error(`SITCA ${ym} ${cls} 解析不到任何基金`);
  // 防呆：整份只有一家投信＝表單狀態沒切對（上面那個坑），不寫快取
  if (new Set(funds.map((f) => f.companyId)).size < 3) throw new Error(`SITCA ${ym} ${cls} 只回 ${funds.length} 檔、少於 3 家投信，疑似表單狀態錯誤`);
  return funds;
}

/** 抓一類並寫快取；失敗記 FAIL_TTL_S 內不再試。回傳是否成功。 */
async function fillClass(ym: string, cls: string): Promise<boolean> {
  const memo = `${ym}:${cls}`;
  if ((failMemo.get(memo) ?? 0) > Date.now()) return false;
  if (redis && (await redis.get(failKey(ym, cls)).catch(() => null))) {
    failMemo.set(memo, Date.now() + FAIL_TTL_S * 1000);
    return false;
  }
  try {
    await writeCached(classKey(ym, cls), await fetchClass(ym, cls), MONTH_TTL_MS);
    return true;
  } catch (e) {
    console.warn(`[trustHoldings] ${ym} ${cls} 抓取失敗：${(e as Error).message}`);
    failMemo.set(memo, Date.now() + FAIL_TTL_S * 1000);
    if (redis) await redis.set(failKey(ym, cls), "1", { ex: FAIL_TTL_S }).catch(() => undefined);
    return false;
  }
}

/** 依序補抓缺的類型（同一個月份同時只有一台 instance 在抓）。 */
async function fillMissing(ym: string, classes: string[]): Promise<void> {
  if (redis && (await redis.set(lockKey(ym), "1", { nx: true, ex: LOCK_TTL_S }).catch(() => null)) !== "OK") return;
  for (const cls of classes) await fillClass(ym, cls);
}

/**
 * 某月份全部國內股票型基金的前十大（只留台股）；complete＝三種類型都拿到。
 * mode "background"（預設，API 用）：只讀快取，缺的在回應送出後背景補抓，這次先回現有的；
 * mode "now"（手動腳本用）：缺的當場抓完再回。
 */
export async function getTrustHoldingFunds(ym: string, mode: "background" | "now" = "background"): Promise<{ funds: FundTop[]; complete: boolean; missing: string[] }> {
  const read = async () => {
    const funds: FundTop[] = [];
    const missing: string[] = [];
    for (const { id: cls } of SITCA_FUND_CLASSES) {
      const part = await peekCached<FundTop[]>(classKey(ym, cls)).catch(() => undefined);
      if (part) funds.push(...part);
      else missing.push(cls);
    }
    return { funds, complete: missing.length === 0, missing };
  };
  const first = await read();
  if (first.complete) return first;
  if (mode === "now") {
    for (const cls of first.missing) await fillClass(ym, cls);
    return read();
  }
  const task = fillMissing(ym, first.missing);
  try {
    after(task);
  } catch {
    void task; // 不在 Next 請求範圍內（例如腳本）：當一般背景 promise
  }
  return first;
}

export const TRUST_HOLDINGS_NOTE =
  "資料來源：投信投顧公會「基金投資明細-月前十大」（國內股票型基金、國內股票 ETF、國內主動式股票 ETF），次月第 10 個營業日左右公布。" +
  "只公布每檔基金的前十大，所以這裡是「各投信旗下基金前十大的合計」，不是完整持股；金額為月底市值，增減同時含加減碼與股價漲跌。" +
  "每天是哪一家投信在買賣只有券商分點資料（證交所查詢有驗證碼、不開放自動抓取），本站不提供；每日投信合計買賣超請看「投信動向」。僅供參考，不是買賣建議。";

export interface TrustHoldingsCompanyView {
  month: string;
  prevMonth: string | null;
  company: { id: string; name: string };
  holdings: CompanyHoldingDiff[];
  fundCount: number;
  complete: boolean;
  note: string;
}

export interface TrustHoldingsSummary {
  month: string;
  months: string[];
  companies: Array<{ id: string; name: string; fundCount: number; topHoldings: Array<{ code: string; name: string; amount: number }> }>;
  complete: boolean;
  note: string;
}

export interface TrustHoldingsSymbolView {
  month: string;
  prevMonth: string | null;
  symbol: string;
  holders: SymbolHolder[];
  complete: boolean;
  note: string;
}

async function resolveMonth(month: string | null): Promise<{ ym: string; months: string[] }> {
  const months = await getTrustHoldingMonths();
  if (!months.length) throw new Error("取不到投信投顧公會的可查月份");
  const ym = month && months.includes(month) ? month : months[0];
  return { ym, months };
}

/** 各投信概況（每家前 5 大） */
export async function getTrustHoldingsSummary(month: string | null): Promise<TrustHoldingsSummary> {
  const { ym, months } = await resolveMonth(month);
  const { funds, complete } = await getTrustHoldingFunds(ym);
  const companies = SITCA_COMPANIES.map((c) => ({
    id: c.id,
    name: c.name,
    fundCount: funds.filter((f) => f.companyId === c.id).length,
    topHoldings: companyHoldings(funds, c.id).slice(0, 5).map((h) => ({ code: h.code, name: h.name, amount: h.amount })),
  })).filter((c) => c.fundCount > 0);
  return { month: ym, months, companies, complete, note: TRUST_HOLDINGS_NOTE };
}

/** 單一投信的持股與上月比較 */
export async function getTrustHoldingsByCompany(companyId: string, month: string | null): Promise<TrustHoldingsCompanyView> {
  const { ym, months } = await resolveMonth(month);
  const pm = prevMonth(ym);
  const cur = await getTrustHoldingFunds(ym);
  const prev = months.includes(pm) ? await getTrustHoldingFunds(pm) : null;
  const usePrev = prev?.complete ? companyHoldings(prev.funds, companyId) : null;
  return {
    month: ym,
    prevMonth: prev?.complete ? pm : null,
    company: { id: companyId, name: companyName(companyId) },
    holdings: diffCompanyHoldings(companyHoldings(cur.funds, companyId), usePrev),
    fundCount: cur.funds.filter((f) => f.companyId === companyId).length,
    complete: cur.complete && (prev == null || prev.complete),
    note: TRUST_HOLDINGS_NOTE,
  };
}

/** 反查：某檔股票被哪幾家投信列在基金前十大 */
export async function getTrustHoldersOfSymbol(symbol: string, month: string | null): Promise<TrustHoldingsSymbolView> {
  const { ym, months } = await resolveMonth(month);
  const pm = prevMonth(ym);
  const cur = await getTrustHoldingFunds(ym);
  const prev = months.includes(pm) ? await getTrustHoldingFunds(pm) : null;
  return {
    month: ym,
    prevMonth: prev?.complete ? pm : null,
    symbol,
    holders: symbolHolders(cur.funds, prev?.complete ? prev.funds : null, symbol),
    complete: cur.complete && (prev == null || prev.complete),
    note: TRUST_HOLDINGS_NOTE,
  };
}

export function isKnownTrustCompany(id: string): boolean {
  return SITCA_COMPANIES.some((c) => c.id === id);
}
