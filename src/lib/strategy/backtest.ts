import type { Candle } from "@/lib/data/types";
import { INDICATOR_TYPE_MAP } from "./indicatorCatalog";
import { isTwEtfCode, lockedLimit } from "./twPriceLimit";
import { evaluateStrategy, runSimDay, type Candidate, type SimState, type SimTradeInput, type StrategyConfig, type UserIndicator } from "./engine";

/**
 * 策略回測（2026-10-15 使用者：「開一個模擬，用策略回顧之前的功能，看能回顧多少，拉到 1-3 年前查看是否照策略會賺」）。純計算、有測試。
 *
 * 做法（不偷看未來）：
 *  - 第 t 天收盤後，只用「截到第 t 天」的日K判斷每一檔（跟模擬倉同一個 evaluateStrategy、同一套風控 runSimDay）；
 *  - 訂單在下一個交易日（t+1）以開盤價成交，手續費與證交稅照實扣；
 *  - 台股 t+1 開盤就鎖死漲停（開＝高＝低＝收且達漲停價）買不到、鎖死跌停賣不掉，當天不成交、隔天重新判斷（順延）；
 *  - 每天以收盤價計算淨值；對照組＝同期第一天開盤買進 0050 持有到最後（只計價格、不含股息）。
 * 限制（畫面要寫清楚）：籌碼、基本面、月營收、本站綜合評等、即時五檔沒有逐日歷史，回測時這些條件一律「資料不足」（不成立）；
 * 股票名單是使用者現在選的（倖存者偏差：已下市的股票不在裡面）。
 */

export interface BacktestSeries {
  symbol: string;
  market: "TW" | "US";
  name: string;
  /** 舊到新的日K（要含開始日之前的暖機資料） */
  candles: Candle[];
}

export interface BacktestTrade extends SimTradeInput {
  day: string;
}

export interface BacktestResult {
  start: string;
  end: string;
  tradingDays: number;
  initialCash: number;
  finalEquity: number;
  totalReturnPct: number;
  /** 年化報酬 % */
  cagrPct: number;
  maxDrawdownPct: number;
  benchReturnPct: number | null;
  /** 0050 對照的起訖：起＝回測首日（含）以後第一根的開盤；訖＝結束日（含）以前最後一根的收盤。沒有對照時 null */
  benchStartDay: string | null;
  benchStartOpen: number | null;
  benchEndDay: string | null;
  benchEndClose: number | null;
  /** 每個交易日的淨值與 0050 對照（都是相對起點的報酬 %） */
  curve: Array<{ day: string; pct: number; bench: number | null }>;
  trades: BacktestTrade[];
  stats: { buys: number; sells: number; wins: number; winRate: number | null; avgHoldDays: number | null; fees: number; /** 手續費＋證交稅佔初始資金 %（舊紀錄沒有） */ costPct?: number; realized: number };
  perStock: Array<{ symbol: string; name: string; sells: number; realized: number }>;
  /** 期末還持有的部位（以最後收盤計） */
  openPositions: Array<{ symbol: string; name: string; shares: number; avgCost: number; lastClose: number; pnlPct: number; buyDay: string }>;
  /** 這個策略裡沒有逐日歷史、回測時當成「資料不足」的參考指標名稱 */
  unsupported: string[];
  /** 抓不到或資料太短被略過的股票 */
  skipped: string[];
  /** 總報酬 − 同期 0050 報酬（百分點）；沒有 0050 對照時 null */
  excessReturnPct: number | null;
  /** 資訊比率＝每日超額報酬平均 ÷ 標準差 × √252（0050 缺的日子不計；樣本少於 2 或標準差 0 時 null） */
  informationRatio: number | null;
  /** 追蹤誤差＝每日超額報酬標準差 × √252（年化 %） */
  trackingErrorPct: number | null;
  /** 漲跌停鎖死而沒成交的訂單（只有台股） */
  limitBlocked: { buys: number; sells: number; events: Array<{ day: string; symbol: string; side: "buy" | "sell"; limit: "up" | "down" }> };
  /** 給 splitDay 時分成樣本內／樣本外兩段的統計；沒給（或切點落在區間外）就沒有 */
  segments?: BacktestSegment[];
}

