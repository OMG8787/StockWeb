import { randomUUID } from "node:crypto";
import { withFreshLiveData } from "@/lib/data/livePollContext";
import { getChartLive } from "@/lib/data/chartLive";
import { overlayLiveCandle } from "@/lib/data/liveCandle";
import { liveQuoteOnly } from "@/lib/data/quote";
import { getQuotesBatch } from "@/lib/data/quoteBatch";
import type { Quote } from "@/lib/data/types";
import { detectMarket, getChart, getEarnings, getFundamentals, getIndices, getQuote, normalizeSymbol } from "@/lib/data";
import { getTwChipsHistory, type TwChipsDay } from "@/lib/data/chipsHistory";
import { getMajorHoldingsBatch } from "@/lib/data/majorHolders";
import { getPerPercentile } from "@/lib/data/valuationHistory";
import { getOrderBook } from "@/lib/data/orderBook";
import { ensureTwUniverseWarm, findInUniverse } from "@/lib/data/universe";
import { getMarketDashboard } from "@/lib/indicators/market";
import { getStockGauges } from "@/lib/indicators/stock";
import type { Gauge } from "@/lib/indicators/types";
import { getStockRating, type StockRatingResult } from "@/lib/ai/stockRating";
import { ratingConfidence } from "@/lib/ai/siteRating";
import { taipeiNow } from "@/lib/auth/accounts";
import { getMarketStatus } from "@/lib/marketStatus";
import { currentSimPhase, lastCheckMinute, mergeContinuousSummary, minuteOfHm, slotLabel, SIM_RECHECK_GAP_MIN, taipeiMinuteOfDay, type SimCheck, type SimCheckSlotId } from "./simSlots";
import { withStrategySimLock } from "./simLock";
import { twClosedReason } from "@/lib/marketStatus";
import { getStore } from "@/lib/auth/store";
import { INDICATOR_TYPE_MAP, type EvalContext, type IndicatorNeed, type RatingDetail } from "./indicatorCatalog";
import {
  applyBuy,
  applySell,
  evaluateStrategy,
  runSimDay,
  simEquity,
  SimTradeError,
  type Candidate,
  type SimState,
  type StrategyConfig,
  type UserIndicator,
} from "./engine";
import { getSimFresh, listIndicators, listStrategies, persistSimResult, prefetchStrategyTables, StrategyError, strategyIndicatorIds, type SimView } from "./store";

/**
 * 模擬倉的 I/O：準備判斷所需的資料（日K、法人、基本面、月營收、本站評等）、執行策略、寫回試算表。
 * 交易價一律用「當天收盤價」，所以自動交易排在收盤、法人資料公布後（vercel.json 的 cron）執行。
 */

/**
 * 日K要抓多久：6 個月（約 125 根）夠多數指標用（RSI／KD／MACD／20 日線…），只有用到超過 100 天的
 * 均線或區間才抓 1 年。上市日K一個月一個請求，6 個月 7 個、1 年 13 個，冷快取時差很多。
 */
type CandleRange = "6m" | "1y";
const LONG_LOOKBACK_DAYS = 100;
// 跟網站其他批次抓日K的地方一樣保守：每檔本身就會並行抓多個月份，檔數再並行太多會被證交所限流
const CONCURRENCY = 2;
const CHIPS_DAYS = 20;
/** 一次執行最多花多少時間抓資料（Vercel 上限 300 秒，要留時間判斷與寫回試算表） */
const FETCH_BUDGET_MS = 200_000;
/** 盤中批次預抓報價最多等多久；超過就照舊逐檔抓（預抓仍在背景完成、寫進同一個 DataCache） */
const QUOTE_PRIME_BUDGET_MS = 15_000;
/**
 * 名單裡實際判斷到（有當天日K）的比例低於這個值：先重抓一次缺的；仍不到就暫停新買進（賣出與停損停利照常），
 * 執行說明寫明跳過的檔數與代號（Muse 12/24 註明不可靠、12/28 要求不可照樣買進）。
 */
export const MIN_BUY_COVERAGE_RATIO = 0.5;

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

export interface Target {
  symbol: string;
  market: "TW" | "US";
  name: string;
}

/** 一次執行內共用的資料快取（排程一次跑很多模擬倉時，同一檔股票只抓一次） */
export class DataCache {
  private ctx = new Map<string, Promise<EvalContext | null>>();
  private range: CandleRange = "6m";
  /** live＝盤中用即時價補今天這根日K（即時提醒、策略疊圖用；自動交易用收盤，不開） */
  /** 快照編號（台北 HHMMSS＋4 碼）：checkLog 記這個，同一份快照的多倉紀錄 id 相同 */
  readonly id = `${new Date(Date.now() + 8 * 3600_000).toISOString().slice(11, 19).replace(/:/g, "")}-${randomUUID().slice(0, 4)}`;
  constructor(private needs: Set<IndicatorNeed>, private live = false) {}

  addNeeds(needs: Iterable<IndicatorNeed>, range: CandleRange = "6m") {
    for (const n of needs) this.needs.add(n);
    if (range === "1y") this.range = "1y";
  }

  /** 盤中模式先批次抓好的報價（key＝market:symbol）；沒有的才由 getChartLive 各自抓單檔 */
  private quotes = new Map<string, Quote | null>();

  /**
   * 盤中模式：一次批次抓齊這些股票的即時報價（上市一個 MIS 請求，getQuotesBatch），之後 get() 直接用，
   * 不再每檔各打一次單檔報價（Muse 12/24 回報盤中檢查 30 檔只掃到 7 檔、手動執行逾時）。收盤模式不用報價，直接略過。
   */
  async primeQuotes(targets: Target[]): Promise<void> {
    if (!this.live) return;
    const todo = targets.filter((t) => !this.quotes.has(`${t.market}:${t.symbol}`));
    if (todo.length === 0) return;
    // 過期報價同步等重抓（6 秒）再判斷，不拿 SWR 先回的舊值（FB8ae9fd：舊值抓取超過 150 秒被標 stale，整檔當成沒有今日日K）
    const res = await withFreshLiveData(() => getQuotesBatch(todo.map((t) => ({ market: t.market, symbol: t.symbol })))).catch(() => todo.map(() => null));
    todo.forEach((t, i) => {
      const q = res[i];
      if (q) this.quotes.set(`${t.market}:${t.symbol}`, q); // 抓不到的不記，留給 getChartLive 單檔再試
    });
  }

