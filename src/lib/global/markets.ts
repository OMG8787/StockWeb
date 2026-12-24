import { mapWithConcurrency, cached, fetchWithTimeout } from "@/lib/data/cache";
import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import { HEAVY_SWR_MS } from "@/lib/data/swrPolicy";
import { exchangeDateKey, fetchYahooQuoteRows } from "@/lib/data/us";
import { ASSET_BY_KEY, ASSET_GROUPS, ASSETS, type AssetGroup } from "./assets";
import { alignSeries, changeOf, computeChanges, correlation, correlationText, indexPrevClose, twImpact, typicalDailyMove, withLatest, type Changes, type GlobalRange, type History, type TwImpact } from "./calc";

/**
 * 全球市場報價與一年走勢（Yahoo，免費、不需金鑰；報價約延遲 15 分鐘，匯率與加密貨幣較即時）。
 * 分兩層快取：一年日 K 2 小時（資料大、變動少）、報價 60 秒（一次批次要完全部代號）。
 * 某一項抓不到就列在 missing，不用舊值或 0 頂替。
 */
const HISTORY_TTL_MS = 2 * 60 * 60_000;
const HISTORY_DEGRADED_TTL_MS = 10 * 60_000;
const QUOTES_TTL_MS = 60_000;
const QUOTES_SWR_MS = 10 * 60_000;
const FETCH_CONCURRENCY = 6;
/** 最後成交在這麼久以內＝交易中（Yahoo 約延遲 15 分鐘） */
const LIVE_WITHIN_MS = 30 * 60_000;

interface HistoryEntry extends History {
  /**
   * 期貨目前這張合約自己的日 K。連續近月（NG=F）換月那天會跳一大段價差，不是真的漲跌
   *（2026-12-25 驗證抓到：天然氣 1 週 −14.6%，同一張合約其實約 −1%），近一個月的變化要用同一張合約算。
   */
  contract?: History;
  /** 交易所時區（秒），把成交時間換成當地日期用 */
  gmtoffset: number;
  price: number;
  tradeTime: string | null;
  currency: string;
}

