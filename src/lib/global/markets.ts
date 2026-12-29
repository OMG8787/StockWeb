import { mapWithConcurrency, cached, fetchWithTimeout } from "@/lib/data/cache";
import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import { HEAVY_SWR_MS } from "@/lib/data/swrPolicy";
import { exchangeDateKey, fetchYahooQuoteRows } from "@/lib/data/us";
import { getFuturesContracts, type FuturesContract } from "@/lib/data/futuresContract";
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
  /** 那張合約是哪一張（futuresContract.ts 決定：能源期貨用還沒到期的近月） */
  contractInfo?: FuturesContract;
  /** 交易所時區（秒），把成交時間換成當地日期用 */
  gmtoffset: number;
  price: number;
  tradeTime: string | null;
  currency: string;
}

/**
 * overlayLatest＝false：不把 meta 的即時價接到日 K 最後一天。期貨連續代號用：Yahoo 的 BZ=F 報價可能已換到下一張合約、
 * 日 K 還是近月（2026-12-25 FB36f3c8），接上去會把兩張合約混成一條線；期貨現價改由合約本身提供。
 */
/** 期貨夜盤從交易所當地這個時間開始，算「下一個交易日」的盤（CME／ICE：美東 18:00 開下一個交易日） */
export const FUTURES_SESSION_START_HOUR = 18;

/**
 * K 線／成交時間 → 交易日（台北以外的交易所用當地日期）。期貨的夜盤屬於下一個交易日：
 * 2026-12-28 小奧回報（FB7f120a42d9274286）：週一盤在美東週日 18:00 開盤，Yahoo 盤中那根的時間戳是週日晚上，
 * 舊算法把它當成「12/27（週日）收盤」，預測計分拿到交易中的價格（布蘭特 −3.55%）；美東週一晚上那根也會蓋掉週一的正式收盤。
 */
/** 不是「=F」結尾、但同樣美東 18:00 開下一個交易日的商品（美元指數在 ICE 交易；12/28 dataDates 出現 dxy＝週日） */
const NIGHT_SESSION_SYMBOLS = new Set(["DX-Y.NYB"]);

export function tradingDateKey(symbol: string, unixSeconds: number, gmtoffset?: number): string {
  const day = exchangeDateKey(unixSeconds, gmtoffset);
  if (!isFuture(symbol) && !NIGHT_SESSION_SYMBOLS.has(symbol)) return day;
  const localHour = new Date((unixSeconds + (gmtoffset ?? 0)) * 1000).getUTCHours();
  if (localHour < FUTURES_SESSION_START_HOUR) return day;
  const d = new Date(`${day}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

/** 只補最近這段期間的缺漏（小時線 range=1mo 回得到這麼遠） */
const GAP_LOOKBACK_SEC = 14 * 86400;

/**
 * Yahoo 的日 K 偶爾有「時間戳在、收盤是 null」的日子（當天其實有交易），直接略過會讓資料日期落後、當日異動抓不到
 *（2026-12-29 小奧回報 FB2c9b4870：黃金／布蘭特／銅只到 12/24、日經 12/25；同日實測 BTC-USD 12/28 日 K 收盤是 null）。
 * 用同一檔小時線當天最後一筆收盤補上；小時線也沒有（真的休市）就維持缺著。
 */
async function fillGapsFromHourly(symbol: string, days: string[], byDay: Map<string, number>): Promise<void> {
  const res = await fetchWithTimeout(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1h`, 6000, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
  });
  const data = (await res.json()) as { chart: { result?: Array<{ meta: { gmtoffset?: number }; timestamp?: number[]; indicators: { quote: Array<{ close: Array<number | null> }> } }> } };
  const r = data.chart.result?.[0];
  const wanted = new Set(days);
  (r?.timestamp ?? []).forEach((t, i) => {
    const c = r!.indicators.quote[0]?.close[i];
    const day = tradingDateKey(symbol, t, r!.meta.gmtoffset);
    if (c != null && c > 0 && wanted.has(day)) byDay.set(day, Math.round(c * 10000) / 10000);
  });
}