  private retried = new Set<string>();

  /** 丟掉這幾檔的快取（含批次報價），下次 get() 重抓；每檔在一次執行內最多重抓一次。回傳這次可以重抓的。 */
  forgetForRetry(targets: Target[]): Target[] {
    const todo = targets.filter((t) => !this.retried.has(`${t.market}:${t.symbol}`));
    for (const t of todo) {
      const id = `${t.market}:${t.symbol}`;
      this.retried.add(id);
      this.quotes.delete(id);
      for (const k of this.ctx.keys()) if (k.startsWith(`${id}:`)) this.ctx.delete(k);
    }
    return todo;
  }

  /**
   * 診斷用：這檔沒有當天日K是哪一段失敗，分三類（FB18150143）：延遲報價（只有延遲備援或報價逾時未更新）、
   * 抓取失敗（日K或即時報價抓不到）、停牌／無成交（報價正常但今天沒有成交）；time＝該檔報價時間（台北 HH:MM:SS）。
   */
  missingReason(t: Target, ctx: EvalContext | null): { kind: string; time: string | null } {
    const q = this.quotes.get(`${t.market}:${t.symbol}`) as (Quote & { delayedSource?: string; stale?: boolean }) | undefined;
    const time = q?.tradeTime ? taipeiHmsOf(q.tradeTime) : null;
    if (!ctx) return { kind: "抓取失敗（日K）", time };
    if (!q) return { kind: "抓取失敗（即時報價抓不到）", time: null };
    if (q.delayedSource || q.stale) return { kind: "延遲報價", time };
    return { kind: "停牌／無成交", time };
  }

  /** 快照裡這檔的報價（不管是否延遲／逾時；持股以最後可用價檢查停損用） */
  rawQuote(t: Target): Quote | undefined {
    return this.quotes.get(`${t.market}:${t.symbol}`) ?? undefined;
  }

  /** 這份快照的報價來源統計＋編號（寫進 checkLog.snapshot） */
  snapshotInfo(total: number): { id: string; lastQuoteAt: string | null; sources: Record<string, number> } {
    const sources: Record<string, number> = { mis: 0, yahooTw: 0, delayed: 0, stale: 0, missing: 0 };
    for (const q of this.quotes.values()) {
      if (!q) continue;
      if (q.delayedSource) sources.delayed++;
      else if (q.stale) sources.stale++;
      else if (q.realtimeSource === "yahoo-tw") sources.yahooTw++;
      else sources.mis++;
    }
    sources.missing = Math.max(0, total - (sources.mis + sources.yahooTw + sources.delayed + sources.stale));
    return { id: this.id, lastQuoteAt: this.quoteStatus().lastQuoteAt, sources };
  }

  /** 這份快照的報價狀態：最後報價時間（台北 HH:MM:SS）、是否偏舊（批次報價有一半以上是延遲備援或逾時未更新；完全沒抓到報價時由覆蓋率說明，不另標） */
  quoteStatus(): { lastQuoteAt: string | null; stale: boolean; quotes: number } {
    const qs = [...this.quotes.values()].filter((q): q is Quote => !!q);
    const times = qs.map((q) => q.tradeTime).filter((x): x is string => !!x).sort();
    const delayed = qs.filter((q) => (q as { delayedSource?: string }).delayedSource || (q as { stale?: boolean }).stale).length;
    return { lastQuoteAt: times.length ? taipeiHmsOf(times.at(-1)!) : null, stale: qs.length > 0 && delayed * 2 >= qs.length, quotes: qs.length };
  }

  get(t: Target): Promise<EvalContext | null> {
    const key = `${t.market}:${t.symbol}:${this.range}:${this.live ? "live" : "close"}:${[...this.needs].sort().join(",")}`;
    let p = this.ctx.get(key);
    if (!p) {
      p = buildContext(t, this.needs, this.range, this.live, this.quotes.get(`${t.market}:${t.symbol}`)).catch(() => null);
      this.ctx.set(key, p);
    }
    return p;
  }
}

const taipeiHmsOf = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + 8 * 3600_000).toISOString().slice(11, 19) : iso.slice(11, 19);
};

/**
 * 盤中多倉共用的短效快照（FB18150143：同一分鐘九倉各自 new DataCache、逐倉重抓今日日K與報價，覆蓋率 5%→95%→0%）。
 * 同一個伺服器實例內 SHARED_SNAPSHOT_MS 內的盤中執行（自動檢查與手動 run）共用同一份報價與今日日K，同一輪看到同一份資料；
 * 不同實例之間由 getQuote／getChart 本身的快取（cache.ts）共用。
 */
const SHARED_SNAPSHOT_MS = 150_000;
let sharedSnapshot: { cache: DataCache; at: number } | null = null;
export function sharedIntradayCache(now = Date.now()): DataCache {
  if (!sharedSnapshot || now - sharedSnapshot.at > SHARED_SNAPSHOT_MS) sharedSnapshot = { cache: new DataCache(new Set(), true), at: now };
  return sharedSnapshot.cache;
}
/** 測試用 */
export function resetSharedIntradayCacheForTests(): void {
  sharedSnapshot = null;
}

/** 本站評等結果 → 策略條件用的組成（「AI 策略」拆解條件、見 indicatorCatalog.ts 的 rating_* 指標） */
export function ratingDetailOf(r: StockRatingResult): RatingDetail {
  return {
    facets: r.facets.map((f) => ({ name: f.name, verdict: f.verdict })),
    supportCount: r.rating.supportCount,
    againstCount: r.rating.againstCount,
    brokeDown: !!r.framework && !r.framework.zone,
    zoneLow: r.rating.zone?.low ?? null,
    zoneHigh: r.rating.zone?.high ?? null,
    price: r.price,
    holdingCode: r.rating.holdingCode,
    confidence: ratingConfidence(r.rating)?.level ?? null,
  };
}