export interface BacktestSegment {
  label: "樣本內" | "樣本外";
  start: string;
  end: string;
  tradingDays: number;
  /** 這一段的報酬（以這一段起點的淨值為基準） */
  returnPct: number;
  benchReturnPct: number | null;
  excessReturnPct: number | null;
  maxDrawdownPct: number;
  /** 這一段發生的成交筆數（買＋賣） */
  trades: number;
  sells: number;
  winRate: number | null;
  fees: number;
}

/**
 * 回測結果可不可以當成策略表現看（2026-12-23 Muse 回報 FB8bc532…：AI 策略・完整版回測回 0%、沒有警告，
 * 看起來像三年沒賺沒賠，其實是評等條件在歷史上永遠不成立、零交易）。
 */
export function backtestWarning(r: Pick<BacktestResult, "unsupported" | "stats" | "skipped">, symbolCount: number): { reliable: boolean; warning: string | null } {
  const notes: string[] = [];
  if (r.unsupported.length) {
    notes.push(
      r.stats.buys === 0
        ? `這個策略用到沒有逐日歷史的指標（${r.unsupported.join("、")}），回測期間這些條件一律不成立，所以一筆都沒買；0% 不代表策略表現，請改用模擬倉從今天往後跑`
        : `這個策略用到沒有逐日歷史的指標（${r.unsupported.join("、")}），回測時這些條件一律當作不成立，結果跟實際操作會有落差`,
    );
  } else if (r.stats.buys === 0) notes.push("回測期間一筆都沒有觸發買進：條件可能太嚴，0% 不代表策略表現");
  if (r.skipped.length && r.skipped.length >= symbolCount) notes.push("所有股票都抓不到歷史日K，結果無效");
  else if (r.skipped.length) notes.push(`略過 ${r.skipped.length} 檔抓不到歷史日K的股票：${r.skipped.join("、")}`);
  return { reliable: r.unsupported.length === 0 && r.stats.buys > 0 && r.skipped.length < symbolCount, warning: notes.length ? notes.join("；") : null };
}

/** 這個策略用到、但沒有逐日歷史的參考指標（籌碼、大戶持股、基本面、本益比百分位、月營收、本站評等、即時五檔） */
export function unsupportedIndicators(cfg: StrategyConfig, indicators: UserIndicator[]): string[] {
  const ids = new Set(cfg.mode === "score" ? Object.keys(cfg.weights) : [...cfg.buy.ids, ...cfg.sell.ids]);
  return indicators
    .filter((i) => ids.has(i.id))
    .filter((i) => (INDICATOR_TYPE_MAP.get(i.typeId)?.needs ?? []).some((n) => n !== "candles"))
    .map((i) => i.name);
}

export function maxDrawdown(values: number[]): number {
  let peak = -Infinity;
  let mdd = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    if (peak > 0) mdd = Math.min(mdd, (v / peak - 1) * 100);
  }
  return mdd;
}

const TRADING_DAYS_PER_YEAR = 252;

/**
 * 每日超額報酬（策略日報酬 − 0050 日報酬）的資訊比率與年化追蹤誤差。0050 當天或前一個交易日缺根的日子不計
 * （不拿填補的價格充數）。第一天用「起點資金」與「0050 首日開盤」當前一天基準，跟回測曲線同一個口徑。
 */
