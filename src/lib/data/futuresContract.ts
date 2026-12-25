import { cached } from "./cache";
import { fetchYahooQuoteRows } from "./us";

/**
 * 期貨「實際合約」的唯一判斷（全球市場頁、AI 參考資料的油價都用這裡）。
 *
 * 2026-12-25 Muse 回報 FB36f3c8：布蘭特顯示 88.22（−0.26%），新聞報 2 月合約結算 90.80（+0.17%）。
 * 查證：Yahoo 的 BZ=F 報價已提前換到 3 月合約（BZH27），但日 K 還是 2 月合約（BZG27，12/31 才到期），
 * 本站把兩張合約混在一起。天然氣 NG=F 也一樣（報價換到 2 月，1 月合約 12/29 才到期）。
 *
 * 規則：
 *  - 每月都有合約、市場慣例報「近月」的期貨（MONTHLY_FRONT_FUTURES：布蘭特、WTI、天然氣）：
 *    Yahoo 指的合約若比「上一個月份合約」晚，而上一個月份還沒到期（到期日 ≥ 紐約今天），就改用上一個月份。
 *  - 其他期貨（黃金、銅、農產品…只有特定月份活躍）照 Yahoo 的 underlyingSymbol。
 *  - 現價、前一日收盤、走勢都用同一張合約算；換月當天漲跌用新合約自己的前一日收盤，不會拿舊合約比。
 */

const MONTH_CODES = "FGHJKMNQUVXZ";
export const MONTHLY_FRONT_FUTURES: ReadonlySet<string> = new Set(["BZ=F", "CL=F", "NG=F"]);

export interface FuturesContract {
  /** 合約代號，例如 BZG27.NYM */
  symbol: string;
  /** 交割月份 YYYY-MM */
  month: string;
  /** 「2027 年 2 月合約」 */
  label: string;
  /** 到期日 YYYY-MM-DD（Yahoo 沒給是 null） */
  expires: string | null;
}

/** BZG27.NYM → { root: "BZ", month: 2, year: 2027, suffix: ".NYM" } */
export function parseContractSymbol(symbol: string): { root: string; month: number; year: number; suffix: string } | null {
  const m = /^([A-Z0-9]+?)([FGHJKMNQUVXZ])(\d{2})(\.[A-Z]+)$/.exec(symbol);
  if (!m) return null;
  return { root: m[1], month: MONTH_CODES.indexOf(m[2]) + 1, year: 2000 + Number(m[3]), suffix: m[4] };
}

/** 上一個月份的合約代號（BZH27.NYM → BZG27.NYM；BZF27.NYM → BZZ26.NYM） */
export function prevMonthContract(symbol: string): string | null {
  const p = parseContractSymbol(symbol);
  if (!p) return null;
  const month = p.month === 1 ? 12 : p.month - 1;
  const year = p.month === 1 ? p.year - 1 : p.year;
  return `${p.root}${MONTH_CODES[month - 1]}${String(year % 100).padStart(2, "0")}${p.suffix}`;
}

export function contractInfo(symbol: string, expireIso?: string | null): FuturesContract | null {
  const p = parseContractSymbol(symbol);
  if (!p) return null;
  return { symbol, month: `${p.year}-${String(p.month).padStart(2, "0")}`, label: `${p.year} 年 ${p.month} 月合約`, expires: expireIso ? expireIso.slice(0, 10) : null };
}

const nyToday = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/**
 * 純邏輯：依 Yahoo 報價列決定每個連續代號（X=F）的實際合約。
 * rows 要包含連續代號本身，以及 MONTHLY_FRONT_FUTURES 的「上一個月份合約」那一列（有的話）。
 */
export function pickFuturesContracts(continuous: string[], rows: Array<{ symbol: string; underlyingSymbol?: string; expireIsoDate?: string; regularMarketPrice?: number }>, now: Date = new Date()): Record<string, FuturesContract> {
  const bySymbol = new Map(rows.map((r) => [r.symbol, r]));
  const today = nyToday(now);
  const out: Record<string, FuturesContract> = {};
  for (const c of continuous) {
    const underlying = bySymbol.get(c)?.underlyingSymbol;
    if (!underlying) continue;
    let chosen = underlying;
    if (MONTHLY_FRONT_FUTURES.has(c)) {
      const prev = prevMonthContract(underlying);
      const row = prev ? bySymbol.get(prev) : undefined;
      if (prev && row && (row.regularMarketPrice ?? 0) > 0 && row.expireIsoDate && row.expireIsoDate.slice(0, 10) >= today) chosen = prev;
    }
    const info = contractInfo(chosen, bySymbol.get(chosen)?.expireIsoDate);
    if (info) out[c] = info;
  }
  return out;
}

const CONTRACT_TTL_MS = 30 * 60_000;

/** 每個連續代號目前的實際合約（快取 30 分鐘；Yahoo 失敗時回空物件，呼叫端退回連續代號） */
export function getFuturesContracts(continuous: readonly string[]): Promise<Record<string, FuturesContract>> {
  const list = [...continuous].sort();
  return cached(`futures:contracts:v1:${list.join(",")}`, CONTRACT_TTL_MS, async () => {
    const rows = await fetchYahooQuoteRows(list);
    const prevs = rows.filter((r) => MONTHLY_FRONT_FUTURES.has(r.symbol) && r.underlyingSymbol).map((r) => prevMonthContract(r.underlyingSymbol!)).filter((s): s is string => !!s);
    const prevRows = prevs.length ? await fetchYahooQuoteRows(prevs).catch(() => []) : [];
    const underRows = await fetchYahooQuoteRows(rows.map((r) => r.underlyingSymbol).filter((s): s is string => !!s)).catch(() => []);
    return pickFuturesContracts(list, [...rows, ...prevRows, ...underRows]);
  });
}
