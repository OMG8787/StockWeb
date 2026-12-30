import { cached } from "./cache";
import { quoteRelayOrigin, relayTwQuotes } from "./quoteRelay";
import { fetchYahooTwRealtime } from "./yahooTwRealtime";
import { cachedWithDegradedNullTtl } from "./degradedCache";
import type { Market, Quote } from "./types";
import { fetchTwseQuote } from "./twse";
import { fetchTpexQuote } from "./tpex";
import { fetchEmergingQuote } from "./emerging";
import { fetchUsQuote } from "./us";
import { fetchYahooTwMarketDepth, type MarketDepth } from "./yahooTwMarketDepth";
import { classifyTwQuoteTradeDate, LIVE_CACHE_TTL_MS, taipeiDayKey } from "@/lib/pollingSchedule";
import { getMarketStatus, prevTwTradingDay } from "@/lib/marketStatus";
import { getChart } from "./chart";
import { reconcileTwListedQuote, type TwListedExchange } from "./twOffHoursQuote";
import { detectMarket, normalizeSymbol, resolveTwExchange } from "./symbols";
import { ensureTwUniverseWarm, findInUniverse } from "./universe";
import { getYahooTwQuote } from "./yahooTwQuote";
import { liveSwrOptions, sessionAwareQuoteTtl } from "./swrPolicy";

export const QUOTE_TTL_MS = LIVE_CACHE_TTL_MS;
/**
 * 台股 08:30~14:30（股市運作期間）的報價快取 TTL。前端在這段時間改成每 1 分鐘
 * 輪詢一次（見 lib/pollingSchedule.ts，2026-09-20 從10秒調整成1分鐘），這裡跟著
 * 對齊成 60 秒——沒必要比前端輪詢間隔還短，快取命中率才會高，白白重抓的次數
 * 才會降到最低。這段時間以外前端根本不輪詢，所以沿用原本的 20 秒即可。
 */
const TW_LIVE_QUOTE_TTL_MS = LIVE_CACHE_TTL_MS;

/** 盤中用 LIVE_CACHE_TTL_MS；該市場收盤後／週末拉長到 OFF_SESSION_QUOTE_TTL_MS（省 Upstash 指令）。 */
export function quoteTtlMs(market: Market): number {
  return sessionAwareQuoteTtl(market, market === "TW" ? TW_LIVE_QUOTE_TTL_MS : QUOTE_TTL_MS);
}

/**
 * 興櫃股票查不到所屬板別時的最後手段（見 fetchTwQuote/fetchTwChart 的
 * 「先試 TWSE 再試 TPEx」設計）：興櫃排在最後一個試，因為它的股票數量最少
 * （約 360 檔 vs 上市 1000+／上櫃 900+），先試前兩個對絕大多數代號來說才是
 * 最短路徑。真正已知在 universe 裡的興櫃股票根本不會走到這條路。
 */
async function fetchTwQuote(symbol: string): Promise<Quote> {
  const exchange = resolveTwExchange(symbol);
  if (exchange === "TPEx") return retryListedOnce(() => fetchListed(symbol, "TPEx"));
  if (exchange === "Emerging") return fetchEmergingQuoteChecked(symbol);
  if (exchange === "TWSE") return retryListedOnce(() => fetchListed(symbol, "TWSE"));
  try {
    return await fetchListed(symbol, "TWSE");
  } catch (err) {
    try {
      return await fetchListed(symbol, "TPEx");
    } catch {
      try {
        return await fetchEmergingQuoteChecked(symbol);
      } catch {
        throw err;
      }
    }
  }
}

/**
 * 證交所／櫃買即時報價（MIS）整段抓不到時的延遲備援：改用 Yahoo 台股報價，並明講「可能延遲」。
 * 2026-12-24 09:52 起正式站 MIS 對大多數代號都失敗（2330、2454、0050、6488… 一律 503，疑似伺服器 IP 被限流），
 * 整站台股報價變「資料暫缺」。Yahoo 盤中約延遲 20 分鐘，所以：priceNote 寫資料時間與延遲、delayedSource＝"yahoo"，
 * 模擬組合／模擬倉自動成交一律不拿它成交（liveQuoteOnly）。只有官方抓不到時才走這裡，平常仍以官方值為準。
 */