export function excessStats(
  curveEq: Array<{ day: string; equity: number }>,
  calendar: string[],
  initialCash: number,
  bench: Candle[] | null,
  benchStartOpen: number | null,
): { informationRatio: number | null; trackingErrorPct: number | null } {
  if (!bench || !benchStartOpen) return { informationRatio: null, trackingErrorPct: null };
  const closeOf = new Map(bench.map((c) => [c.time, c.close]));
  const ex: number[] = [];
  for (let t = 0; t < curveEq.length; t++) {
    const prevBench = t === 0 ? benchStartOpen : closeOf.get(calendar[t - 1]);
    const curBench = closeOf.get(calendar[t]);
    if (prevBench == null || curBench == null) continue;
    const prevEq = t === 0 ? initialCash : curveEq[t - 1].equity;
    ex.push(curveEq[t].equity / prevEq - curBench / prevBench);
  }
  return informationFromExcess(ex);
}

/** 每日超額報酬數列 → 資訊比率（平均÷樣本標準差×√252）與年化追蹤誤差 %；少於 2 筆或標準差為 0 回 null。 */
export function informationFromExcess(ex: number[]): { informationRatio: number | null; trackingErrorPct: number | null } {
  if (ex.length < 2) return { informationRatio: null, trackingErrorPct: null };
  const mean = ex.reduce((a, b) => a + b, 0) / ex.length;
  const sd = Math.sqrt(ex.reduce((a, b) => a + (b - mean) ** 2, 0) / (ex.length - 1));
  if (!(sd > 1e-12)) return { informationRatio: null, trackingErrorPct: sd === 0 ? 0 : null };
  const annual = sd * Math.sqrt(TRADING_DAYS_PER_YEAR);
  return { informationRatio: (mean * TRADING_DAYS_PER_YEAR) / annual, trackingErrorPct: annual * 100 };
}

/** 依切點分成樣本內（< splitDay）與樣本外（≥ splitDay）兩段；任一段沒有交易日就回 undefined（不分段）。 */
function buildSegments(
  splitDay: string,
  curveEq: Array<{ day: string; equity: number }>,
  trades: BacktestTrade[],
  initialCash: number,
  benchPct: (day: string) => number | null,
): BacktestSegment[] | undefined {
  const cut = curveEq.findIndex((c) => c.day >= splitDay);
  if (cut <= 0) return undefined; // 全部都在切點之後（沒有樣本內）或全部在之前（cut＝-1，沒有樣本外）
  const mk = (label: BacktestSegment["label"], from: number, to: number): BacktestSegment => {
    const pts = curveEq.slice(from, to);
    const baseEq = from === 0 ? initialCash : curveEq[from - 1].equity;
    const endEq = pts[pts.length - 1].equity;
    const baseBench = from === 0 ? 0 : benchPct(curveEq[from - 1].day);
    const endBench = benchPct(pts[pts.length - 1].day);
    const benchRet = baseBench == null || endBench == null ? null : ((1 + endBench / 100) / (1 + baseBench / 100) - 1) * 100;
    const returnPct = (endEq / baseEq - 1) * 100;
    const days = new Set(pts.map((p) => p.day));
    const tr = trades.filter((t) => days.has(t.day));
    const sells = tr.filter((t) => t.side === "sell");
    const wins = sells.filter((t) => (t.pnl ?? 0) > 0).length;
    return {
      label,
      start: pts[0].day,
      end: pts[pts.length - 1].day,
      tradingDays: pts.length,
      returnPct,
      benchReturnPct: benchRet,
      excessReturnPct: benchRet == null ? null : returnPct - benchRet,
      maxDrawdownPct: maxDrawdown([baseEq, ...pts.map((p) => p.equity)]),
      trades: tr.length,
      sells: sells.length,
      winRate: sells.length ? (wins / sells.length) * 100 : null,
      fees: tr.reduce((a, t) => a + t.fee, 0),
    };
  };
  return [mk("樣本內", 0, cut), mk("樣本外", cut, curveEq.length)];
}

export interface BacktestInput {
  cfg: StrategyConfig;
  indicators: UserIndicator[];
  series: BacktestSeries[];
  bench: Candle[] | null;
  startDay: string;
  initialCash: number;
  /** 樣本內／樣本外切點（YYYY-MM-DD）：此日（含）以後算樣本外。不給就不分段 */
  splitDay?: string;
}

