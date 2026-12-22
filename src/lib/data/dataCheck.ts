import { after } from "next/server";
import { getQuote } from "./quote";
import { getYahooTwQuote } from "./yahooTwQuote";
import { getTwDailyBar } from "./twOffHoursQuote";
import { detectMarket, normalizeSymbol, resolveTwExchange } from "./symbols";
import { ensureTwUniverseWarm } from "./universe";
import { describeMismatches, judgeQuoteConsensus, type FieldVerdict, type SourceSnapshot } from "./consensus";
import { logDiscrepancies } from "./discrepancyLog";
import { redis } from "./kv";
import { measureFreshness, type Freshness } from "./freshness";
import type { Quote } from "./types";

/**
 * 一檔台股的多方比對（唯一入口；/api/agent/data-check、AI 參考資料的背景比對都呼叫這一個）：
 * 官方即時（getQuote，跟網站同一份快取）＋官方盤後日行情（整包快取，1 小時）＋Yahoo（每檔 60 秒快取）
 * → consensus.ts 判斷 → 不一致寫差異紀錄（discrepancyLog.ts）。
 * 請求量：官方即時與日行情都走既有快取，多方比對不會讓證交所／櫃買請求量暴增；Yahoo 是額外的第二來源。
 */

export interface DataCheckResult {
  symbol: string;
  market: "TW" | "US";
  exchange?: string;
  checkedAt: string;
  verdicts: FieldVerdict[];
  summary: string;
  /** 各來源資料時間 vs 現在（即時性量測，見 freshness.ts）。 */
  freshness: Freshness[];
  note?: string;
}

const EXCHANGE_LABEL: Record<string, string> = { TWSE: "證交所 MIS", TPEx: "櫃買 MIS", Emerging: "櫃買興櫃" };
const DAILY_LABEL: Record<string, string> = { TWSE: "證交所盤後日行情", TPEx: "櫃買盤後日行情" };
/** 最近一次比對結果的暫存（AI 參考資料只讀它，不現場比對）。 */
export const LAST_CHECK_KEY_PREFIX = "data:check:last:v1:";
const LAST_CHECK_TTL_SEC = 15 * 60;

function officialSnapshot(q: Quote, exchange: string | undefined): SourceSnapshot {
  return {
    source: "official-live",
    label: EXCHANGE_LABEL[exchange ?? ""] ?? "官方即時",
    tradeDate: q.tradeDate,
    asOf: q.tradeTime,
    values: { price: q.price, change: q.change, prevClose: q.prevClose, volume: q.volume },
  };
}

