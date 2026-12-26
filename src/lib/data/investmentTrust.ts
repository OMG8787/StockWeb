import { peekCached, writeCached } from "./cache";
import { MAX_HISTORY_DAYS } from "./chipsHistory";
import { expectedInstiDate, getRecentInstiTables } from "./institutionalRank";
import { dayDataTtl } from "./marketHistory";
import { getMarketQuoteMap } from "./marketQuoteMap";
import { getTwCompanyProfileMap } from "./twCompanyProfile";
import { ensureTwUniverseWarm, findInUniverse } from "./universe";
import { getTrailingAverageVolumeMap } from "./volumeHistory";
import { computeTrustStats, trustList, TRUST_LIST_LABEL, type TrustListKind, type TrustStat } from "@/lib/market/investmentTrust";

/**
 * 投信每日動向（上市＋上櫃）：每檔投信連買／連賣天數、近 5／20 日累計買賣超（張、估算金額）、占近期均量比、占股本比。
 * 計算在 lib/market/investmentTrust.ts（純函式）；這裡只負責取資料與快取。
 *
 * 省 Redis（2026-12 Upstash 免費額度超標）：
 * - 法人整包表跟法人雙榜共用同一份依日期快取（chipsHistory.ts），不另抓。
 * - 統計結果整份一個 key、key 含「預期最新法人資料日」，跨日自然換 key；資料齊全才用 dayDataTtl（收盤後 7 天），
 *   不齊（冷快取還在補、或最新一天還沒公布）只快取 10 分鐘。不進預熱排程，只在有人開頁面或打 API 時算。
 */

export const TRUST_FLOW_LIST_LIMIT = 30;
const PARTIAL_TTL_MS = 10 * 60_000;
const CACHE_VERSION = "v1";

export interface TrustFlowItem extends TrustStat {
  name: string;
}

export interface TrustFlow {
  /** 法人資料最新日 */
  dataDate: string | null;
  /** 計算用到的交易日數（最多 20） */
  historyDays: number;
  /** 資料不齊（補資料中） */
  partial: boolean;
  lists: Record<TrustListKind, TrustFlowItem[]>;
  listLabels: Record<TrustListKind, string>;
  note: string;
  /** 統計計算時間（估算金額用的現價是這個時間的報價） */
  computedAt: string;
}

interface CachedFlow {
  dataDate: string | null;
  historyDays: number;
  computedAt: string;
  stats: TrustFlowItem[];
}

export const TRUST_FLOW_NOTE =
  "投信買賣超為證交所／櫃買官方報表股數（1 張＝1000 股，投信合計、不分哪一家）；估算金額＝買賣超股數×計算當時現價；占量比＝買賣超÷（近期日均量×天數）；占股本比＝近 N 日買賣超÷已發行普通股數，取不到股數就不顯示。" +
  "僅供參考：回測（2022～2026）投信連買、大買、由賣轉買等訊號都沒有穩定贏過 0050，不能單獨拿來預測漲跌。";

async function loadFlow(): Promise<CachedFlow> {
  const expected = (await expectedInstiDate()) ?? "none";
  const key = `trust-flow:${expected}:${CACHE_VERSION}`;
  const hit = await peekCached<CachedFlow>(key).catch(() => undefined);
  if (hit) return hit;

  const tables = await getRecentInstiTables("all", MAX_HISTORY_DAYS);
  const [quotes, profiles, avgVolume] = await Promise.all([
    getMarketQuoteMap("TW").catch(() => new Map()),
    getTwCompanyProfileMap().catch(() => new Map()),
    getTrailingAverageVolumeMap("TW").catch(() => new Map<string, number>()),
    ensureTwUniverseWarm().catch(() => undefined),
  ]);
  const price = new Map<string, number>();
  for (const [code, q] of quotes) if (q?.price > 0) price.set(code, q.price);
  const shares = new Map<string, number>();
  for (const [code, p] of profiles) if (p?.sharesOutstanding) shares.set(code, p.sharesOutstanding);
  const stats = computeTrustStats(tables, { price, shares, avgVolume }).map((s) => ({
    ...s,
    name: findInUniverse(s.symbol, "TW")?.name ?? quotes.get(s.symbol)?.name ?? s.symbol,
  }));
  const flow: CachedFlow = { dataDate: tables[0]?.date ?? null, historyDays: tables.length, computedAt: new Date().toISOString(), stats };
  if (flow.dataDate) {
    const complete = flow.historyDays >= MAX_HISTORY_DAYS && flow.dataDate === expected;
    await writeCached(key, flow, complete ? dayDataTtl(flow.dataDate) : PARTIAL_TTL_MS).catch(() => undefined);
  }
  return flow;
}

/** 排行與名單（每種最多 limit 筆）。 */
export async function getTrustFlow(limit: number = TRUST_FLOW_LIST_LIMIT): Promise<TrustFlow> {
  const f = await loadFlow();
  const kinds = Object.keys(TRUST_LIST_LABEL) as TrustListKind[];
  const lists = Object.fromEntries(kinds.map((k) => [k, trustList(f.stats, k, limit) as TrustFlowItem[]])) as Record<TrustListKind, TrustFlowItem[]>;
  return {
    dataDate: f.dataDate,
    historyDays: f.historyDays,
    partial: f.historyDays < MAX_HISTORY_DAYS,
    lists,
    listLabels: TRUST_LIST_LABEL,
    note: TRUST_FLOW_NOTE,
    computedAt: f.computedAt,
  };
}

/** 單一檔的投信統計；近 20 日投信完全沒有進出時 stat＝null。 */
export async function getTrustFlowForSymbol(symbol: string): Promise<{ dataDate: string | null; historyDays: number; stat: TrustFlowItem | null; note: string }> {
  const f = await loadFlow();
  return { dataDate: f.dataDate, historyDays: f.historyDays, stat: f.stats.find((s) => s.symbol === symbol) ?? null, note: TRUST_FLOW_NOTE };
}
