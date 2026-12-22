import { cached, fetchWithTimeout } from "./cache";

/**
 * Yahoo 台股報價（多方比對的第二來源，見 consensus.ts）：query1 chart API，`2330.TW`（上市）／`6488.TWO`（上櫃、興櫃）。
 * 只用來比對，不拿來顯示——網站與 AI 的數字一律是官方值（quote.ts）。免金鑰、免費。
 * Yahoo 台股有延遲（2026-12-22 收盤後實測：regularMarketTime 13:30:04，官方 MIS 13:30:00），比對時依資料時間決定能不能比。
 * 每檔快取 60 秒（記憶體＋共用快取），同一檔連續查只打一次 Yahoo；不會增加證交所／櫃買的請求量。
 */

export interface YahooTwQuote {
  yahooSymbol: string;
  price: number;
  prevClose: number | null;
  change: number | null;
  volume: number | null;
  tradeDate?: string;
  asOf?: string;
}

interface ChartMeta {
  regularMarketPrice?: number;
  regularMarketTime?: number;
  regularMarketVolume?: number;
  chartPreviousClose?: number;
}
interface ChartResult {
  meta: ChartMeta;
  timestamp?: number[];
  indicators: { quote: Array<{ close: Array<number | null>; volume?: Array<number | null> }> };
}

export const YAHOO_TW_QUOTE_TTL_MS = 60_000;

function taipeiDate(sec: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date(sec * 1000));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 純函式（有測試）：chart API 結果 → 比對用報價。昨收＝當天那根之前一根的收盤（沒有當天那根＝最後一根）。 */
export function parseYahooTwChart(yahooSymbol: string, r: ChartResult): YahooTwQuote | null {
  const m = r.meta;
  if (typeof m.regularMarketPrice !== "number" || !Number.isFinite(m.regularMarketPrice)) return null;
  const ts = r.timestamp ?? [];
  const closes = r.indicators.quote[0]?.close ?? [];
  const tradeDate = m.regularMarketTime ? taipeiDate(m.regularMarketTime) : undefined;
  const bars = ts.map((t, i) => ({ date: taipeiDate(t), close: closes[i] })).filter((b) => typeof b.close === "number");
  const todayIdx = tradeDate ? bars.findIndex((b) => b.date === tradeDate) : -1;
  const prevBar = todayIdx > 0 ? bars[todayIdx - 1] : todayIdx === -1 ? bars.at(-1) : undefined;
  const prevClose = typeof prevBar?.close === "number" ? prevBar.close : null;
  return {
    yahooSymbol,
    price: round2(m.regularMarketPrice),
    prevClose: prevClose === null ? null : round2(prevClose),
    change: prevClose === null ? null : round2(m.regularMarketPrice - prevClose),
    volume: typeof m.regularMarketVolume === "number" ? m.regularMarketVolume : null,
    tradeDate,
    asOf: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : undefined,
  };
}

async function fetchYahooTwQuote(yahooSymbol: string): Promise<YahooTwQuote | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=5d&interval=1d`;
  const res = await fetchWithTimeout(url, 4500, { headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" } });
  const data = (await res.json()) as { chart?: { result?: ChartResult[] } };
  const r = data.chart?.result?.[0];
  return r ? parseYahooTwChart(yahooSymbol, r) : null;
}

/** 台股代號 → Yahoo 報價；抓不到回 null（不丟錯）。`exchange` 決定 .TW／.TWO。 */
export function getYahooTwQuote(symbol: string, exchange: "TWSE" | "TPEx" | "Emerging" | undefined): Promise<YahooTwQuote | null> {
  const yahooSymbol = `${symbol}.${exchange === "TWSE" || exchange === undefined ? "TW" : "TWO"}`;
  return cached(`yahoo-tw-quote:v1:${yahooSymbol}`, YAHOO_TW_QUOTE_TTL_MS, () => fetchYahooTwQuote(yahooSymbol).catch(() => null));
}
