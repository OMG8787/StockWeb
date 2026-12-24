import { cached, fetchWithTimeout } from "./cache";
import { LIVE_CACHE_TTL_MS, isTwQuoteWindow } from "@/lib/pollingSchedule";

/**
 * ETF 即時估計淨值與折溢價（證交所 mis all_etf.txt，一次回上市＋上櫃全部 ETF，免金鑰）。
 * 欄位：a 代號、b 名稱、e 成交價、f 估計淨值、g 折溢價%、i 日期 YYYYMMDD、j 時間 HH:MM:SS；
 * 數字有時是字串有時是數字，空字串／"-"／0 代表沒有值。
 * 海外成分 ETF（例如 00771 美國特別股）的估計淨值受時差影響可能延遲，畫面要註明。
 */

/** 溢價警示門檻（%）：成交價比估計淨值貴達此值就紅色警示。全站只用這一個。 */
export const ETF_PREMIUM_WARN_PCT = 2;
/** 折價提示門檻（%）：成交價比估計淨值便宜達此值就提示（對買方是好事，但可能反映流動性或淨值延遲）。 */
export const ETF_DISCOUNT_NOTE_PCT = -2;

export const ETF_PREMIUM_NOTE = "估計淨值由投信即時估算；海外成分 ETF（美股、債券、期貨型）因時差與海外報價延遲，估計淨值可能落後，折溢價僅供參考。";

export type EtfPremiumLevel = "premium" | "discount" | "normal";

export function classifyEtfPremium(premiumPct: number | null | undefined): EtfPremiumLevel {
  if (premiumPct == null || !Number.isFinite(premiumPct)) return "normal";
  if (premiumPct >= ETF_PREMIUM_WARN_PCT) return "premium";
  if (premiumPct <= ETF_DISCOUNT_NOTE_PCT) return "discount";
  return "normal";
}

/** 溢價／折價的使用者說明句（單一來源；normal 回 null）。 */
export function etfPremiumMessage(premiumPct: number | null | undefined): string | null {
  const level = classifyEtfPremium(premiumPct);
  if (level === "premium") {
    return `成交價比估計淨值貴 ${(premiumPct as number).toFixed(2)}%，溢價可能回落，買進前留意`;
  }
  if (level === "discount") {
    return `成交價比估計淨值便宜 ${Math.abs(premiumPct as number).toFixed(2)}%（折價），可能是淨值延遲或流動性較差，下單前確認`;
  }
  return null;
}

export interface EtfPremium {
  symbol: string;
  name: string;
  price: number;
  nav: number;
  /** 折溢價%（正＝溢價）。 */
  premiumPct: number;
  /** 資料時間（台北時間）"YYYY-MM-DD HH:MM:SS"；盤前或休市可能是前一個交易日。 */
  asOf: string;
}

function toNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/,/g, "").trim();
  if (!s || s === "-" || s === "--") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function fmtAsOf(date: unknown, time: unknown): string | null {
  if (typeof date !== "string" || !/^\d{8}$/.test(date)) return null;
  const t = typeof time === "string" && /^\d{2}:\d{2}:\d{2}$/.test(time) ? time : "00:00:00";
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)} ${t}`;
}

/** 解析 all_etf.txt 全文；成交價或估計淨值缺漏／為 0 的跳過（算不出折溢價）。 */
export function parseAllEtf(payload: unknown): EtfPremium[] {
  const out: EtfPremium[] = [];
  const groups = (payload as { a1?: unknown })?.a1;
  if (!Array.isArray(groups)) return out;
  for (const g of groups) {
    const arr = (g as { msgArray?: unknown })?.msgArray;
    if (!Array.isArray(arr)) continue;
    for (const r of arr) {
      if (!r || typeof r !== "object") continue;
      const row = r as Record<string, unknown>;
      const symbol = typeof row.a === "string" ? row.a.trim() : "";
      const price = toNum(row.e);
      const nav = toNum(row.f);
      const asOf = fmtAsOf(row.i, row.j);
      if (!symbol || price == null || nav == null || price <= 0 || nav <= 0 || !asOf) continue;
      // 官方折溢價 g 以「成交價/估計淨值」算到小數 2 位；缺值時自己算。
      const premiumPct = toNum(row.g) ?? Math.round(((price - nav) / nav) * 10000) / 100;
      out.push({ symbol, name: typeof row.b === "string" ? row.b.trim() : symbol, price, nav, premiumPct, asOf });
    }
  }
  return out;
}

const URL_ALL_ETF = "https://mis.twse.com.tw/stock/data/all_etf.txt";
/** 非盤中：資料不再變動，快取久一點，但不超過 10 分鐘以免開盤後還拿到舊表。 */
const OFF_HOURS_TTL_MS = 10 * 60_000;
const FAIL_BACKOFF_MS = 20_000;
let lastFailAt = 0;

export async function getEtfPremiumMap(): Promise<EtfPremium[]> {
  if (Date.now() - lastFailAt < FAIL_BACKOFF_MS) return [];
  const ttl = isTwQuoteWindow() ? LIVE_CACHE_TTL_MS : OFF_HOURS_TTL_MS;
  try {
    // 失敗（throw）不會被 cached 寫入，不會長快取空表。
    return await cached<EtfPremium[]>("etf-premium:all:v1", ttl, async () => {
      const res = await fetchWithTimeout(URL_ALL_ETF, 8000);
      const rows = parseAllEtf(await res.json());
      if (rows.length < 50) throw new Error(`all_etf: only ${rows.length} rows`);
      return rows;
    });
  } catch {
    lastFailAt = Date.now();
    return [];
  }
}

export async function getEtfPremium(symbol: string): Promise<EtfPremium | null> {
  const key = symbol.trim().toUpperCase();
  const all = await getEtfPremiumMap();
  return all.find((r) => r.symbol.toUpperCase() === key) ?? null;
}
