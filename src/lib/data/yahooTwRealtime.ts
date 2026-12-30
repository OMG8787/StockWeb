import type { Quote } from "./types";
import { resolveTwExchange } from "./symbols";
import { findInUniverse } from "./universe";
import { taipeiDayKey } from "@/lib/pollingSchedule";

/**
 * 台股即時報價第二來源：Yahoo 奇摩股市（tw.stock.yahoo.com）的報價清單端點，回應標
 * exchangeDataDelayedBy=0（不延遲），一次可查多檔，有昨收、開高低、成交量（股）與成交時間。
 *
 * 2026-12-30 Muse 回報（FB18150143 退回、FBc66dde 退回）：13:00 班正式站證交所 MIS 中斷數分鐘
 * （0050 報價 365 秒沒更新），九倉部分 0/20、部分 14/20，布告欄 4 檔以成本估。原本 MIS 抓不到只能退回
 * query1.finance.yahoo.com（延遲約 20 分鐘，不能成交）；這個端點不延遲，所以排在延遲備援之前。
 * 只在台股盤中用（盤後 MIS 有非交易時段校正，另一套規則，見 twOffHoursQuote.ts）。
 */
const ENDPOINT = "https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList";
const TIMEOUT_MS = 5_000;
const MAX_PER_REQUEST = 50;

interface RawNum { raw?: string | number }
interface RawRow {
  symbol?: string;
  symbolName?: string;
  price?: RawNum;
  change?: RawNum;
  regularMarketPreviousClose?: RawNum;
  regularMarketOpen?: RawNum;
  regularMarketDayHigh?: RawNum;
  regularMarketDayLow?: RawNum;
  regularMarketTime?: string;
  volume?: string | number;
  exchangeDataDelayedBy?: number;
}

const num = (v: RawNum | string | number | undefined): number => {
  const x = typeof v === "object" && v ? v.raw : v;
  const n = typeof x === "number" ? x : parseFloat(String(x ?? ""));
  return Number.isFinite(n) ? n : NaN;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

export const YAHOO_TW_REALTIME_NOTE = "證交所即時報價暫時抓不到，這是 Yahoo 奇摩股市即時報價（不延遲）";

/** Yahoo 代號：上市 .TW、上櫃 .TWO；興櫃與清單外不查。 */
export function yahooTwSymbol(symbol: string): string | null {
  const ex = resolveTwExchange(symbol);
  return ex === "TWSE" ? `${symbol}.TW` : ex === "TPEx" ? `${symbol}.TWO` : null;
}

/** 解析一筆；延遲標示不是 0、價格或昨收不合理都當抓不到（不拿可疑的值頂替）。 */
export function parseYahooTwRow(row: RawRow, now: Date = new Date()): Quote | null {
  const code = row.symbol?.split(".")[0];
  if (!code) return null;
  if (row.exchangeDataDelayedBy !== 0) return null;
  const price = num(row.price);
  const prevClose = num(row.regularMarketPreviousClose);
  if (!(price > 0) || !(prevClose > 0)) return null;
  const t = row.regularMarketTime ? Date.parse(row.regularMarketTime) : NaN;
  const change = price - prevClose;
  const vol = num(row.volume);
  const pick = (v: RawNum | undefined) => (num(v) > 0 ? round2(num(v)) : round2(price));
  return {
    symbol: code,
    market: "TW",
    name: findInUniverse(code, "TW")?.name ?? row.symbolName ?? code,
    price: round2(price),
    change: round2(change),
    changePercent: round2((change / prevClose) * 100),
    open: pick(row.regularMarketOpen),
    high: pick(row.regularMarketDayHigh),
    low: pick(row.regularMarketDayLow),
    prevClose: round2(prevClose),
    volume: Number.isFinite(vol) ? Math.round(vol) : 0,
    currency: "TWD",
    updatedAt: now.toISOString(),
    ...(Number.isFinite(t) ? { tradeTime: new Date(t).toISOString(), tradeDate: taipeiDayKey(new Date(t)) } : {}),
    priceNote: YAHOO_TW_REALTIME_NOTE,
    realtimeSource: "yahoo-tw",
  };
}

/** 一次查多檔；回傳 Map（key＝代號），抓不到的不在裡面。失敗不丟錯。 */
export async function fetchYahooTwRealtime(symbols: string[], fetchImpl: typeof fetch = fetch): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  const ys = [...new Set(symbols)].map((s) => yahooTwSymbol(s)).filter((x): x is string => !!x);
  for (let i = 0; i < ys.length; i += MAX_PER_REQUEST) {
    const chunk = ys.slice(i, i + MAX_PER_REQUEST);
    try {
      const url = `${ENDPOINT};fields=avgPrice;symbols=${encodeURIComponent(chunk.join(","))}?lang=zh-Hant-TW&region=TW`;
      const res = await fetchImpl(url, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
      if (!res.ok) continue;
      const rows = (await res.json()) as RawRow[];
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        const q = parseYahooTwRow(r);
        if (q) out.set(q.symbol, q);
      }
    } catch {
      // 這一批抓不到：呼叫端退回延遲備援
    }
  }
  return out;
}