async function buildContext(t: Target, needs: Set<IndicatorNeed>, range: CandleRange, live = false, quote?: Quote | null): Promise<EvalContext | null> {
  const chart = live ? await withFreshLiveData(() => getChartLive(t.symbol, range, t.market, quote ? { quote } : {})) : await getChart(t.symbol, range, t.market);
  // 自動交易只用官方收盤日K；即時模式保留盤中補上的今天這根
  const candles = (chart?.candles ?? []).filter((c) => live || !c.live);
  if (candles.length === 0) return null;
  const ctx: EvalContext = { symbol: t.symbol, market: t.market, candles };
  await loadContextExtras(ctx, t, needs, live);
  return ctx;
}

/**
 * 日K以外的資料（基本面、財報、五檔、本站評等、法人逐日）依需要補進 ctx——模擬倉／提醒／疊圖（buildContext）與智能清單共用同一份，
 * 不要各寫一份。ctx.candles 要先放好（法人逐日用它的日期）。
 */
export async function loadContextExtras(ctx: EvalContext, t: Target, needs: Set<IndicatorNeed>, live: boolean): Promise<void> {
  const candles = ctx.candles;
  const jobs: Promise<unknown>[] = [];
  if (needs.has("fundamentals")) jobs.push(getFundamentals(t.symbol, t.market).then((f) => (ctx.fundamentals = f)).catch(() => null));
  if (needs.has("earnings")) jobs.push(getEarnings(t.symbol, t.market).then((e) => (ctx.earnings = e)).catch(() => null));
  // 五檔只在盤中即時判斷時抓（收盤後的快照不是當沖要看的東西）
  if (needs.has("orderbook") && live && t.market === "TW") jobs.push(getOrderBook(t.symbol).then((b) => (ctx.orderBook = b)).catch(() => null));
  if (needs.has("rating"))
    jobs.push(
      getStockRating(t.symbol, t.market)
        .then((r) => {
          ctx.ratingCode = r?.rating.code ?? null;
          ctx.ratingDetail = r ? ratingDetailOf(r) : null;
        })
        .catch(() => null),
    );
  if (needs.has("chips") && t.market === "TW") {
    jobs.push(
      (async () => {
        await ensureTwUniverseWarm();
        const ex = findInUniverse(t.symbol, "TW")?.exchange;
        if (ex !== "TWSE" && ex !== "TPEx") return;
        const dates = candles.slice(-CHIPS_DAYS).map((c) => c.time);
        ctx.chipsDays = (await getTwChipsHistory(t.symbol, ex === "TPEx" ? "TPEX" : "TWSE", dates, 20_000)) as TwChipsDay[];
      })().catch(() => null),
    );
  }
  if (needs.has("majorHolders") && t.market === "TW")
    jobs.push(getMajorHoldingsBatch([t.symbol]).then((m) => (ctx.majorHolding = m.get(t.symbol) ?? null)).catch(() => (ctx.majorHolding = null)));
  if (needs.has("valuation") && t.market === "TW") jobs.push(getPerPercentile(t.symbol).then((v) => (ctx.perPercentile = v)).catch(() => (ctx.perPercentile = null)));
  // 儀表分數：只能從 getMarketDashboard()／getStockGauges() 兩個唯一入口取（它們自己有快取，同一次執行內所有股票共用同一份市場儀表）
  if (needs.has("marketGauge")) jobs.push(getMarketDashboard().then((d) => (ctx.marketGauges = gaugeScores(d.gauges))).catch(() => (ctx.marketGauges = null)));
  if (needs.has("stockGauge")) jobs.push(getStockGauges(t.symbol, t.market).then((g) => (ctx.stockGauges = g ? gaugeScores(g.gauges) : null)).catch(() => (ctx.stockGauges = null)));
  await Promise.all(jobs);
}

/** 儀表 → { key: 分數 }（分數暫缺為 null）。策略條件 market_gauge／stock_gauge 讀這份 */
export function gaugeScores(gauges: Gauge[]): Record<string, number | null> {
  return Object.fromEntries(gauges.map((g) => [g.key, g.score]));
}

/** 策略用到的參數裡最長的天數（均線、區間、N 日…）超過 100 天才需要 1 年日K */
export type { CandleRange };
export function rangeFor(cfg: StrategyConfig, indicators: UserIndicator[]): CandleRange {
  const ids = new Set(strategyIndicatorIds(cfg));
  let longest = 0;
  for (const i of indicators) {
    if (!ids.has(i.id)) continue;
    for (const k of ["period", "long", "mid", "short", "days"]) {
      const v = Number(i.params[k]);
      if (Number.isFinite(v)) longest = Math.max(longest, v);
    }
  }
  return longest > LONG_LOOKBACK_DAYS ? "1y" : "6m";
}

export function needsOf(cfg: StrategyConfig, indicators: UserIndicator[]): Set<IndicatorNeed> {
  const ids = new Set(strategyIndicatorIds(cfg));
  const out = new Set<IndicatorNeed>(["candles"]);
  for (const i of indicators) if (ids.has(i.id)) INDICATOR_TYPE_MAP.get(i.typeId)?.needs.forEach((n) => out.add(n));
  return out;
}

/**
 * 模擬倉的股票範圍（可複選）：每個來源各自產生名單再合併；「依策略選股」展開成策略本身的篩選。
 * 單一來源失敗（例如成交量歷史還沒累積）不影響其他來源，失敗原因寫進執行紀錄。
 */
async function simTargets(sim: SimView, cfg: StrategyConfig): Promise<{ targets: Target[]; errors: string[]; emptyNotes: string[]; fallbacks: string[] }> {
  if (sim.sources.length === 0) return { targets: [], errors: [], emptyNotes: ["模擬倉沒有設定股票範圍"], fallbacks: [] };
  const { runSources } = await import("./screen");
  const r = await runSources(sim.sources, sim.sourceMode, sim.userId, {
    strategySources: cfg.screens.length ? { sources: cfg.screens, mode: cfg.screenMode } : null,
  });
  return {
    targets: r.items.map((s) => ({ symbol: s.symbol, market: s.market, name: s.name })),
    errors: r.errors.map((e) => `${r.labels[e.index]}：${e.message}`),
    emptyNotes: r.emptyNotes.map((e) => `${r.labels[e.index]}：${e.message}`),
    fallbacks: (r.fallbacks ?? []).map((e) => `${r.labels[e.index]}：${e.message}`),
  };
}