export async function fetchHistory(symbol: string, range = "1y", overlayLatest = true): Promise<HistoryEntry> {
  const res = await fetchWithTimeout(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`, 6000, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
  });
  const data = (await res.json()) as {
    chart: { result?: Array<{ meta: { regularMarketPrice: number; regularMarketTime?: number; gmtoffset?: number; currency?: string }; timestamp?: number[]; indicators: { quote: Array<{ close: Array<number | null> }> } }> };
  };
  const r = data.chart.result?.[0];
  if (!r) throw new Error(`Yahoo 沒有 ${symbol} 的資料`);
  const byDay = new Map<string, number>();
  const empty = new Set<string>();
  const since = (r.timestamp?.at(-1) ?? 0) - GAP_LOOKBACK_SEC;
  (r.timestamp ?? []).forEach((t, i) => {
    const c = r.indicators.quote[0]?.close[i];
    const day = tradingDateKey(symbol, t, r.meta.gmtoffset);
    // 同一天兩根（日 K＋即時那根）時後面的蓋前面的
    if (c != null && c > 0) byDay.set(day, Math.round(c * 10000) / 10000);
    else if (t >= since) empty.add(day);
  });
  const gaps = [...empty].filter((d) => !byDay.has(d));
  if (gaps.length) await fillGapsFromHourly(symbol, gaps, byDay).catch(() => 0);
  if (byDay.size < 2) throw new Error(`${symbol} 日 K 不足`);
  const dates = [...byDay.keys()].sort();
  const h = { dates, closes: dates.map((d) => byDay.get(d)!) };
  const t = r.meta.regularMarketTime;
  return {
    ...(t && overlayLatest ? withLatest(h, tradingDateKey(symbol, t, r.meta.gmtoffset), r.meta.regularMarketPrice) : h),
    price: r.meta.regularMarketPrice,
    tradeTime: r.meta.regularMarketTime ? new Date(r.meta.regularMarketTime * 1000).toISOString() : null,
    currency: r.meta.currency ?? "",
    gmtoffset: r.meta.gmtoffset ?? 0,
  };
}

const isFuture = (symbol: string) => symbol.endsWith("=F");

const FUTURES = ASSETS.filter((a) => isFuture(a.symbol)).map((a) => a.symbol);

/** 期貨目前的實際合約（連續代號 → 合約）；抓不到回空物件，退回連續代號 */
const futuresContracts = () => getFuturesContracts(FUTURES).catch(() => ({}) as Record<string, FuturesContract>);

export function getGlobalHistories(): Promise<Record<string, HistoryEntry>> {
  return cachedWithDegradedPredicate(
    "global:history:v7", // v7：最近幾天日 K 收盤是 null 的用小時線補（fillGapsFromHourly）
    HISTORY_TTL_MS,
    HISTORY_DEGRADED_TTL_MS,
    (v) => Object.keys(v).length < ASSETS.length,
    async () => {
      const contracts = await futuresContracts();
      const rows = await mapWithConcurrency(ASSETS, FETCH_CONCURRENCY, (a) => {
        const info = contracts[a.symbol];
        return Promise.all([fetchHistory(a.symbol, "1y", !info), info ? fetchHistory(info.symbol, "3mo").catch(() => null) : null])
          .then(([h, c]) => [a.key, c ? { ...h, price: c.price, tradeTime: c.tradeTime, contract: { dates: c.dates, closes: c.closes }, contractInfo: info } : h] as const)
          .catch((err) => {
            console.warn(`[global] ${a.symbol} 走勢抓取失敗：`, (err as Error).message);
            return null;
          });
      });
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

/** 期貨用實際合約的代號查報價（現價與前一日收盤同一張合約，換月當天也不會拿舊合約比） */
function getGlobalQuotes(contracts: Record<string, FuturesContract>): Promise<Record<string, LiveQuote>> {
  const symbolOf = (a: (typeof ASSETS)[number]) => contracts[a.symbol]?.symbol ?? a.symbol;
  const contractKey = FUTURES.map((f) => contracts[f]?.symbol ?? "-").join(",");
  return cached(
    `global:quotes:v3:${contractKey}`,
    QUOTES_TTL_MS,
    async () => {
      const map = new Map((await fetchYahooQuoteRows(ASSETS.map(symbolOf)).catch(() => [])).map((r) => [r.symbol, r]));
      const out: Record<string, LiveQuote> = {};
      for (const a of ASSETS) {
        const q = map.get(symbolOf(a));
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
  /** 那筆成交屬於哪個交易日（期貨夜盤歸下一個交易日） */
  tradeDay: string | null;
  status: "交易中" | "已收盤";
  changes: Changes;
  /** 今天的變動對台股通常的影響（程式依固定對照表） */
  twImpact: TwImpact | null;
  /** 近一年跟加權指數的關聯（5 日變化的相關係數） */
  twCorrelation: number | null;
  twCorrelationText: string;
  /** 近 30 個交易日收盤（小走勢圖用） */
  spark: number[];
  /** 期貨才有：現價、漲跌、近一個月走勢用的是哪一張合約（例如 BZG27.NYM、2027 年 2 月合約） */
  contract?: FuturesContract;
}

export interface GlobalMarkets {
  generatedAt: string;
  items: GlobalItem[];
  missing: string[];
  note: string;
}

export const GLOBAL_NOTE = "資料來源 Yahoo Finance，股市與期貨約延遲 15 分鐘。利多／利空是一般關係的對照，不保證每次成立；變動小於平常波動一半時不判斷。期貨標示合約月份：布蘭特、WTI、天然氣用還沒到期的近月合約（跟新聞報的結算價同一張），其他期貨用交易所最活躍的合約；現價、漲跌、1 週、1 個月都用同一張合約計算，換月當天的漲跌是新合約跟它自己的前一日收盤比；3 個月以上是連續近月價格，會含換月價差。";

/** 期貨用同一張合約算的期間；合約資料太短算不出來就不給假數字 */
const pickNear = (c: Changes) => ({ w1: c.w1, m1: c.m1 });

export async function getGlobalMarkets(): Promise<GlobalMarkets> {
  const contracts = await futuresContracts();
  const [hist, quotes] = await Promise.all([getGlobalHistories(), getGlobalQuotes(contracts).catch(() => ({}) as Record<string, LiveQuote>)]);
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
    // 走勢快取（2 小時）與報價用的合約不同時（剛換月），報價不可接到舊合約的線上：改用走勢那張合約自己的價
    const sameContract = !base.contractInfo || contracts[a.symbol]?.symbol === base.contractInfo.symbol;
    const q = sameContract ? quotes[a.key] : undefined;
    const price = q?.price ?? base.price;
    const tradeTime = q?.tradeTime ?? base.tradeTime;
    const tradeDay = tradeTime ? tradingDateKey(a.symbol, Date.parse(tradeTime) / 1000, base.gmtoffset) : null;
    let quoted = q?.prevClose ?? (base.contract ?? base).closes.at(-2)!;
    // 期貨休市日（例如聖誕節）Yahoo 把昨收設成跟現價一樣，漲跌變 0%：改用同一張合約日 K 在成交日前一天的收盤（最近一個交易日的真實漲跌）
    if (base.contract && tradeDay && quoted > 0 && Math.abs(price / quoted - 1) < 1e-9) quoted = indexPrevClose(base.contract, tradeDay, quoted) ?? quoted;
    const prev = a.group === "equity" && tradeDay ? indexPrevClose(base, tradeDay, q?.prevClose ?? null) : quoted;
    const h = tradeDay ? withLatest(base, tradeDay, price) : base;
    const near = base.contract && (tradeDay ? withLatest(base.contract, tradeDay, price) : base.contract);
    const change = prev == null ? null : changeOf(price, prev, a.isRate);
    const r = a.key === "taiex" || !taiex ? null : correlation(h, taiex, a.isRate);
    items.push({
      key: a.key, name: a.name, symbol: a.symbol, group: a.group, groupName: ASSET_GROUPS[a.group], unit: a.unit,
      currency: a.currency ?? (q?.currency || h.currency), price, change, isRate: !!a.isRate, tradeTime, tradeDay,
      status: q?.open !== false && tradeTime && now - Date.parse(tradeTime) <= LIVE_WITHIN_MS ? "交易中" : "已收盤",
      changes: { ...computeChanges(h, price, a.isRate), ...(near ? pickNear(computeChanges(near, price, a.isRate)) : {}) },
      twImpact: twImpact(a, change, typicalDailyMove(near ?? h, a.isRate)),
      twCorrelation: r,
      twCorrelationText: a.key === "taiex" ? "" : correlationText(r),
      spark: (near ?? h).closes.slice(-30),
      ...(base.contractInfo ? { contract: base.contractInfo } : {}),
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
