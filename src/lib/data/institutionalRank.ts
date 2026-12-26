import { cached, peekCached } from "./cache";
import { MAX_HISTORY_DAYS, getTwInstiDayTable, peekTwInstiDayTable, type TwHistoryExchange } from "./chipsHistory";
import { dayDataTtl, getTaiexDailyCloses } from "./marketHistory";
import { getMarketQuoteMap } from "./marketQuoteMap";
import { ensureTwUniverseWarm, findInUniverse } from "./universe";
import {
  INSTI_INVESTOR_LABEL,
  rankInstitutional,
  type InstiDayTable,
  type InstiInvestor,
  type InstiRankRow,
  type InstiSide,
} from "@/lib/market/instiRank";

/**
 * 三大法人買賣超雙榜（外資／投信／自營商／合計 × 買超／賣超 × 單日／近 5 日，上市＋上櫃）。
 *
 * 資料：證交所 T86（不含權證）＋櫃買 insti/dailyTrade 的依日期整包表，跟個股籌碼歷史
 *（chipsHistory.ts getTwChipsHistory）共用同一份依日期快取，最多 MAX_HISTORY_DAYS（20）個交易日，
 * 用來算「連續買超／賣超天數」。交易日清單取加權指數日K的日期（真的有開盤的日子）。
 * - 今天 15:00 前法人報表還沒公布，不去抓今天；15:00 後今天抓不到也直接用前一個交易日。
 * - 冷快取時循序抓、未命中快取的請求之間間隔 FETCH_GAP_MS（證交所限流），單次呼叫最多 FETCH_BUDGET_MS，
 *   時間到就用已抓到的天數算（連續天數標「≥」、historyDays 會少於 20），下次呼叫接著補。
 * - 報表只有股數、沒有金額：金額欄是「買賣超股數 × 現價」的估算，畫面要標明。
 */

export type InstiRankExchange = "TWSE" | "TPEX" | "all";

const PUBLISH_HOUR = 15;
const FETCH_GAP_MS = 1200;
const FETCH_BUDGET_MS = 20_000;
const NOT_YET_PUBLISHED_TTL_MS = 10 * 60_000;
export const INSTI_RANK_LIMIT = 20;

export interface InstiRankItem {
  rank: number;
  symbol: string;
  name: string;
  exchange: "TWSE" | "TPEX";
  /** 期間合計買賣超（股／張） */
  netShares: number;
  netLots: number;
  /** 估算金額（元）＝買賣超股數 × 現價；沒有報價時不帶 */
  estValue?: number;
  price?: number;
  changePercent?: number;
  /** 正數＝連續買超天數、負數＝連續賣超天數 */
  streakDays: number;
  /** 連續天數延續到已載入的最舊一天（實際可能更長） */
  streakCapped: boolean;
}

export interface InstiRank {
  investor: InstiInvestor;
  investorLabel: string;
  side: InstiSide;
  days: number;
  exchange: InstiRankExchange;
  /** 期間（舊→新）的交易日 */
  periodDates: string[];
  /** 法人資料最新日 */
  dataDate: string | null;
  /** 算連續天數用到的交易日數（最多 20） */
  historyDays: number;
  partial: boolean;
  items: InstiRankItem[];
  note: string;
  generatedAt: string;
}

function taipeiNow(): { today: string; hour: number } {
  const now = new Date(Date.now() + 8 * 60 * 60_000);
  return { today: now.toISOString().slice(0, 10), hour: now.getUTCHours() };
}

function exchangesFor(exchange: InstiRankExchange): TwHistoryExchange[] {
  return exchange === "all" ? ["TWSE", "TPEX"] : [exchange];
}

/** 依日期載入法人表（新到舊、連續交易日）。今天抓不到就略過今天；其餘某天缺就截斷在那天。 */
/** 候選交易日（新到舊）：今天 15:00 前不含今天。 */
async function candidateDates(): Promise<string[]> {
  const closes = await getTaiexDailyCloses();
  const { today, hour } = taipeiNow();
  return closes
    .map((c) => c.date)
    .filter((d) => d < today || (d === today && hour >= PUBLISH_HOUR))
    .reverse()
    .slice(0, MAX_HISTORY_DAYS + 1);
}