export async function checkSymbolData(symbolInput: string, now: Date = new Date()): Promise<DataCheckResult> {
  const symbol = normalizeSymbol(symbolInput);
  const market = detectMarket(symbol);
  const checkedAt = now.toISOString();
  if (market !== "TW") {
    return { symbol, market, checkedAt, verdicts: [], summary: "目前只比對台股（美股只有 Yahoo 一個來源）", freshness: [] };
  }
  await ensureTwUniverseWarm();
  const exchange = resolveTwExchange(symbol);
  const listed = exchange === "TWSE" || exchange === "TPEx" ? exchange : undefined;
  const [quote, yahoo, bar] = await Promise.all([
    getQuote(symbol, "TW").catch(() => null),
    getYahooTwQuote(symbol, exchange).catch(() => null),
    listed ? getTwDailyBar(symbol, listed).catch(() => undefined) : Promise.resolve(undefined),
  ]);

  const snapshots: SourceSnapshot[] = [];
  if (quote) snapshots.push(officialSnapshot(quote, exchange));
  if (bar && listed) {
    // 日行情是「某一天收盤後」的官方數字：跟今天的即時報價同一天就比現價／漲跌／量／昨收；
    // 是前一個交易日（盤中常見）就只拿它的收盤去比今天的昨收。
    const sameDay = quote?.tradeDate === bar.date;
    snapshots.push({
      source: "official-daily",
      label: DAILY_LABEL[listed],
      tradeDate: sameDay ? bar.date : quote?.tradeDate,
      values: sameDay
        ? { price: bar.close, change: Math.round((bar.close - bar.prevClose) * 100) / 100, prevClose: bar.prevClose, volume: bar.volume }
        : quote?.tradeDate && bar.date < quote.tradeDate
          ? { prevClose: bar.close }
          : {},
    });
  }
  if (yahoo) {
    snapshots.push({
      source: "yahoo",
      label: "Yahoo",
      tradeDate: yahoo.tradeDate,
      asOf: yahoo.asOf,
      values: { price: yahoo.price, change: yahoo.change, prevClose: yahoo.prevClose, volume: yahoo.volume },
    });
  }

  const verdicts = judgeQuoteConsensus(snapshots);
  const mismatch = describeMismatches(verdicts);
  const summary = !quote
    ? "官方報價目前抓不到（網站顯示「資料暫缺」），無法比對"
    : mismatch
      ? `⚠️ 不一致：${mismatch}`
      : `一致或無法比對的欄位：${verdicts.map((v) => `${v.field}=${v.status}`).join("、")}`;
  const freshness = measureFreshness(
    [
      quote && { source: "official-live", label: EXCHANGE_LABEL[exchange ?? ""] ?? "官方即時", dataTime: quote.tradeTime, fetchedAt: quote.updatedAt },
      yahoo && { source: "yahoo", label: "Yahoo", dataTime: yahoo.asOf },
    ].filter(Boolean) as Parameters<typeof measureFreshness>[0],
    now
  );

  await logDiscrepancies(symbol, verdicts, now).catch(() => 0);
  if (redis) {
    void redis.set(`${LAST_CHECK_KEY_PREFIX}${symbol}`, { at: checkedAt, mismatch }, { ex: LAST_CHECK_TTL_SEC }).catch(() => {});
  }
  return {
    symbol,
    market,
    exchange,
    checkedAt,
    verdicts,
    summary,
    freshness,
    note: "採信順序：官方即時＞官方盤後日行情＞Yahoo；網站與 AI 顯示的一律是官方值。Yahoo 台股有延遲，資料時間相差超過 3 分鐘的即時欄位不比對。",
  };
}

/**
 * AI 參考資料用：最近 15 分鐘內比對過且「不一致」時回一行說明，否則空字串（只讀暫存，不現場比對）。
 * 背景比對由 scheduleDataCheck() 觸發，讓下一次問同一檔時有結果。
 */
export async function recentMismatchNote(symbol: string): Promise<string> {
  if (!redis) return "";
  try {
    const v = await redis.get<{ at?: string; mismatch?: string }>(`${LAST_CHECK_KEY_PREFIX}${normalizeSymbol(symbol)}`);
    return v?.mismatch ? `【資料比對】多個來源數字不一致：${v.mismatch}。回答一律以官方數字為準，不要引用其他來源的數字。` : "";
  } catch {
    return "";
  }
}

const scheduledAt = new Map<string, number>();
/** 同一檔在同一個執行個體 5 分鐘內只背景比對一次（AI 問答一直問同一檔時不重複打 Yahoo）。 */
const SCHEDULE_GAP_MS = 5 * 60_000;

/** 回應送出後背景比對一次（AI 參考資料用；fail open、不影響回應）。 */
export function scheduleDataCheck(symbol: string): void {
  const now = Date.now();
  if ((scheduledAt.get(symbol) ?? 0) > now - SCHEDULE_GAP_MS) return;
  scheduledAt.set(symbol, now);
  if (scheduledAt.size > 500) for (const [k, t] of scheduledAt) if (t < now - SCHEDULE_GAP_MS) scheduledAt.delete(k);
  const task = async () => {
    await checkSymbolData(symbol).catch(() => undefined);
  };
  try {
    after(task);
  } catch {
    // 不在請求內（評測、腳本）：不背景比對，免得多打上游。
  }
}