/** 官方日K（證交所／櫃買）裡 tradeDate 之前最後一根的收盤與日期；抓不到回 null。 */
async function officialPrevClose(symbol: string, tradeDate: string | undefined): Promise<{ close: number; date: string } | null> {
  const day = tradeDate ?? taipeiDayKey();
  const chart = await getChart(symbol, "10d", "TW").catch(() => null);
  const bar = chart?.candles.filter((c) => !c.live && c.time.slice(0, 10) < day).at(-1);
  return bar && bar.close > 0 ? { close: bar.close, date: bar.time.slice(0, 10) } : null;
}

async function twDelayedFallback(symbol: string): Promise<Quote | null> {
  const exchange = resolveTwExchange(symbol);
  if (!exchange) return null; // 不在官方清單（打錯的代號）不去問 Yahoo
  const y = await getYahooTwQuote(symbol, exchange).catch(() => null);
  if (!y || !(y.price > 0)) return null;
  const known = findInUniverse(symbol, "TW");
  // 昨收以官方日K的前一交易日收盤為準（FBba4bc6：12/30 09:02 Yahoo 日K缺 12/29 那根，0050 拿 12/28 的 88.85 當昨收，
  // 顯示 +1.46%、實際約 −0.72%）；官方日K抓不到才用 Yahoo 自己的
  const official = await officialPrevClose(symbol, y.tradeDate);
  const prevClose = official?.close ?? y.prevClose ?? y.price;
  const change = official ? y.price - prevClose : y.change ?? y.price - prevClose;
  const hhmm = y.asOf ? new Date(y.asOf).toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }) : "未知";
  return {
    symbol,
    market: "TW",
    name: known?.name ?? symbol,
    price: y.price,
    change: Math.round(change * 100) / 100,
    changePercent: prevClose ? Math.round((change / prevClose) * 10000) / 100 : 0,
    open: y.price,
    high: y.price,
    low: y.price,
    prevClose,
    ...(official ? { prevCloseDate: official.date } : {}),
    volume: y.volume ?? 0,
    currency: "TWD",
    updatedAt: new Date().toISOString(),
    tradeDate: y.tradeDate,
    tradeTime: y.asOf,
    priceNote: `證交所即時報價暫時抓不到，這是 Yahoo 報價（資料時間 ${hhmm}，可能延遲約 20 分鐘；開高低暫缺）`,
    delayedSource: "yahoo",
  };
}

/**
 * 自動成交／手動下單只能用官方即時價：延遲備援報價（delayedSource）與盤中已過時的報價（stale，
 * 見 annotateQuoteFreshness）一律當成抓不到。所有成交入口都經過這裡，跟 /api/quote 同一份 getQuote 結果。
 */
export function liveQuoteOnly<T extends object>(q: T | null | undefined): T | null {
  if (!q) return null;
  const flags = q as { delayedSource?: string; stale?: boolean };
  if (flags.delayedSource || flags.stale) return null;
  return q;
}

/** 盤中一筆報價「抓到之後」超過這麼多秒還沒更新成功，就標 stale（TTL 60 秒的 2.5 倍，正常 SWR 輪替不會誤標）。 */
export const QUOTE_STALE_FETCH_AGE_SEC = 150;