/** 執行說明裡列代號用：最多 8 檔，多的寫「等 N 檔」 */
const codeList = (list: Target[]) => list.slice(0, 8).map((t) => t.symbol).join("、") + (list.length > 8 ? ` 等 ${list.length} 檔` : "");

/** 名單為空時用來判斷「最新交易日」的代表股（只看日期，不參與判斷） */
const DAY_PROBE: Target = { symbol: "0050", market: "TW", name: "元大台灣50" };

/** 股票清單冷啟動可能要十幾秒：查名稱最多等 3 秒，查不到就先用代號（不影響判斷與交易） */
export async function warmUniverseBriefly(): Promise<void> {
  await Promise.race([ensureTwUniverseWarm().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
}

export function taipeiToday(): string {
  return taipeiNow().slice(0, 10);
}

async function taiexClose(): Promise<number | null> {
  const idx = await getIndices().catch(() => []);
  return idx.find((i) => i.symbol === "TAIEX")?.price ?? null;
}

export type SimRunMode = "close" | "intraday" | "settle" | "preopen";

export interface RunResult {
  simId: string;
  ran: boolean;
  note: string;
  trades: number;
  /** 這次執行的編號（交易紀錄 RunId 相同）與時點 */
  runId?: string;
  slot?: SimCheckSlotId;
  /** 盤中：報價快照狀態（stale＝報價可能不是即時，買進價可能非即時價）與最後報價時間（台北 HH:MM:SS） */
  stale?: boolean;
  lastQuoteAt?: string | null;
  /** 盤中這次用的報價快照（編號、最後報價時間、各來源檔數），同 checkLog.snapshot */
  snapshot?: SimCheck["snapshot"];
  /** 名單掃描覆蓋率：有當天日K／名單檔數 */
  coverage?: { scanned: number; total: number };
}

/**
 * 依策略跑一次模擬倉，以「最新一個有收盤資料的交易日」為準（平日 16:40 排程＝當天；
 * 晚上或假日手動執行＝最近一個交易日）。同一個交易日只會執行一次，不會重複交易。
 */
export async function runSim(
  sim: SimView,
  opts: { cache?: DataCache; deadline?: number; mode?: SimRunMode; slot?: SimCheckSlotId; runId?: string } = {},
): Promise<RunResult> {
  // 模式：close＝收盤價判斷並交易（預設）；intraday＝盤中用即時價判斷並交易、記檢查紀錄；settle＝只結算淨值不交易
  // （盤中型模擬倉的收盤結算）；preopen＝盤前 08:30 用前一日收盤列出今日觀察名單、不成交。手動執行見 manualRunMode()。
  const mode: SimRunMode = opts.mode ?? manualRunMode(sim);
  const today = taipeiToday();
  const runId = opts.runId ?? newRunId();
  const slot: SimCheckSlotId = opts.slot ?? (mode === "preopen" ? "0830" : "manual");
  const stamp = { runId, slot };
  const deadline = opts.deadline ?? Date.now() + FETCH_BUDGET_MS;
  await prefetchStrategyTables(sim.userId);
  const [strategies, indicators] = await Promise.all([listStrategies(sim.userId), listIndicators(sim.userId)]);
  const strategy = strategies.find((s) => s.id === sim.strategyId);
  if (!strategy) throw new StrategyError("模擬倉沒有設定策略，或策略已被刪除");

  const cfg = strategy.config;
  const cache = opts.cache ?? new DataCache(new Set(), mode === "intraday");
  cache.addNeeds(needsOf(cfg, indicators), rangeFor(cfg, indicators));

  const { targets: universe, errors: sourceErrors, emptyNotes, fallbacks: sourceFallbacks } = await simTargets(sim, cfg);
  const heldTargets: Target[] = sim.positions.map((p) => ({ symbol: p.symbol, market: p.market, name: p.name }));
  const all = new Map<string, Target>();
  for (const t of [...heldTargets, ...universe]) all.set(`${t.market}:${t.symbol}`, t);

  // 名單為空又沒有持股：照實寫原因（例如今日建議因大盤跌破 60 日線暫停、報價表抓不到），
  // 不再誤報「抓不到日K」；盤中記一筆 scanned=0 的檢查紀錄、收盤標記今天已執行（Muse 12/24 12:00 回報）
  if (all.size === 0) {
    const why = [...sourceErrors.map((e) => `名單來源失敗：${e}`), ...emptyNotes].join("；") || "名單來源沒有選出股票";
    if (mode === "intraday" || mode === "preopen") {
      const note = `${today} ${checkLabel(mode, slot)}：股票名單為空，這次不交易（${why}）`;
      const checkLog = [...sim.checkLog, { day: today, slot, at: taipeiNow().slice(11, 16), scanned: 0, buys: 0, sells: 0, trades: [], note, runId } satisfies SimCheck];
      await persistSimResult(sim, { cash: sim.cash, positions: sim.positions, equity: sim.cash }, [], { day: today, checkLog, runNote: note, ...stamp });
      return { simId: sim.id, ran: true, note, trades: 0, ...stamp, coverage: { scanned: 0, total: 0 } };
    }
    const probe = await cache.get(DAY_PROBE).catch(() => null);
    const day = probe?.candles.at(-1)?.time;
    if (!day) return finish(sim, `股票名單為空，這次不交易（${why}）`, today, false);
    if (sim.lastRunDay >= day) return { simId: sim.id, ran: false, note: `最新交易日 ${day} 已經執行過，等下一個交易日收盤後再執行`, trades: 0 };
    const note = `${day} ${mode === "settle" ? "收盤結算（不交易）" : "收盤"}：股票名單為空，這次不交易（${why}）`;
    await persistSimResult(sim, { cash: sim.cash, positions: sim.positions, equity: sim.cash }, [], { day, runNote: note, markRun: true, indexClose: await taiexClose(), ...stamp });
    return { simId: sim.id, ran: true, note, trades: 0, ...stamp };
  }

  // 盤中：先一次批次抓齊報價（不再每檔單抓），再逐檔組日K
  if (mode === "intraday") await Promise.race([cache.primeQuotes([...all.values()]), new Promise((r) => setTimeout(r, QUOTE_PRIME_BUDGET_MS))]);
  // 持股優先抓（要判斷停損停利）；時間到就不再抓新的，用已經抓到的判斷
  let skipped = 0;
  const contexts = await mapLimit([...all.values()], CONCURRENCY, async (t) => {
    if (Date.now() > deadline) {
      skipped++;
      return { t, ctx: null };
    }
    return { t, ctx: await cache.get(t) };
  });
  // 以多數股票的最後一根日K日期判斷「今天的收盤資料出來了沒」
  const lastDays = contexts.map((c) => c.ctx?.candles[c.ctx.candles.length - 1]?.time).filter((x): x is string => !!x);
  const quoteInfo = () => (mode === "intraday" ? { ...cache.quoteStatus(), snapshot: cache.snapshotInfo(all.size) } : null);
  if (lastDays.length === 0) {
    const why = [...sourceErrors.map((e) => `名單來源失敗：${e}`), ...emptyNotes].join("；");
    const msg = `${all.size} 檔都抓不到日K，這次不交易（${codeList([...all.values()])}）${why ? `；${why}` : ""}`;
    if (mode === "intraday" || mode === "preopen") return recordNoData(sim, mode, slot, runId, today, msg, all.size, quoteInfo());
    return finish(sim, msg, today, false);
  }
  // 盤中檢查：日期一律是台北今天，只用「有今天即時K」的股票判斷；沒有今天這根（即時價抓不到）就不拿昨天收盤價成交
  const day = mode === "intraday" ? today : lastDays.sort().at(-1)!;
  // 有持股時不在這裡結束：往下走，買進會因覆蓋率 0% 暫停，持股改用最後可用的今天報價檢查停損（FB18150143 退回）
  if (mode === "intraday" && !lastDays.includes(today) && heldTargets.length === 0) {
    const probe = [...all.values()].find((t) => t.market === "TW");
    const q = probe ? await getQuote(probe.symbol, "TW").then((x) => `${probe.symbol} 報價時間 ${x?.tradeTime ? taipeiHmsOf(x.tradeTime) : "無"}、量 ${x?.volume ?? "無"}${x?.stale ? "（報價逾時未更新）" : ""}`).catch((e) => `${probe.symbol} 報價失敗：${(e as Error).message}`) : "沒有台股";
    const reasons = missingSummary(cache, [...all.values()].map((t) => ({ t, ctx: contexts.find((c) => c.t === t)?.ctx ?? null })));
    // FB18150143：以前這種情況不記檢查紀錄，九倉比較會誤判為策略不買——現在也記一筆 scanned=0
    return recordNoData(sim, mode, slot, runId, today, `${all.size} 檔都抓不到今天的即時K，這次不交易（資料問題，不是策略沒訊號；下一輪再試）${reasons ? `；缺資料原因：${reasons}` : ""}。診斷：${q}`, all.size, quoteInfo());
  }
  if ((mode === "close" || mode === "settle") && sim.lastRunDay >= day) return { simId: sim.id, ran: false, note: `最新交易日 ${day} 已經執行過，等下一個交易日收盤後再執行`, trades: 0 };

  // 覆蓋率不足：暫停買進之前，缺當天日K的先重抓一次
  const hasDay = (ctx: EvalContext | null) => ctx?.candles[ctx.candles.length - 1]?.time === day;
  const universeKeys = new Set(universe.map((t) => `${t.market}:${t.symbol}`));
  const covered = () => contexts.filter((c) => universeKeys.has(`${c.t.market}:${c.t.symbol}`) && hasDay(c.ctx)).length;
  const lowCoverage = () => universeKeys.size > 0 && covered() / universeKeys.size < MIN_BUY_COVERAGE_RATIO;
  if (mode !== "settle" && mode !== "preopen" && lowCoverage() && Date.now() < deadline) {
    const retry = cache.forgetForRetry(contexts.filter((c) => !hasDay(c.ctx)).map((c) => c.t));
    if (mode === "intraday") await Promise.race([cache.primeQuotes(retry), new Promise((r) => setTimeout(r, QUOTE_PRIME_BUDGET_MS))]);
    const again = new Set(retry);
    await mapLimit(contexts.filter((c) => again.has(c.t)), CONCURRENCY, async (c) => {
      if (Date.now() <= deadline) c.ctx = (await cache.get(c.t)) ?? c.ctx;
    });
  }
  const blockBuys = mode !== "settle" && mode !== "preopen" && lowCoverage();

  const decisions = new Map<string, Candidate>();
  for (const { t, ctx } of contexts) {
    if (!ctx) continue;
    const lastCandle = ctx.candles[ctx.candles.length - 1];
    if (lastCandle.time !== day) continue; // 這檔今天沒有成交（停牌等）
    decisions.set(`${t.market}:${t.symbol}`, {
      symbol: t.symbol, market: t.market, name: t.name, price: lastCandle.close, decision: evaluateStrategy(cfg, indicators, ctx),
    });
  }
  const held = new Map([...decisions].filter(([k]) => sim.positions.some((p) => `${p.market}:${p.symbol}` === k)));
  // 盤中持股沒有即時K（證交所中斷、只有延遲或逾時報價）：用最後可用的今天報價檢查停損停利與賣出條件，note 標明價格來源與時間
  // （FB18150143 退回：13:00 報價中斷時趨勢／突破倉持股停損整天沒檢查）。只用來判斷持股，不拿來買進。
  const fallbackHeld: string[] = [];
  if (mode === "intraday") {
    for (const t of heldTargets) {
      const k = `${t.market}:${t.symbol}`;
      if (held.has(k)) continue;
      const ctx = contexts.find((c) => c.t.market === t.market && c.t.symbol === t.symbol)?.ctx;
      const q = cache.rawQuote(t) ?? (await getQuote(t.symbol, t.market).catch(() => null)) ?? undefined;
      if (!ctx || !q || q.tradeDate !== today) continue;
      const candles = overlayLiveCandle(ctx.candles, q, { marketOpen: true });
      const last = candles[candles.length - 1];
      if (last?.time !== today) continue;
      held.set(k, { symbol: t.symbol, market: t.market, name: t.name, price: last.close, decision: evaluateStrategy(cfg, indicators, { ...ctx, candles }) });
      const src = q.delayedSource ? "延遲報價" : q.stale ? "逾時未更新的報價" : "報價";
      fallbackHeld.push(`${t.symbol}（${src} ${q.tradeTime ? taipeiHmsOf(q.tradeTime) : "時間不明"} @${last.close}）`);
    }
  }
  const candidates = universe.map((t) => decisions.get(`${t.market}:${t.symbol}`)).filter((c): c is Candidate => !!c);

  const state: SimState = { initialCash: sim.initialCash, cash: sim.cash, positions: sim.positions };
  // settle：盤中型模擬倉的收盤結算，只重算淨值、不交易（交易已在盤中檢查時點做過）
  const result = mode === "settle" ? { state, trades: [] as ReturnType<typeof runSimDay>["trades"] } : runSimDay(state, cfg, mode === "preopen" ? today : day, held, blockBuys ? [] : candidates);
  const prices = new Map([...decisions].map(([k, c]) => [k, c.price]));
  const equity = simEquity(result.state, prices);
  const buys = result.trades.filter((t) => t.side === "buy").length;
  const sells = result.trades.length - buys;
  const missingList = universe.filter((t) => !decisions.has(`${t.market}:${t.symbol}`));
  const missing = missingList.length;
  // 暫停買進時列出：判斷到且符合買進條件、但這次沒買的
  const holding = new Set(sim.positions.map((p) => `${p.market}:${p.symbol}`));
  const blockedSignals = blockBuys ? candidates.filter((c) => c.decision.buy && !holding.has(`${c.market}:${c.symbol}`)) : [];
  const heldMissing = heldTargets.filter((t) => !held.has(`${t.market}:${t.symbol}`));
  const label = checkLabel(mode, slot);
  const lowCoverageNote = () => {
    const detail = missingSummary(cache, contexts.filter(({ t, ctx }) => universeKeys.has(`${t.market}:${t.symbol}`) && !hasDay(ctx)));
    const head = `；掃描覆蓋率 ${Math.round((candidates.length / universe.length) * 100)}%，不到一半`;
    if (!blockBuys) return `${head}，這次結果不可靠`;
    return (
      `${head}，暫停新買進（賣出與停損停利照常檢查）；跳過買進：沒有資料 ${missing} 檔（${missingList.map((t) => t.symbol).join("、")}）` +
      (blockedSignals.length ? `、符合條件但未買 ${blockedSignals.length} 檔（${blockedSignals.map((c) => c.symbol).join("、")}）` : "") +
      (detail ? `；缺資料原因：${detail}` : "")
    );
  };
  const tradeLines = result.trades.slice(0, 6).map((t) => `${t.side === "buy" ? "買" : "賣"} ${t.name || t.symbol}(${t.symbol}) ${t.shares} 股 @ ${t.price}：${t.reason}`);
  const qs = quoteInfo();
  const summaryHead =
    mode === "preopen"
      ? `依 ${day} 收盤判斷（不成交，09:00 開盤後連續檢查以即時價確認才成交）：` +
        (result.trades.length
          ? [
              buys ? `今日觀察／預計買進 ${buys} 檔：${result.trades.filter((t) => t.side === "buy").map((t) => `${t.name || t.symbol}(${t.symbol})`).join("、")}` : "",
              sells ? `持股預計賣出 ${sells} 檔：${result.trades.filter((t) => t.side === "sell").map((t) => `${t.symbol}（${t.reason}）`).join("、")}` : "",
            ].filter(Boolean).join("；")
          : "目前沒有符合買賣條件的股票") + `；掃描 ${candidates.length} 檔`
      : `掃描 ${candidates.length} 檔，${result.trades.length ? `買進 ${buys} 筆、賣出 ${sells} 筆` : mode === "settle" ? "只結算淨值" : "沒有符合條件的交易"}`;
  const note =
    `${mode === "preopen" ? today : day} ${label}：${summaryHead}` +
    (missing > 0 ? `（${missing} 檔沒有 ${day} 的日K${skipped ? "，其中有時間不夠先略過的" : ""}：${codeList(missingList)}）` : "") +
    (universe.length > 0 && candidates.length / universe.length < MIN_BUY_COVERAGE_RATIO ? lowCoverageNote() : "") +
    (fallbackHeld.length ? `；持股 ${fallbackHeld.join("、")}沒有即時K，改用最後可用的今天報價檢查停損停利與賣出條件` : "") +
    (heldMissing.length
      ? `；注意：持股 ${heldMissing.map((t) => t.symbol).join("、")} 沒有 ${day} 的日K，這次沒有檢查停損停利與賣出條件`
      : "") +
    (sourceErrors.length ? `；名單來源失敗：${sourceErrors.join("；")}` : "") +
    (emptyNotes.length ? `；${emptyNotes.join("；")}` : "") +
    (sourceFallbacks.length ? `；名單來源備援：${sourceFallbacks.join("；")}` : "") +
    (qs?.stale ? `；報價可能不是即時（最後報價 ${qs.lastQuoteAt ?? "無"}），成交價以當時抓到的價格為準` : "");
  const common = { simId: sim.id, ran: true, note, ...stamp, coverage: { scanned: candidates.length, total: universe.length }, ...(qs ? { stale: qs.stale, lastQuoteAt: qs.lastQuoteAt, snapshot: cache.snapshotInfo(all.size) } : {}) };
  const at = taipeiNow().slice(11, 16);
  const entry: SimCheck = { day: today, slot, at, scanned: candidates.length, buys, sells, trades: tradeLines, note, runId, ...(mode === "intraday" ? { snapshot: cache.snapshotInfo(all.size) } : {}) };

  if (mode === "preopen") {
    // 盤前：只記觀察名單，不成交、不動持股現金
    await persistSimResult(sim, { cash: sim.cash, positions: sim.positions, equity: sim.equity }, [], { day: today, checkLog: [...sim.checkLog, entry], runNote: note, ...stamp });
    return { ...common, trades: 0 };
  }
  if (mode === "intraday") {
    // 連續檢查：有交易或異常（覆蓋率不足、持股缺資料、名單來源失敗、報價偏舊）才各記一筆；每次都併進當天摘要
    let checkLog: SimCheck[];
    if (slot === "cont") {
      const notable = result.trades.length > 0 || blockBuys || heldMissing.length > 0 || sourceErrors.length > 0 || sourceFallbacks.length > 0 || !!qs?.stale;
      checkLog = mergeContinuousSummary(notable ? [...sim.checkLog, entry] : sim.checkLog, today, at, candidates.length, notable);
    } else checkLog = [...sim.checkLog, entry]; // 重點時點與手動：每次都記一筆（含沒交易）
    await persistSimResult(
      sim,
      { cash: result.state.cash, positions: result.state.positions, equity },
      result.trades.map((t) => ({ ...t, day, pnl: t.pnl ?? null })),
      // 盤中檢查不標「今天已執行」、不寫當日淨值（收盤結算才寫），但把最近執行說明更新
      { day, checkLog, runNote: note, ...stamp },
    );
    return { ...common, trades: result.trades.length };
  }
  await persistSimResult(
    sim,
    { cash: result.state.cash, positions: result.state.positions, equity },
    result.trades.map((t) => ({ ...t, day, pnl: t.pnl ?? null })),
    { day, runNote: note, markRun: true, indexClose: await taiexClose(), ...stamp },
  );
  return { ...common, trades: result.trades.length };
}

export const newRunId = () => "RUN" + randomUUID().replace(/-/g, "").slice(0, 12);

/** 執行說明與檢查紀錄用的標題（盤前／重點時點／連續檢查／手動／收盤） */
function checkLabel(mode: SimRunMode, slot: SimCheckSlotId): string {
  if (mode === "settle") return "收盤結算（不交易）";
  if (mode === "close") return "收盤";
  if (mode === "preopen") return `盤前檢查${slot === "manual" ? "（手動）" : " 08:30"}`;
  if (slot === "manual") return "盤中檢查（手動）";
  if (slot === "cont") return "盤中連續檢查";
  return `盤中檢查 ${slotLabel(slot)}`;
}

/** 缺當天日K的原因分類統計：「延遲報價 19 檔（最後報價 11:41:14）、抓取失敗（日K） 1 檔」 */
function missingSummary(cache: DataCache, rows: Array<{ t: Target; ctx: EvalContext | null }>): string {
  const groups = new Map<string, { n: number; time: string | null }>();
  for (const { t, ctx } of rows) {
    const r = cache.missingReason(t, ctx);
    const g = groups.get(r.kind) ?? { n: 0, time: null };
    g.n++;
    if (r.time && (!g.time || r.time > g.time)) g.time = r.time;
    groups.set(r.kind, g);
  }
  return [...groups].map(([kind, g]) => `${kind} ${g.n} 檔${g.time ? `（最後報價 ${g.time}）` : ""}`).join("、");
}

/** 盤中／盤前完全沒有可判斷資料：照樣記一筆 scanned=0 的檢查紀錄（FB18150143），持股現金不動 */
async function recordNoData(
  sim: SimView,
  mode: SimRunMode,
  slot: SimCheckSlotId,
  runId: string,
  today: string,
  msg: string,
  total: number,
  qs: { lastQuoteAt: string | null; stale: boolean; snapshot?: SimCheck["snapshot"] } | null,
): Promise<RunResult> {
  const note = `${today} ${checkLabel(mode, slot)}：${msg}`;
  const at = taipeiNow().slice(11, 16);
  const entry: SimCheck = { day: today, slot, at, scanned: 0, buys: 0, sells: 0, trades: [], note, runId, ...(qs?.snapshot ? { snapshot: qs.snapshot } : {}) };
  const checkLog = slot === "cont" ? mergeContinuousSummary([...sim.checkLog, entry], today, at, 0, true) : [...sim.checkLog, entry];
  await persistSimResult(sim, { cash: sim.cash, positions: sim.positions, equity: sim.equity }, [], { day: today, checkLog, runNote: note, runId, slot });
  return { simId: sim.id, ran: false, note, trades: 0, runId, slot, coverage: { scanned: 0, total }, ...(qs ? { stale: qs.stale, lastQuoteAt: qs.lastQuoteAt, ...(qs.snapshot ? { snapshot: qs.snapshot } : {}) } : {}) };
}

/** 手動執行用哪個模式：盤中型模擬倉盤中＝intraday、盤前 08:30～08:59＝preopen（不成交）、其他時間＝settle；收盤型＝close */
export function manualRunMode(sim: Pick<SimView, "schedule">, now: Date = new Date()): SimRunMode {
  if (sim.schedule !== "intraday") return "close";
  if (getMarketStatus("TW", now) === "open") return "intraday";
  if (currentSimPhase(now) === "preopen" && !twClosedReason(now)) return "preopen";
  return "settle";
}

/**
 * 拿到模擬倉鎖、重新讀一次最新的模擬倉，再執行 fn（FBceffd94）。所有「會寫回模擬倉」的入口都要走這裡：
 * 手動 run、盤中自動檢查、收盤結算、手動下單。userId＝null 是排程（不限帳號）。
 * waitMs：前一個執行還沒做完時最多等多久（手動約 60 秒；自動檢查只等幾秒，拿不到就留給下一輪）。
 */
export async function withFreshSim<T>(simId: string, userId: string | null, holder: string, waitMs: number, fn: (sim: SimView) => Promise<T>): Promise<T> {
  return withStrategySimLock(simId, holder, async () => fn(await getSimFresh(userId, simId)), { waitMs });
}

/**
 * 手動 run（POST /api/strategy/sims/{id}/run）：鎖內重讀後執行；盤中與其他執行共用同一份短效快照。
 * 前一個執行（例如 13:00 自動檢查）還沒做完就等它做完，再以它寫回後的持股現金判斷（不會重複買同一檔）；等超過 waitMs 丟 SimBusyError（API 回 409）。
 * 前 SIM_RECHECK_GAP_MIN 分鐘內剛有檢查時照樣執行，但在說明前面加提醒。
 */
export async function runSimManual(userId: string, simId: string, opts: { waitMs?: number; deadline?: number; runId?: string } = {}): Promise<RunResult & { recentCheck?: string }> {
  return withFreshSim(simId, userId, "手動執行", opts.waitMs ?? 60_000, async (sim) => {
    const mode = manualRunMode(sim);
    const today = taipeiToday();
    const last = lastCheckMinute(sim.checkLog, today);
    const nowMin = taipeiMinuteOfDay();
    const recent = mode === "intraday" && last != null && nowMin - last < SIM_RECHECK_GAP_MIN ? sim.checkLog.filter((c) => c.day === today && minuteOfHm(c.at) === last).at(-1) : undefined;
    const res = await runSim(sim, { mode, slot: "manual", cache: mode === "intraday" ? sharedIntradayCache() : undefined, deadline: opts.deadline, runId: opts.runId });
    if (!recent) return res;
    const tip = `提醒：${recent.at} 剛做過${slotLabel(recent.slot)}檢查（不到 ${SIM_RECHECK_GAP_MIN} 分鐘），這次以那次寫回後的持股現金重新判斷`;
    return { ...res, recentCheck: tip, note: `${tip}。${res.note}` };
  });
}

/** 沒有交易：只記下這次沒交易的原因（不改 LastRunDay，資料出來後的下一次排程還會再跑） */
async function finish(sim: SimView, note: string, day: string, ran: boolean): Promise<RunResult> {
  await getStore().batch([{ op: "update", table: "Sims", key: sim.id, patch: { LastRunNote: `${day}：${note}` } }]).catch(() => {});
  return { simId: sim.id, ran, note, trades: 0 };
}

/** 手動下單：以最新報價（盤中為即時價）成交。 */
export async function manualTrade(
  sim: SimView,
  o: { side: "buy" | "sell"; symbol: string; market?: "TW" | "US"; shares: number },
): Promise<{ price: number; fee: number; pnl?: number; priceNote: string }> {
  const quote = await resolveTradePrice(o.symbol, o.market);
  const market = quote.market;
  const day = taipeiToday();
  const state: SimState = { initialCash: sim.initialCash, cash: sim.cash, positions: sim.positions };
  let r;
  try {
    r =
      o.side === "buy"
        ? applyBuy(state, { symbol: quote.symbol, market, name: quote.name, shares: o.shares, price: quote.price, day, reason: "手動下單", source: "manual" })
        : applySell(state, { symbol: quote.symbol, market, shares: o.shares, price: quote.price, reason: "手動下單", source: "manual" });
  } catch (err) {
    if (err instanceof SimTradeError) throw new StrategyError(err.message);
    throw err;
  }
  const prices = new Map([[`${market}:${quote.symbol}`, quote.price]]);
  await persistSimResult(sim, { cash: r.state.cash, positions: r.state.positions, equity: simEquity(r.state, prices) }, [{ ...r.trade, day, pnl: r.trade.pnl ?? null }], { day });
  return { price: quote.price, fee: r.trade.fee, pnl: r.trade.pnl, priceNote: quote.note };
}

/** 手動下單的成交價：先用即時報價；報價來源暫時不通時退回最近一個交易日的收盤價（並註明）。 */
async function resolveTradePrice(
  symbolRaw: string,
  marketHint?: "TW" | "US",
): Promise<{ symbol: string; market: "TW" | "US"; name: string; price: number; note: string }> {
  const quote = liveQuoteOnly(await getQuote(symbolRaw, marketHint).catch(() => null));
  if (quote && quote.price > 0) {
    return { symbol: quote.symbol, market: quote.market === "US" ? "US" : "TW", name: quote.name, price: quote.price, note: quote.tradeTime ? `最新報價（資料時間 ${quote.tradeTime}）` : "最新報價" };
  }
  const symbol = normalizeSymbol(symbolRaw);
  const market = marketHint ?? (detectMarket(symbol) === "US" ? "US" : "TW");
  const chart = await getChart(symbol, "1m", market).catch(() => null);
  const last = chart?.candles.filter((c) => !c.live).at(-1);
  if (!last) throw new StrategyError("抓不到這檔股票的報價（代號不存在，或資料來源暫時忙碌）");
  if (market === "TW") await warmUniverseBriefly();
  const name = (market === "TW" ? findInUniverse(symbol, "TW")?.name : undefined) ?? symbol;
  return { symbol, market, name, price: last.close, note: `即時報價暫時抓不到，以 ${last.time} 收盤價成交` };
}

/** 試算：用策略判斷單一股票（策略頁的「測試一檔」）。 */
export async function previewStrategy(userId: string, strategyId: string, target: { symbol: string; market?: "TW" | "US" }) {
  await prefetchStrategyTables(userId);
  const [strategies, indicators] = await Promise.all([listStrategies(userId), listIndicators(userId)]);
  const strategy = strategies.find((s) => s.id === strategyId);
  if (!strategy) throw new StrategyError("找不到這個策略", 404);
  // 只需要日K：股名從股票清單查，不依賴即時報價（報價伺服器限流時也能測）
  const symbol = normalizeSymbol(target.symbol);
  if (!symbol) throw new StrategyError("請輸入股票代號");
  const market = target.market ?? (detectMarket(symbol) === "US" ? "US" : "TW");
  if (market === "TW") await warmUniverseBriefly();
  const t: Target = { symbol, market, name: (market === "TW" ? findInUniverse(symbol, "TW")?.name : undefined) ?? symbol };
  // 盤中：用即時價補今天的日K並抓即時五檔（跟即時提醒、策略疊圖同一套 live 模式）；收盤後／休市：以最新收盤判斷，沒有五檔。
  const live = getMarketStatus(market) === "open";
  const cache = new DataCache(new Set(), live);
  cache.addNeeds(needsOf(strategy.config, indicators), rangeFor(strategy.config, indicators));
  const ctx = await cache.get(t);
  if (!ctx) throw new StrategyError(`抓不到 ${symbol} 的日K（代號不存在，或資料來源暫時忙碌，請稍後再試）`);
  return { symbol: t.symbol, name: t.name, lastDay: ctx.candles.at(-1)?.time ?? "", live, decision: evaluateStrategy(strategy.config, indicators, ctx) };
}