async function loadTables(
  dates: string[],
  exchange: InstiRankExchange,
  maxTables: number = MAX_HISTORY_DAYS
): Promise<{ tables: InstiDayTable[]; partial: boolean; codesByExchange: Map<string, "TWSE" | "TPEX"> }> {
  const started = Date.now();
  let networkCalls = 0;
  let partial = false;
  const tables: InstiDayTable[] = [];
  const codesByExchange = new Map<string, "TWSE" | "TPEX">();

  for (let i = 0; i < dates.length && tables.length < maxTables; i++) {
    const compact = dates[i].replace(/-/g, "");
    const rows: Record<string, [number, number, number]> = {};
    let ok = true;
    for (const ex of exchangesFor(exchange)) {
      let table = await peekTwInstiDayTable(ex, compact);
      if (!table) {
        if (Date.now() - started > FETCH_BUDGET_MS) {
          partial = true;
          ok = false;
          break;
        }
        if (networkCalls > 0) await new Promise((r) => setTimeout(r, FETCH_GAP_MS));
        networkCalls++;
        table = await getTwInstiDayTable(ex, compact).catch(() => undefined);
      }
      if (!table) {
        ok = false;
        break;
      }
      for (const [code, row] of Object.entries(table)) {
        rows[code] = row;
        if (!codesByExchange.has(code)) codesByExchange.set(code, ex);
      }
    }
    if (!ok) {
      // 最新那天（今天或剛收盤）還沒公布：略過它繼續往前；其餘缺天＝截斷
      if (tables.length === 0 && i === 0 && !partial) continue;
      if (!partial) partial = tables.length < maxTables;
      break;
    }
    tables.push({ date: dates[i], rows });
  }
  return { tables, partial, codesByExchange };
}

/** 預期的最新法人資料日（今天 15:00 前＝前一交易日）；快取 key 用，跟雙榜同一套判斷（投信動向 investmentTrust.ts 共用）。 */
export async function expectedInstiDate(): Promise<string | null> {
  return (await candidateDates().catch(() => [] as string[]))[0] ?? null;
}

/** 最近 days 個交易日的法人整包表（新到舊），跟雙榜同一份來源與快取；類股資金統整、投信動向用。 */
export async function getRecentInstiTables(exchange: InstiRankExchange, days: number): Promise<InstiDayTable[]> {
  const { tables } = await loadTables(await candidateDates(), exchange, days);
  return tables;
}

interface CachedRank {
  dataDate: string | null;
  periodDates: string[];
  historyDays: number;
  partial: boolean;
  rows: Array<InstiRankRow & { exchange: "TWSE" | "TPEX" }>;
}

async function computeRank(dates: string[], investor: InstiInvestor, side: InstiSide, days: number, exchange: InstiRankExchange): Promise<CachedRank> {
  const { tables, partial, codesByExchange } = await loadTables(dates, exchange);
  const rows = rankInstitutional(tables, investor, side, days, INSTI_RANK_LIMIT).map((r) => ({
    ...r,
    exchange: codesByExchange.get(r.symbol) ?? "TWSE",
  }));
  return {
    dataDate: tables[0]?.date ?? null,
    periodDates: tables.slice(0, days).map((t) => t.date).reverse(),
    historyDays: tables.length,
    partial,
    rows,
  };
}

export async function getInstitutionalRank(
  investor: InstiInvestor,
  side: InstiSide,
  days: 1 | 5,
  exchange: InstiRankExchange
): Promise<InstiRank> {
  // 結果依「預期的最新交易日」快取；只有 20 天都齊的結果才寫快取，不完整的下次再補。
  // 預期最新日還沒公布（拿到的是前一天）→ 只快取 10 分鐘，之後再試；資料日是今天 → 1 小時（證交所當天可能修正）；更早 → 7 天。
  const dates = await candidateDates().catch(() => [] as string[]);
  const expected = dates[0] ?? "none";
  const key = `insti-rank:${investor}:${side}:${days}:${exchange}:${expected}:v1`;
  let base = await peekCached<CachedRank>(key).catch(() => undefined);
  if (!base) {
    base = await computeRank(dates, investor, side, days, exchange);
    if (!base.partial && base.dataDate) {
      const ttl = base.dataDate === expected ? dayDataTtl(base.dataDate) : NOT_YET_PUBLISHED_TTL_MS;
      const value = base;
      await cached(key, ttl, async () => value).catch(() => undefined);
    }
  }

  await ensureTwUniverseWarm();
  const quotes = await getMarketQuoteMap("TW").catch(() => new Map());
  const items: InstiRankItem[] = base.rows.map((r, i) => {
    const q = quotes.get(r.symbol);
    const price = q && q.price > 0 ? q.price : undefined;
    return {
      rank: i + 1,
      symbol: r.symbol,
      name: findInUniverse(r.symbol, "TW")?.name ?? q?.name ?? r.symbol,
      exchange: r.exchange,
      netShares: r.netShares,
      netLots: Math.round(r.netShares / 1000),
      estValue: price != null ? Math.round(r.netShares * price) : undefined,
      price,
      changePercent: q ? Math.round(q.changePercent * 100) / 100 : undefined,
      streakDays: r.streak.days,
      streakCapped: r.streak.capped,
    };
  });
  return {
    investor,
    investorLabel: INSTI_INVESTOR_LABEL[investor],
    side,
    days,
    exchange,
    periodDates: base.periodDates,
    dataDate: base.dataDate,
    historyDays: base.historyDays,
    partial: base.partial,
    items,
    note: "買賣超為證交所／櫃買官方報表股數（1 張＝1000 股）；金額＝買賣超股數×現價的估算，報表本身沒有金額；現價與漲跌幅為最新報價（盤中即時）。外資含外資自營商。",
    generatedAt: new Date().toISOString(),
  };
}