function taipeiHms(iso: string): string {
  return new Date(iso).toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/**
 * 台股單檔報價的新鮮度標示（唯一來源；getQuote 回傳前套用，不寫進快取）：
 * - dataAgeSec＝現在 − tradeTime；tradeDateIsToday＝tradeDate 是否台北今天。
 * - stale：延遲備援（Yahoo）一律 true；盤中（getMarketStatus＝open）這筆是 QUOTE_STALE_FETCH_AGE_SEC
 *   秒以前抓到的（證交所一直沒更新成功、沿用舊值）也 true。盤後／休市只看延遲備援，行為不變。
 * 回傳新物件，不改快取裡共用的那份。
 */
export function annotateQuoteFreshness(q: Quote, now: Date = new Date()): Quote {
  if (q.market !== "TW") return q;
  const nowMs = now.getTime();
  const tradeMs = q.tradeTime ? Date.parse(q.tradeTime) : NaN;
  const dataAgeSec = Number.isFinite(tradeMs) ? Math.max(0, Math.round((nowMs - tradeMs) / 1000)) : null;
  const tradeDateIsToday = q.tradeDate ? q.tradeDate === taipeiDayKey(now) : undefined;
  let staleReason: string | undefined;
  if (q.delayedSource) {
    staleReason = `延遲報價（${q.delayedSource === "yahoo" ? "Yahoo" : q.delayedSource}，證交所即時報價暫時抓不到）`;
  } else if (getMarketStatus("TW", now) === "open") {
    const fetchedMs = Date.parse(q.updatedAt);
    const fetchAgeSec = Number.isFinite(fetchedMs) ? Math.round((nowMs - fetchedMs) / 1000) : 0;
    if (fetchAgeSec > QUOTE_STALE_FETCH_AGE_SEC) {
      staleReason = `證交所即時報價已 ${fetchAgeSec} 秒沒更新成功，這是 ${taipeiHms(q.updatedAt)} 抓到的最後一筆`;
    }
  }
  const prevCloseDate = q.prevCloseDate ?? (q.tradeDate ? prevTwTradingDay(new Date(`${q.tradeDate}T12:00:00+08:00`)) : undefined);
  return {
    ...q,
    ...(prevCloseDate ? { prevCloseDate } : {}),
    stale: staleReason !== undefined,
    ...(staleReason ? { staleReason } : {}),
    dataAgeSec,
    ...(tradeDateIsToday !== undefined ? { tradeDateIsToday } : {}),
  };
}

/** 比較報價新舊用的時間：有 tradeTime 用它，否則用 tradeDate 當天 00:00（台北）；都沒有＝0。 */
function quoteTimeMs(q: Quote): number {
  const t = q.tradeTime ? Date.parse(q.tradeTime) : NaN;
  if (Number.isFinite(t)) return t;
  const d = q.tradeDate ? Date.parse(`${q.tradeDate}T00:00:00+08:00`) : NaN;
  return Number.isFinite(d) ? d : 0;
}

/**
 * 同一檔報價時間不倒退（SWR 背景重算時套用，見 cache.ts SwrPolicy.reconcile）：這次抓到的是延遲備援
 * （Yahoo，約晚 20 分鐘），手上的舊值資料時間卻比它新，就保留舊值（新鮮度由 annotateQuoteFreshness
 * 依抓取時間標 stale）。官方即時價一律採用新抓的。
 * 2026-12-28 Muse 回報（FBd9975957…）：5388 09:20 回證交所即時 107.00（09:20:02），09:24 再查卻回
 * Yahoo 延遲價 110.50（09:02:22）——背景重抓時證交所失敗、Yahoo 備援不是 null，直接蓋掉了較新的即時價。
 */
export function keepNewerQuote(fresh: Quote | null, previous: Quote | null): Quote | null {
  if (!fresh || !previous || !fresh.delayedSource) return fresh;
  return quoteTimeMs(previous) > quoteTimeMs(fresh) ? previous : fresh;
}

/** 第一次失敗後，還來得及（總時限 QUOTE_LOAD_BUDGET_MS 內）就重試的最晚時間點。 */
export const LISTED_RETRY_DEADLINE_MS = 4_800;
const LISTED_RETRY_GAP_MS = 300;

/**
 * 已知上市／上櫃的股票：MIS 偶發逾時或斷線時再試同一個交易所一次。
 * 2026-12-24 Muse 回報（FB15760597…）：09:20、09:21 /api/quote/0050 兩次 503（main 重現：第一次 5.3 秒後 503、
 * 下一次 200）——MIS 4 秒逾時一次就放棄。第一次在 LISTED_RETRY_DEADLINE_MS 內失敗才重試，
 * 兩次加起來（4.8＋0.3＋4 秒）仍在 9 秒總時限內。
 */
export async function retryListedOnce<T>(run: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  const startedAt = now();
  try {
    return await run();
  } catch (err) {
    if (now() - startedAt > LISTED_RETRY_DEADLINE_MS) throw err;
    await new Promise((r) => setTimeout(r, LISTED_RETRY_GAP_MS));
    return run();
  }
}

/** 上市／上櫃 MIS 報價＋非交易時段可信度校正（盤中原樣回傳，見 twOffHoursQuote.ts）。 */
async function fetchListed(symbol: string, exchange: TwListedExchange): Promise<Quote> {
  const quote = exchange === "TPEx" ? await fetchTpexQuote(symbol) : await fetchTwseQuote(symbol);
  return reconcileTwListedQuote(quote, exchange);
}

/**
 * 興櫃報價（mis.tpex.org.tw，跟上市櫃 MIS 是不同系統）：興櫃沒有可靠的盤後開高低收
 * 可替換（見 emerging.ts 標頭），所以只擋「交易日根本不可能是真的」（週末／未來／
 * 缺日期）的資料，當成抓不到（null＝資料暫缺），絕不把測試資料當行情。
 */
async function fetchEmergingQuoteChecked(symbol: string): Promise<Quote> {
  const quote = await fetchEmergingQuote(symbol);
  if (classifyTwQuoteTradeDate(quote.tradeDate, "TW-EMERGING") === "invalid-date") {
    throw new Error(`Emerging quote for ${symbol} has an implausible trade date ${quote.tradeDate}`);
  }
  return quote;
}

/**
 * Returns null (never a fabricated value) when the live source can't be
 * reached — stock data must be accurate, so an unavailable quote is shown
 * as unavailable rather than filled in with a guess.
 */
export async function getQuote(symbolInput: string, marketHint?: Market): Promise<Quote | null> {
  const symbol = normalizeSymbol(symbolInput);
  const market = marketHint ?? detectMarket(symbol);
  // findInUniverse()（universe.ts）讀的是一個模組層級的同步快照，warm之前
  // 只是一份很小的內建SEED清單——2026-09-22 實測踩到的真實bug：/api/quote/
  // [symbol] 查完報價後想附加真實sector，因為沒有先warm，SEED以外的股票
  // 悄悄查不到、退回錯誤的預設值。這裡在唯一的單檔報價入口統一warm一次，
  // 任何呼叫getQuote()之後才用findInUniverse()查這檔股票資料的地方都能
  // 直接受益，不用自己再操心這個前置條件（見 ensureTwUniverseWarm() 的
  // 完整說明）。
  if (market === "TW") await ensureTwUniverseWarm();
  // GitHub Actions 排程：台股先向正式站轉抓即時價（quoteRelay.ts；排程機器自己抓 MIS 只拿得到 Yahoo 延遲價）
  if (market === "TW" && quoteRelayOrigin()) {
    const [relayed] = await relayTwQuotes([{ market, symbol }]);
    if (relayed) return relayed;
  }
  // 抓失敗的 null 只快取 QUOTE_DEGRADED_TTL_MS——2026-10-01 Opus 正式站複查抓到：原本用一般
  // cached()，上游偶發一次失敗（逾時／被斷線）的 null 會被當正常結果寫進記憶體＋共用 Redis
  // 存活整個 TTL（盤中 60 秒），關注清單前端 1.2 秒後的重試打到的就是這份 null，該檔必定顯示
  // 「資料暫缺」（例如興櫃 6610／7893、上櫃 8069 輪流中招）。跟 /api/indices 漏抓 TAIEX 同一類。
  // 不在官方股票清單裡的台股代號（打錯／爬蟲亂打 /stock/xxx）失敗是常態不是偶發，null 照舊
  // 快取完整 TTL，免得每秒都對三個交易所各試一次。
  const ttl = quoteTtlMs(market);
  const degradedTtl = market === "TW" && !resolveTwExchange(symbol) ? ttl : QUOTE_DEGRADED_TTL_MS;
  // 過期先回舊值、背景更新（swrPolicy.ts）：過期時先等背景重算 1.5 秒，來不及才回舊值。
  const quote = await cachedWithDegradedNullTtl(
    `quote:${market}:${symbol}`,
    ttl,
    degradedTtl,
    async () => {
      try {
        const q = await withinQuoteBudget(market === "TW" ? fetchTwQuote(symbol) : fetchUsQuote(symbol));
        if (q || market !== "TW") return q;
      } catch {
        if (market !== "TW") return null;
      }
      // 盤中證交所抓不到：先用不延遲的 Yahoo 奇摩股市即時報價，再不行才退回延遲 20 分鐘的備援
      if (getMarketStatus("TW") === "open") {
        const rt = (await fetchYahooTwRealtime([symbol])).get(symbol);
        if (rt) return rt;
      }
      return twDelayedFallback(symbol);
    },
    { ...liveSwrOptions(market), reconcile: keepNewerQuote }
  );
  return quote ? annotateQuoteFreshness(quote) : null;
}

/**
 * 單檔報價抓取的總時限。fetchWithTimeout 的逾時只算到「收到標頭」，之後讀內容（res.json()）
 * 卡住沒有上限，會一路等到 Vercel 強制結束（504）。2026-12-23 快取修正後，盤中超過寬限期的
 * 舊值改為當場重抓（cache.ts effectiveStaleUntil），卡住就變成使用者在等，所以補這道總時限：
 * 超過就當抓不到（null＝資料暫缺，降級 TTL 1 秒後重試）。9 秒涵蓋 MIS 單次 4 秒＋舊快照重試。
 */
export const QUOTE_LOAD_BUDGET_MS = 9_000;
async function withinQuoteBudget(p: Promise<Quote>): Promise<Quote | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), QUOTE_LOAD_BUDGET_MS)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** 單檔報價抓失敗時 null 的快取時間：要短於關注清單前端的重試間隔（1.2 秒，見
 *  WatchlistSection），重試才會真的重抓；同時仍擋住同一瞬間大量請求重複打上游。 */
