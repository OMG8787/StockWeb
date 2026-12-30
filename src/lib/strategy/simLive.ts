import { getChart } from "@/lib/data/chart";
import { withFreshLiveData } from "@/lib/data/livePollContext";
import { liveQuoteOnly } from "@/lib/data/quote";
import { getQuotesBatch } from "@/lib/data/quoteBatch";
import type { Candle } from "@/lib/data/types";
import { taipeiNow } from "@/lib/auth/accounts";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { getMarketStatus } from "@/lib/marketStatus";
import { BENCH_SYMBOL, benchBase, benchRangeFor } from "./benchNav";
import { returnPctOf, valueSim } from "./simValue";
import type { SimView } from "./store";

/**
 * 模擬倉的盤中即時估值（FB3721c721，2026-12-29：持股漲 2.68%，列表仍顯示 -0.02%，因為 equity／returnPct 是最後一次寫回的值）。
 * 只加欄位、不改收盤口徑：Sims.Equity／ReturnPct 與每日淨值（SimNav）照舊只在執行／收盤結算時寫入，這裡算的值不寫回任何地方。
 * - equityLive＝現金＋Σ持股股數×最新非延遲報價（valueSim，跟明細頁同一支）；抓不到報價或報價延遲的持股以成本估，代號列在 costBasedSymbols
 * - 0050 盤中報酬：以模擬倉建立時的 0050 基準價（benchBase，跟明細 vs0050 同一支）對 0050 最新報價
 * 報價走 getQuotesBatch（上市一次 MIS 批次請求，本身有短效快取），列表頁所有模擬倉共用一次呼叫。
 */