const shiftYears = (day: string, years: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
};

/**
 * 回測期間的唯一算法（策略自動歷年回測與手動回測共用，相同股票、年數、結束日才會得到相同結果）：
 * 結束日＝指定的 endDay 與 0050 最後一根日K取較早者；超過結束日的日K全部截掉（0050 偶爾慢一天，
 * 不截的話策略算到今天、0050 只算到昨天，兩邊期間不同，2026-12-24 小奧回報 FBaa81f5…）；起點＝結束日往前推 years 年。
 * 美股的日期本來就落後台北，有美股且沒指定 endDay 時不依 0050 截。
 * 抓不到任何日K回 null。
 */
export function backtestWindow(series: BacktestSeries[], bench: Candle[] | null, years: number, endDay?: string) {
  const benchLast = bench?.at(-1)?.time;
  const dataLastDay = [benchLast, ...series.map((s) => s.candles.at(-1)?.time)].filter((d): d is string => !!d).sort().at(-1);
  if (!dataLastDay) return null;
  const caps = [endDay, series.every((s) => s.market === "TW") || endDay ? benchLast : undefined].filter((d): d is string => !!d);
  const cap = caps.sort()[0] ?? dataLastDay;
  const clip = (c: Candle[]) => c.filter((x) => x.time <= cap);
  const clipped = series.map((s) => ({ ...s, candles: clip(s.candles) }));
  const clippedBench = bench ? clip(bench) : null;
  const end = clippedBench?.at(-1)?.time ?? clipped.map((s) => s.candles.at(-1)?.time).filter((d): d is string => !!d).sort().at(-1);
  if (!end) return null;
  return { series: clipped, bench: clippedBench, startDay: shiftYears(end, -years), end, dataLastDay };
}

export function runBacktest(input: BacktestInput): BacktestResult {
  const it = backtestSteps(input);
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
  }
}

/** 每幾個交易日讓出一次執行權 */
const YIELD_EVERY_DAYS = 10;

/** 結果跟 runBacktest 完全相同；算的過程會讓出執行權，不會卡住同一台主機上的其他請求（背景自動回測用，一次要算十幾秒） */
export async function runBacktestInBackground(input: BacktestInput): Promise<BacktestResult> {
  const it = backtestSteps(input);
  for (let i = 1; ; i++) {
    const s = it.next();
    if (s.done) return s.value;
    if (i % YIELD_EVERY_DAYS === 0) await new Promise<void>((r) => setImmediate(r));
  }
}