const QUOTE_DEGRADED_TTL_MS = 1_000;

// A single call here is a full ~370KB HTML page fetch (see
// yahooTwMarketDepth.ts) — genuinely heavier than a normal quote request, so
// this gets a longer TTL than QUOTE_TTL_MS's 20s to avoid re-paying that
// cost on every quick re-render of a stock page someone is actively
// watching. 60s still means "內外盤" catches up within a minute of a real
// swing in buy/sell-side pressure, which is what this figure is for.
const MARKET_DEPTH_TTL_MS = 60_000;

/**
 * TW only（內外盤）— 見 yahooTwMarketDepth.ts 的完整說明：這份資料只有
 * Yahoo 台灣在地化網頁有，且只能整頁抓取，所以只適合這種「使用者正在看
 * 這一檔股票」的單次查詢，故意沒有比照 getChips() 做成「整個市場一次回傳
 * 再查表」的批次模式（那份資料源本身就不支援批次查詢）。抓不到時回傳
 * null，不是抓取失敗就丟錯，個股頁面顯示「資料暫缺」即可。
 */
export async function getMarketDepth(symbolInput: string, marketHint?: Market): Promise<MarketDepth | null> {
  const symbol = normalizeSymbol(symbolInput);
  const market = marketHint ?? detectMarket(symbol);
  if (market !== "TW") return null;
  return cached(`market-depth:${symbol}`, MARKET_DEPTH_TTL_MS, () =>
    fetchYahooTwMarketDepth(symbol, resolveTwExchange(symbol))
  );
}