export interface SimLiveValue {
  equityLive: number;
  returnPctLive: number;
  /** 估值時間（台北 YYYY-MM-DD HH:mm:ss） */
  asOf: string;
  /** true＝台股盤中（即時估值）；false＝非盤中，以最新收盤或最後成交價估 */
  intraday: boolean;
  /** 以成本估值的持股（報價抓不到或只有延遲報價） */
  costBasedSymbols: string[];
  bench0050Live: { price: number; basePrice: number; baseDay: string; returnPct: number } | null;
  /** returnPctLive − 0050 盤中報酬（百分點） */
  excessVs0050Live: number | null;
  /**
   * 估值用的報價組成（FBba4bc6）：today＝今天的即時報價檔數、previous＝報價日期不是今天（今天還沒成交，用最後成交價）、
   * cost＝抓不到或只有延遲價、以成本估的檔數
   */
  priceMix: { today: number; previous: number; cost: number };
  /** true＝估值混用了不同日期的價格或成本（priceMix.previous 或 cost > 0） */
  mixedDates: boolean;
  /** true＝盤中且有持股不是今天的即時價（列表層級提醒：數字可能落後） */
  dataStale: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 純函式：給定報價表（key＝market:symbol）與 0050 日K／最新價，算一個模擬倉的即時估值 */
export function liveValueOf(
  sim: Pick<SimView, "cash" | "initialCash" | "positions" | "createdAt">,
  prices: Map<string, number>,
  bench: { candles: Candle[]; price: number | null },
  asOf: string,
  intraday: boolean,
  priceAt: Map<string, string> = new Map(),
): SimLiveValue {
  const v = valueSim(sim, (k) => prices.get(k));
  const today = asOf.slice(0, 10);
  const priceMix = { today: 0, previous: 0, cost: 0 };
  for (const r of v.rows) {
    if (r.price == null) priceMix.cost++;
    else {
      const at = priceAt.get(`${r.market}:${r.symbol}`);
      if (at && taipeiDayKey(new Date(at)) !== today) priceMix.previous++;
      else priceMix.today++;
    }
  }
  const mixedDates = priceMix.previous > 0 || priceMix.cost > 0;
  const returnPctLive = round2(returnPctOf(v.equity, sim.initialCash));
  const day = asOf.slice(0, 10);
  const base = bench.price ? benchBase(bench.candles, sim.createdAt, day) : null;
  const bench0050Live = base && bench.price ? { price: bench.price, basePrice: base.price, baseDay: base.day, returnPct: round2((bench.price / base.price - 1) * 100) } : null;
  return {
    equityLive: Math.round(v.equity),
    returnPctLive,
    asOf,
    intraday,
    costBasedSymbols: v.rows.filter((r) => r.price == null).map((r) => r.symbol),
    bench0050Live,
    excessVs0050Live: bench0050Live ? round2(returnPctLive - bench0050Live.returnPct) : null,
    priceMix,
    mixedDates,
    dataStale: intraday && mixedDates,
  };
}

/** 估值用的現價表（key＝market:symbol）：只用非延遲報價，抓不到的代號不在表裡（呼叫端以成本估）。 */
export async function livePrices(list: Array<{ market: "TW" | "US"; symbol: string }>): Promise<Map<string, number>> {
  return (await livePricesWithTime(list)).prices;
}

/** 同 livePrices，另附每檔報價時間（priceAt，key 同上，值＝報價的 tradeTime ISO；沒有就不放）。每日布告欄用來標資料時間。 */
export async function livePricesWithTime(
  list: Array<{ market: "TW" | "US"; symbol: string }>,
  opts: { allowDelayed?: boolean } = {},
): Promise<{ prices: Map<string, number>; priceAt: Map<string, string>; delayed: Set<string> }> {
  const quotes = await withFreshLiveData(() => getQuotesBatch(list)).catch(() => list.map(() => null));
  const prices = new Map<string, number>();
  const priceAt = new Map<string, string>();
  const delayed = new Set<string>();
  list.forEach((k, i) => {
    const raw = quotes[i];
    const q = liveQuoteOnly(raw) ?? (opts.allowDelayed && raw?.tradeDateIsToday !== false ? raw : null);
    if (q && q.price > 0) {
      const key = `${k.market}:${k.symbol}`;
      prices.set(key, q.price);
      if (q.tradeTime) priceAt.set(key, q.tradeTime);
      if (q !== liveQuoteOnly(raw)) delayed.add(key);
    }
  });
  return { prices, priceAt, delayed };
}

/** 一次估好多個模擬倉（列表頁）：所有持股與 0050 一次批次抓報價 */
export async function simLiveValues(sims: SimView[]): Promise<Map<string, SimLiveValue>> {
  const keys = new Map<string, { market: "TW" | "US"; symbol: string }>();
  for (const s of sims) for (const p of s.positions) keys.set(`${p.market}:${p.symbol}`, { market: p.market, symbol: p.symbol });
  keys.set(`TW:${BENCH_SYMBOL}`, { market: "TW", symbol: BENCH_SYMBOL });
  const [{ prices, priceAt }, chart] = await Promise.all([
    livePricesWithTime([...keys.values()]),
    getChart(BENCH_SYMBOL, benchRangeFor(sims.map((s) => s.createdAt.slice(0, 10)).filter((d) => /^\d{4}-/.test(d)).sort()[0] ?? taipeiDayKey(), taipeiDayKey())).catch(() => null),
  ]);
  const asOf = taipeiNow();
  const intraday = getMarketStatus("TW") === "open";
  const candles = (chart?.candles ?? []).filter((c) => !c.live && c.time <= taipeiDayKey());
  const bench = { candles, price: prices.get(`TW:${BENCH_SYMBOL}`) ?? null };
  return new Map(sims.map((s) => [s.id, liveValueOf(s, prices, bench, asOf, intraday, priceAt)]));
}

/** 列表／明細 API 用：模擬倉資料加上即時估值欄位（估值失敗時不帶，不影響原本欄位） */
export async function withLiveValues<T extends SimView>(sims: T[]): Promise<Array<T & Partial<SimLiveValue>>> {
  const live = await simLiveValues(sims).catch(() => new Map<string, SimLiveValue>());
  return sims.map((s) => ({ ...s, ...(live.get(s.id) ?? {}) }));
}
