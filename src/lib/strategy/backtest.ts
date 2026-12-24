import type { Candle } from "@/lib/data/types";
import { INDICATOR_TYPE_MAP } from "./indicatorCatalog";
import { evaluateStrategy, runSimDay, type Candidate, type SimState, type SimTradeInput, type StrategyConfig, type UserIndicator } from "./engine";

/**
 * 策略回測（2026-10-15 使用者：「開一個模擬，用策略回顧之前的功能，看能回顧多少，拉到 1-3 年前查看是否照策略會賺」）。純計算、有測試。
 *
 * 做法（不偷看未來）：
 *  - 第 t 天收盤後，只用「截到第 t 天」的日K判斷每一檔（跟模擬倉同一個 evaluateStrategy、同一套風控 runSimDay）；
 *  - 訂單在下一個交易日（t+1）以開盤價成交，手續費與證交稅照實扣；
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
  /** 每個交易日的淨值與 0050 對照（都是相對起點的報酬 %） */
  curve: Array<{ day: string; pct: number; bench: number | null }>;
  trades: BacktestTrade[];
  stats: { buys: number; sells: number; wins: number; winRate: number | null; avgHoldDays: number | null; fees: number; realized: number };
  perStock: Array<{ symbol: string; name: string; sells: number; realized: number }>;
  /** 期末還持有的部位（以最後收盤計） */
  openPositions: Array<{ symbol: string; name: string; shares: number; avgCost: number; lastClose: number; pnlPct: number; buyDay: string }>;
  /** 這個策略裡沒有逐日歷史、回測時當成「資料不足」的參考指標名稱 */
  unsupported: string[];
  /** 抓不到或資料太短被略過的股票 */
  skipped: string[];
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

/** 這個策略用到、但沒有逐日歷史的參考指標（籌碼、基本面、月營收、本站評等、即時五檔） */
export function unsupportedIndicators(cfg: StrategyConfig, indicators: UserIndicator[]): string[] {
  const ids = new Set(cfg.mode === "score" ? Object.keys(cfg.weights) : [...cfg.buy.ids, ...cfg.sell.ids]);
  return indicators
    .filter((i) => ids.has(i.id))
    .filter((i) => (INDICATOR_TYPE_MAP.get(i.typeId)?.needs ?? []).some((n) => n !== "candles"))
    .map((i) => i.name);
}

function maxDrawdown(values: number[]): number {
  let peak = -Infinity;
  let mdd = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    if (peak > 0) mdd = Math.min(mdd, (v / peak - 1) * 100);
  }
  return mdd;
}

export function runBacktest(input: {
  cfg: StrategyConfig;
  indicators: UserIndicator[];
  series: BacktestSeries[];
  bench: Candle[] | null;
  startDay: string;
  initialCash: number;
}): BacktestResult {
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
  const benchStartOpen = bench && calendar.length ? bench.find((c) => c.time >= calendar[0])?.open ?? null : null;
  const holdDays: number[] = [];

  for (let t = 0; t < calendar.length; t++) {
    const day = calendar[t];
    // ① 用前一個交易日（含）以前的日K判斷，今天開盤成交
    if (t > 0) {
      const prevDay = calendar[t - 1];
      const decisions = new Map<string, Candidate>();
      usable.forEach((s, k) => {
        const pi = index[k].get(prevDay);
        const ti = index[k].get(day);
        if (pi == null || ti == null) return; // 前一天或今天沒交易（停牌）就不動
        const decision = evaluateStrategy(cfg, indicators, { symbol: s.symbol, market: s.market, candles: s.candles.slice(0, pi + 1) });
        decisions.set(`${s.market}:${s.symbol}`, { symbol: s.symbol, market: s.market, name: s.name, price: s.candles[ti].open, decision });
      });
      const held = new Map([...decisions].filter(([key]) => state.positions.some((p) => `${p.market}:${p.symbol}` === key)));
      const before = new Map(state.positions.map((p) => [`${p.market}:${p.symbol}`, p.buyDay]));
      const r = runSimDay(state, cfg, day, held, [...decisions.values()]);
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
  return {
    start,
    end,
    tradingDays: calendar.length,
    initialCash,
    finalEquity,
    totalReturnPct,
    cagrPct: (Math.pow(Math.max(finalEquity, 0) / initialCash, 1 / years) - 1) * 100,
    maxDrawdownPct: maxDrawdown(curveEq.map((c) => c.equity)),
    benchReturnPct: benchPct(end),
    curve: curveEq.map((c) => ({ day: c.day, pct: (c.equity / initialCash - 1) * 100, bench: benchPct(c.day) })),
    trades,
    stats: {
      buys: trades.length - sells.length,
      sells: sells.length,
      wins,
      winRate: sells.length ? (wins / sells.length) * 100 : null,
      avgHoldDays: holdDays.length ? holdDays.reduce((a, b) => a + b, 0) / holdDays.length : null,
      fees: trades.reduce((a, t) => a + t.fee, 0),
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