async function fetchHistory(symbol: string, range = "1y"): Promise<HistoryEntry> {
  const res = await fetchWithTimeout(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`, 6000, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
  });
  const data = (await res.json()) as {
    chart: { result?: Array<{ meta: { regularMarketPrice: number; regularMarketTime?: number; gmtoffset?: number; currency?: string }; timestamp?: number[]; indicators: { quote: Array<{ close: Array<number | null> }> } }> };
  };
  const r = data.chart.result?.[0];
  if (!r) throw new Error(`Yahoo 沒有 ${symbol} 的資料`);
  const byDay = new Map<string, number>();
  (r.timestamp ?? []).forEach((t, i) => {
    const c = r.indicators.quote[0]?.close[i];
    // 同一天兩根（日 K＋即時那根）時後面的蓋前面的
    if (c != null && c > 0) byDay.set(exchangeDateKey(t, r.meta.gmtoffset), Math.round(c * 10000) / 10000);
  });
  if (byDay.size < 2) throw new Error(`${symbol} 日 K 不足`);
  const dates = [...byDay.keys()].sort();
  const h = { dates, closes: dates.map((d) => byDay.get(d)!) };
  const t = r.meta.regularMarketTime;
  return {
    ...(t ? withLatest(h, exchangeDateKey(t, r.meta.gmtoffset), r.meta.regularMarketPrice) : h),
    price: r.meta.regularMarketPrice,
    tradeTime: r.meta.regularMarketTime ? new Date(r.meta.regularMarketTime * 1000).toISOString() : null,
    currency: r.meta.currency ?? "",
    gmtoffset: r.meta.gmtoffset ?? 0,
  };
}

const isFuture = (symbol: string) => symbol.endsWith("=F");

export function getGlobalHistories(): Promise<Record<string, HistoryEntry>> {
  return cachedWithDegradedPredicate(
    "global:history:v4",
    HISTORY_TTL_MS,
    HISTORY_DEGRADED_TTL_MS,
    (v) => Object.keys(v).length < ASSETS.length,
    async () => {
      const futures = ASSETS.filter((a) => isFuture(a.symbol)).map((a) => a.symbol);
      const contractOf = new Map((await fetchYahooQuoteRows(futures).catch(() => [])).map((r) => [r.symbol, r.underlyingSymbol]));
      const rows = await mapWithConcurrency(ASSETS, FETCH_CONCURRENCY, (a) =>
        Promise.all([fetchHistory(a.symbol), contractOf.get(a.symbol) ? fetchHistory(contractOf.get(a.symbol)!, "3mo").catch(() => null) : null])
          .then(([h, c]) => [a.key, c ? { ...h, contract: { dates: c.dates, closes: c.closes } } : h] as const)
          .catch((err) => {
            console.warn(`[global] ${a.symbol} 走勢抓取失敗：`, (err as Error).message);
            return null;
          }),
      );
      return Object.fromEntries(rows.filter((x): x is readonly [string, HistoryEntry] => !!x));
    },
    { staleWhileRevalidateMs: HEAVY_SWR_MS * 12 },
  );
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;

interface LiveQuote {
  price: number;
  prevClose: number;
  tradeTime: string | null;
  currency: string;
  /** Yahoo 的開收盤狀態；提早收盤、休市時比「最近成交時間」準 */
  open: boolean | null;
}

function getGlobalQuotes(): Promise<Record<string, LiveQuote>> {
  return cached(
    "global:quotes:v2",
    QUOTES_TTL_MS,
    async () => {
      const map = new Map((await fetchYahooQuoteRows(ASSETS.map((a) => a.symbol)).catch(() => [])).map((r) => [r.symbol, r]));
      const out: Record<string, LiveQuote> = {};
      for (const a of ASSETS) {
        const q = map.get(a.symbol);
        const prev = q?.regularMarketPreviousClose;
        if (!q || !(q.regularMarketPrice > 0) || !prev || !(prev > 0)) continue;
        out[a.key] = {
          price: r4(q.regularMarketPrice), prevClose: r4(prev), currency: q.currency ?? "",
          tradeTime: q.regularMarketTime ? new Date(q.regularMarketTime * 1000).toISOString() : null,
          open: q.marketState ? q.marketState === "REGULAR" : null,
        };
      }
      return out;
    },
    { staleWhileRevalidateMs: QUOTES_SWR_MS },
  );
}

export interface GlobalItem {
  key: string;
  name: string;
  symbol: string;
  group: AssetGroup;
  groupName: string;
  unit: string;
  currency: string;
  price: number;
  /** 較前一個收盤：一般是 %，isRate（殖利率）是百分點 */
  change: number | null;
  isRate: boolean;
  /** 最近成交時間（ISO）與狀態 */
  tradeTime: string | null;
  status: "交易中" | "已收盤";
  changes: Changes;
  /** 今天的變動對台股通常的影響（程式依固定對照表） */
  twImpact: TwImpact | null;
  /** 近一年跟加權指數的關聯（5 日變化的相關係數） */
  twCorrelation: number | null;
  twCorrelationText: string;
  /** 近 30 個交易日收盤（小走勢圖用） */
  spark: number[];
}

export interface GlobalMarkets {
  generatedAt: string;
  items: GlobalItem[];
  missing: string[];
  note: string;
}

export const GLOBAL_NOTE = "資料來源 Yahoo Finance，股市與期貨約延遲 15 分鐘。利多／利空是一般關係的對照，不保證每次成立；變動小於平常波動一半時不判斷。期貨的 1 週、1 個月用同一張合約計算；3 個月以上是連續近月價格，會含換月價差。";

/** 期貨用同一張合約算的期間；合約資料太短算不出來就不給假數字 */
const pickNear = (c: Changes) => ({ w1: c.w1, m1: c.m1 });

export async function getGlobalMarkets(): Promise<GlobalMarkets> {
  const [hist, quotes] = await Promise.all([getGlobalHistories(), getGlobalQuotes().catch(() => ({}) as Record<string, LiveQuote>)]);
  const now = Date.now();
  const taiex = hist.taiex;
  const items: GlobalItem[] = [];
  const missing: string[] = [];
  for (const a of ASSETS) {
    const base = hist[a.key];
    if (!base) {
      missing.push(a.name);
      continue;
    }
    const q = quotes[a.key];
    const price = q?.price ?? base.price;
    const tradeTime = q?.tradeTime ?? base.tradeTime;
    const quoted = q?.prevClose ?? base.closes.at(-2)!;
    const tradeDay = tradeTime ? exchangeDateKey(Date.parse(tradeTime) / 1000, base.gmtoffset) : null;
    const prev = a.group === "equity" && tradeDay ? indexPrevClose(base, tradeDay, q?.prevClose ?? null) : quoted;
    const h = tradeDay ? withLatest(base, tradeDay, price) : base;
    const near = base.contract && (tradeDay ? withLatest(base.contract, tradeDay, price) : base.contract);
    const change = prev == null ? null : changeOf(price, prev, a.isRate);
    const r = a.key === "taiex" || !taiex ? null : correlation(h, taiex, a.isRate);
    items.push({
      key: a.key, name: a.name, symbol: a.symbol, group: a.group, groupName: ASSET_GROUPS[a.group], unit: a.unit,
      currency: a.currency ?? (q?.currency || h.currency), price, change, isRate: !!a.isRate, tradeTime,
      status: q?.open !== false && tradeTime && now - Date.parse(tradeTime) <= LIVE_WITHIN_MS ? "交易中" : "已收盤",
      changes: { ...computeChanges(h, price, a.isRate), ...(near ? pickNear(computeChanges(near, price, a.isRate)) : {}) },
      twImpact: twImpact(a, change, typicalDailyMove(near ?? h, a.isRate)),
      twCorrelation: r,
      twCorrelationText: a.key === "taiex" ? "" : correlationText(r),
      spark: (near ?? h).closes.slice(-30),
    });
  }
  return { generatedAt: new Date().toISOString(), items, missing, note: GLOBAL_NOTE };
}

export const MAX_SERIES = 6;

/** 疊圖資料：keys 最多 6 個 */
export async function getGlobalSeries(keys: string[], range: GlobalRange) {
  const hist = await getGlobalHistories();
  const wanted = [...new Set(keys)].filter((k) => ASSET_BY_KEY.has(k)).slice(0, MAX_SERIES);
  const ok = wanted.filter((k) => hist[k]);
  const aligned = alignSeries(ok.map((k) => ({ key: k, history: (range === "1m" && hist[k].contract) || hist[k], isRate: ASSET_BY_KEY.get(k)!.isRate })), range);
  return {
    range,
    dates: aligned.dates,
    series: aligned.series.map((s) => ({ ...s, name: ASSET_BY_KEY.get(s.key)!.name, isRate: !!ASSET_BY_KEY.get(s.key)!.isRate })),
    missing: wanted.filter((k) => !hist[k]),
  };
}