function* backtestSteps(input: BacktestInput): Generator<void, BacktestResult> {
  const { cfg, indicators, initialCash } = input;
  // 至少要有開始日之前 30 根（指標暖機）與開始日之後 2 根，才拿來回測
  const usable = input.series.filter((s) => s.candles.filter((c) => c.time < input.startDay).length >= 30 && s.candles.filter((c) => c.time >= input.startDay).length >= 2);
  const skipped = input.series.filter((s) => !usable.includes(s)).map((s) => s.symbol);
  const index = usable.map((s) => new Map(s.candles.map((c, i) => [c.time, i])));
  // 交易日曆＝0050 與所有股票日期的聯集（2026-10-15 驗證：Yahoo 的 0050 偶爾缺某一天，只用 0050 當日曆會讓那天全部股票都被跳過、停損晚一天）
  const calSource = [...new Set([...(input.bench ?? []).map((c) => c.time), ...usable.flatMap((s) => s.candles.map((c) => c.time))])].sort();
  const calendar = calSource.filter((d) => d >= input.startDay);

  let state: SimState = { initialCash, cash: initialCash, positions: [] };
  const trades: BacktestTrade[] = [];
  const lastClose = new Map<string, number>();
  const curveEq: Array<{ day: string; equity: number }> = [];
  // 0050 某天缺根（當天盤中、Yahoo 整根空白）時不能讓基準整個變 null（Muse 12/24 回報 benchReturnPct=null）：
  // 起點取回測首日（含）以後第一根的開盤、每天取當天（含）以前最近一根的收盤。
  const bench = input.bench?.filter((c) => c.close > 0 && c.open > 0) ?? null;
  const benchFirst = bench && calendar.length ? bench.find((c) => c.time >= calendar[0]) ?? null : null;
  const benchStartOpen = benchFirst?.open ?? null;
  const holdDays: number[] = [];
  const limitBlocked: BacktestResult["limitBlocked"] = { buys: 0, sells: 0, events: [] };

  for (let t = 0; t < calendar.length; t++) {
    const day = calendar[t];
    // ① 用前一個交易日（含）以前的日K判斷，今天開盤成交
    if (t > 0) {
      const prevDay = calendar[t - 1];
      const decisions = new Map<string, Candidate>();
      // 台股今天開盤鎖死漲停（買不到）／跌停（賣不掉）的股票：key → 方向
      const locked = new Map<string, "up" | "down">();
      usable.forEach((s, k) => {
        const pi = index[k].get(prevDay);
        const ti = index[k].get(day);
        if (pi == null || ti == null) return; // 前一天或今天沒交易（停牌）就不動
        const decision = evaluateStrategy(cfg, indicators, { symbol: s.symbol, market: s.market, candles: s.candles.slice(0, pi + 1) });
        decisions.set(`${s.market}:${s.symbol}`, { symbol: s.symbol, market: s.market, name: s.name, price: s.candles[ti].open, decision });
        if (s.market === "TW") {
          const lk = lockedLimit(s.candles[pi].close, s.candles[ti], isTwEtfCode(s.symbol));
          if (lk) locked.set(`${s.market}:${s.symbol}`, lk);
        }
      });
      const heldAll = new Map([...decisions].filter(([key]) => state.positions.some((p) => `${p.market}:${p.symbol}` === key)));
      const before = new Map(state.positions.map((p) => [`${p.market}:${p.symbol}`, p.buyDay]));
      // 鎖死的單成交不了：買單不送、賣單當天不處理（持股留著，明天重新判斷＝順延到下一個可成交日）
      const held = new Map([...heldAll].filter(([key]) => locked.get(key) !== "down"));
      const cands = [...decisions.values()].filter((c) => locked.get(`${c.market}:${c.symbol}`) !== "up" || heldAll.has(`${c.market}:${c.symbol}`));
      const r = runSimDay(state, cfg, day, held, cands);
      if (locked.size) {
        // 沒鎖死會成交多少單？跟實際比，差的就是被擋的筆數（含被擋之後現金改買別檔的連動，只計被鎖死那幾檔）
        const ideal = runSimDay(state, cfg, day, heldAll, [...decisions.values()]);
        const done = new Set(r.trades.map((x) => `${x.side}:${x.market}:${x.symbol}`));
        for (const x of ideal.trades) {
          const key = `${x.market}:${x.symbol}`;
          const lk = locked.get(key);
          if (!lk || done.has(`${x.side}:${key}`)) continue;
          if (x.side === "buy" && lk === "up") limitBlocked.buys++;
          else if (x.side === "sell" && lk === "down") limitBlocked.sells++;
          else continue;
          limitBlocked.events.push({ day, symbol: x.symbol, side: x.side, limit: lk });
        }
      }
      state = r.state;
      for (const tr of r.trades) {
        trades.push({ ...tr, day });
        if (tr.side === "sell") {
          const bd = before.get(`${tr.market}:${tr.symbol}`);
          if (bd) holdDays.push(calendar.indexOf(day) - calendar.indexOf(bd));
        }
      }
    }
    // ② 收盤計算淨值
    usable.forEach((s, k) => {
      const i = index[k].get(day);
      if (i != null) lastClose.set(`${s.market}:${s.symbol}`, s.candles[i].close);
    });
    const equity = state.cash + state.positions.reduce((a, p) => a + p.shares * (lastClose.get(`${p.market}:${p.symbol}`) ?? p.avgCost), 0);
    curveEq.push({ day, equity });
    yield;
  }

  const sells = trades.filter((t) => t.side === "sell");
  const wins = sells.filter((t) => (t.pnl ?? 0) > 0).length;
  const finalEquity = curveEq.length ? curveEq[curveEq.length - 1].equity : initialCash;
  const totalReturnPct = (finalEquity / initialCash - 1) * 100;
  const start = calendar[0] ?? input.startDay;
  const end = calendar[calendar.length - 1] ?? input.startDay;
  const years = Math.max(1 / 365, (Date.parse(end) - Date.parse(start)) / (365.25 * 86_400_000));
  const benchPct = (day: string) => {
    if (!bench || !benchStartOpen) return null;
    let lo = 0, hi = bench.length - 1, i = -1; // 最後一根 time <= day（bench 舊到新）
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (bench[mid].time <= day) { i = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return i < 0 || bench[i].time < calendar[0] ? null : (bench[i].close / benchStartOpen - 1) * 100;
  };
  const per = new Map<string, { symbol: string; name: string; sells: number; realized: number }>();
  for (const t of sells) {
    const k = t.symbol;
    const cur = per.get(k) ?? { symbol: t.symbol, name: t.name, sells: 0, realized: 0 };
    cur.sells++;
    cur.realized += t.pnl ?? 0;
    per.set(k, cur);
  }
  const benchEnd = benchPct(end);
  const benchLast = benchEnd == null ? null : bench?.filter((c) => c.time <= end).at(-1) ?? null;
  const { informationRatio, trackingErrorPct } = excessStats(curveEq, calendar, initialCash, bench, benchStartOpen);
  const segments = input.splitDay ? buildSegments(input.splitDay, curveEq, trades, initialCash, benchPct) : undefined;
  return {
    start,
    end,
    tradingDays: calendar.length,
    initialCash,
    finalEquity,
    totalReturnPct,
    cagrPct: (Math.pow(Math.max(finalEquity, 0) / initialCash, 1 / years) - 1) * 100,
    maxDrawdownPct: maxDrawdown(curveEq.map((c) => c.equity)),
    benchReturnPct: benchEnd,
    benchStartDay: benchEnd == null ? null : benchFirst?.time ?? null,
    benchStartOpen: benchEnd == null ? null : benchStartOpen,
    benchEndDay: benchLast?.time ?? null,
    benchEndClose: benchLast?.close ?? null,
    excessReturnPct: benchEnd == null ? null : totalReturnPct - benchEnd,
    informationRatio,
    trackingErrorPct,
    limitBlocked,
    ...(segments ? { segments } : {}),
    curve: curveEq.map((c) => ({ day: c.day, pct: (c.equity / initialCash - 1) * 100, bench: benchPct(c.day) })),
    trades,
    stats: {
      buys: trades.length - sells.length,
      sells: sells.length,
      wins,
      winRate: sells.length ? (wins / sells.length) * 100 : null,
      avgHoldDays: holdDays.length ? holdDays.reduce((a, b) => a + b, 0) / holdDays.length : null,
      fees: trades.reduce((a, t) => a + t.fee, 0),
      costPct: (trades.reduce((a, t) => a + t.fee, 0) / initialCash) * 100,
      realized: sells.reduce((a, t) => a + (t.pnl ?? 0), 0),
    },
    perStock: [...per.values()].sort((a, b) => b.realized - a.realized),
    openPositions: state.positions.map((p) => {
      const lc = lastClose.get(`${p.market}:${p.symbol}`) ?? p.avgCost;
      return { symbol: p.symbol, name: p.name, shares: p.shares, avgCost: p.avgCost, lastClose: lc, pnlPct: (lc / p.avgCost - 1) * 100, buyDay: p.buyDay };
    }),
    unsupported: unsupportedIndicators(cfg, indicators),
    skipped,
  };
}
