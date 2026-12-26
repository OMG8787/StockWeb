import { cached } from "@/lib/data/cache";
import { getChart } from "@/lib/data/chart";
import { getQuotesBatch } from "@/lib/data/quoteBatch";
import { listAgentIssues } from "@/lib/feedbackStore";
import { linkedAccounts } from "@/lib/auth/accountLinks";
import { getStockRatings } from "@/lib/ai/stockRating";
import { WEAK_MARKET_MA_DAYS, weakMarketPauseText } from "@/lib/ai/actionPicks";
import { getTaiexBelowMa } from "@/lib/ai/learning/regimeData";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { maxDrawdown } from "./backtest";
import { attachBench0050, BENCH_SYMBOL, benchRangeFor, benchStartDay } from "./benchNav";
import { compareStrategies, MAX_COMPARE_STRATEGIES } from "./compare";
import { AI_STRATEGY_ID, AI_STRATEGY_NAME, type Signal } from "./history";
import { withHistory } from "./historyTest";
import { valueSim } from "./simValue";
import { listIndicators, listSimHistories, listSims, listStrategies, type Owner, type SimHistory, type SimView, type StrategyView } from "./store";

/**
 * 合併判斷：把自己跟已連結帳號的模擬倉放在一起比較績效，並說明兩邊持股為什麼不同。
 * 績效取自每日淨值與成交紀錄；看法取自本站評等與各策略目前的訊號，這裡不另外評分。
 */

export interface SimSummary {
  id: string;
  name: string;
  strategyName: string;
  autoTrade: boolean;
  /** 即時總值（抓不到現價的以成本計），跟單一模擬倉頁同一個算法 */
  equity: number;
  /** 建立至今報酬 %（即時） */
  returnPct: number;
  /** 有每日淨值的期間（跟 0050 比較用） */
  from: string | null;
  to: string | null;
  /** 同期 0050 報酬 %、贏幾個百分點 */
  bench0050Pct: number | null;
  excessVs0050Pct: number | null;
  maxDrawdownPct: number | null;
  /** 已賣出的筆數與賺錢比例 % */
  sells: number;
  winRate: number | null;
  positions: SimView["positions"];
  lastRunNote: string;
}

export interface AccountSummary {
  account: string;
  name: string;
  self: boolean;
  /** 對方是否開放我代操作 */
  canOperate: boolean;
  sims: SimSummary[];
  strategies: Array<{ id: string; name: string; summary: string; status: string; history: string }>;
  issues: { open: number; latest: Array<{ id: string; at: string; title: string; status: string }> };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function summarizeSim(sim: SimView, h: SimHistory, bench: Parameters<typeof attachBench0050>[1], strategyName: string, prices: Map<string, number> = new Map()): SimSummary {
  const live = valueSim(sim, (k) => prices.get(k));
  const { summary } = attachBench0050(h.nav, bench, sim);
  const sells = h.trades.filter((t) => t.side === "sell" && t.pnl != null);
  return {
    id: sim.id, name: sim.name, strategyName, autoTrade: sim.autoTrade, equity: Math.round(live.equity), returnPct: r2(live.returnPct),
    from: summary?.from ?? null, to: summary?.to ?? null,
    bench0050Pct: summary?.bench0050ReturnPct ?? null, excessVs0050Pct: summary?.excessVs0050Pct ?? null,
    maxDrawdownPct: h.nav.length > 1 ? r2(maxDrawdown([sim.initialCash, ...h.nav.map((n) => n.equity)])) : null,
    sells: sells.length, winRate: sells.length ? Math.round((sells.filter((t) => t.pnl! > 0).length / sells.length) * 100) : null,
    positions: sim.positions, lastRunNote: sim.lastRunNote,
  };
}

const strategyNameOf = (sim: SimView, list: StrategyView[]) =>
  sim.strategyId === AI_STRATEGY_ID ? AI_STRATEGY_NAME : list.find((s) => s.id === sim.strategyId)?.name ?? "沒有選策略（手動下單）";

interface AccountData {
  who: Owner & { name: string; self: boolean; canOperate: boolean };
  sims: SimView[];
  strategies: StrategyView[];
}

async function loadAccounts(me: Owner & { name: string }): Promise<{ data: AccountData[]; histories: Map<string, SimHistory> }> {
  const people = [{ ...me, self: true, canOperate: true }, ...(await linkedAccounts(me.userId)).map((x) => ({ ...x, self: false }))];
  const [histories, ...data] = await Promise.all([
    listSimHistories(people.map((p) => p.userId)),
    ...people.map(async (who): Promise<AccountData> => {
      const [sims, strategies] = await Promise.all([listSims(who.userId), listStrategies(who.userId)]);
      return { who, sims, strategies };
    }),
  ]);
  return { data, histories };
}

export async function getAccountSummaries(me: Owner & { name: string }): Promise<{ generatedAt: string; accounts: AccountSummary[] }> {
  const { data, histories } = await loadAccounts(me);
  const first = data
    .flatMap((d) => d.sims)
    .flatMap((s) => {
      const day = histories.get(s.id)?.nav[0]?.day;
      return day ? [benchStartDay(s.createdAt, day)] : [];
    })
    .sort()[0];
  const held = [...new Map(data.flatMap((d) => d.sims).flatMap((s) => s.positions).map((p) => [`${p.market}:${p.symbol}`, { market: p.market, symbol: p.symbol }])).entries()];
  const [chart, quotes] = await Promise.all([
    first ? getChart(BENCH_SYMBOL, benchRangeFor(first, taipeiDayKey())).catch(() => null) : null,
    held.length ? getQuotesBatch(held.map(([, r]) => r)).catch(() => []) : [],
  ]);
  const prices = new Map(held.flatMap(([k], i): Array<[string, number]> => (quotes[i]?.price ? [[k, quotes[i].price]] : [])));
  const accounts = await Promise.all(
    data.map(async ({ who, sims, strategies }): Promise<AccountSummary> => {
      const [withH, issues] = await Promise.all([
        listIndicators(who.userId).then((ind) => withHistory(strategies, ind)),
        listAgentIssues({ uid: who.userId, account: who.account }, { limit: 500, mine: "reported" }).catch(() => []),
      ]);
      return {
        account: who.account, name: who.name, self: who.self, canOperate: who.canOperate,
        sims: sims.map((s) => summarizeSim(s, histories.get(s.id) ?? { trades: [], nav: [] }, chart?.candles ?? [], strategyNameOf(s, strategies), prices)),
        strategies: withH.map((s) => ({ id: s.id, name: s.name, summary: s.summary, status: s.history.status, history: s.history.text })),
        issues: { open: issues.filter((i) => i.status === "待處理").length, latest: issues.slice(0, 5).map((i) => ({ id: i.id, at: i.at, title: i.question, status: i.status })) },
      };
    }),
  );
  return { generatedAt: new Date().toISOString(), accounts };
}

/** 一次最多比較幾檔（每檔都要算各策略目前的訊號） */
export const JUDGE_MAX_SYMBOLS = 12;
const JUDGE_TTL_MS = 5 * 60_000;

export interface JudgeView {
  account: string;
  held: boolean;
  /** 為什麼有、為什麼沒有；每個相關的模擬倉一句 */
  reasons: string[];
}

export interface JudgeItem {
  symbol: string;
  market: "TW" | "US";
  name: string;
  /** 本站評等（未持有／已持有的結論） */
  rating: { label: string; holding: string; reason: string } | null;
  views: JudgeView[];
  /** 合併後的一句結論 */
  conclusion: string;
}

interface SignalOf {
  current: Signal;
  summary: string;
  unavailable?: boolean;
}

/** 這個模擬倉為什麼沒有這一檔：先看有沒有賣掉過，再看策略目前的訊號與資金、檔數限制 */
export function whyNotHeld(sim: SimView, strategy: StrategyView | "ai" | null, signal: SignalOf | undefined, history: SimHistory | undefined, symbol: string): string {
  const sold = history?.trades.find((t) => t.symbol === symbol && t.side === "sell");
  const soldNote = sold ? `${sold.day} 已賣出（${sold.reason || "沒有記錄原因"}）；` : "";
  const head = `「${sim.name}」${soldNote}`;
  if (!strategy) return `${head}沒有選策略，只手動下單`;
  if (!signal || signal.unavailable) return `${head}目前的策略訊號抓不到`;
  if (signal.current === "sell") return `${head}策略目前是賣出訊號：${signal.summary}`;
  if (signal.current === null) return `${head}策略目前沒有買進訊號：${signal.summary}`;
  const cfg = strategy === "ai" ? null : strategy.config;
  if (!sim.autoTrade) return `${head}策略有買進訊號，但自動交易關著`;
  if (cfg && sim.positions.length >= cfg.maxPositions) return `${head}策略有買進訊號，但持股已達上限 ${cfg.maxPositions} 檔`;
  if (cfg && sim.cash < (sim.initialCash * cfg.positionPct) / 100) return `${head}策略有買進訊號，但現金不夠再買一檔`;
  return `${head}策略有買進訊號但沒有買：這檔可能不在它的選股範圍，或還沒到執行時間`;
}

export function judgeConclusion(views: JudgeView[], rating: JudgeItem["rating"], pause: string | null): string {
  const held = views.filter((v) => v.held).map((v) => v.account);
  const who = views.length === 1 ? "你持有" : held.length === views.length ? "每個帳號都持有" : `只有 ${held.join("、")} 持有`;
  if (!rating) return `${who}；本站評等暫時算不出來，先不要因為對方持有就跟著買`;
  return `${who}。已持有：${rating.holding}；還沒持有：${pause ? `${pause}，先不要新增` : rating.label}`;
}

async function loadJudgement(me: Owner & { name: string }) {
  const { data, histories } = await loadAccounts(me);
  const value = new Map<string, { symbol: string; market: "TW" | "US"; name: string; value: number }>();
  for (const s of data.flatMap((d) => d.sims)) {
    for (const p of s.positions) {
      const k = `${p.market}:${p.symbol}`;
      const cur = value.get(k) ?? { symbol: p.symbol, market: p.market, name: p.name, value: 0 };
      cur.value += p.shares * p.avgCost;
      value.set(k, cur);
    }
  }
  const all = [...value.values()].sort((a, b) => b.value - a.value);
  const picked = all.slice(0, JUDGE_MAX_SYMBOLS);
  const generatedAt = new Date().toISOString();
  if (picked.length === 0) return { generatedAt, marketPause: null, items: [] as JudgeItem[], omitted: 0 };

  const [ratings, trend, signals] = await Promise.all([
    getStockRatings(picked),
    getTaiexBelowMa(WEAK_MARKET_MA_DAYS).catch(() => null),
    // 每個帳號：策略 id → 股票 → 目前訊號
    Promise.all(
      data.map(async (d) => {
        const ids = [...new Set(d.sims.map((s) => s.strategyId).filter(Boolean))].slice(0, MAX_COMPARE_STRATEGIES);
        const out = new Map<string, SignalOf>();
        if (!ids.length) return out;
        const rows = await compareStrategies(d.who.userId, picked.map((p) => p.symbol), ids, { days: 5, live: true, maxSymbols: JUDGE_MAX_SYMBOLS }).catch((err) => {
          console.warn("[account-compare] 策略訊號計算失敗：", (err as Error).message);
          return [];
        });
        for (const r of rows) for (const l of r.lines) out.set(`${l.id}|${r.symbol}`, l);
        return out;
      }),
    ),
  ]);
  const marketPause = weakMarketPauseText(trend);
  const items = picked.map((p): JudgeItem => {
    const r = ratings.get(p.symbol.toUpperCase());
    const rating = r ? { label: r.rating.label, holding: r.rating.holdingLabel, reason: r.rating.reason } : null;
    const views = data.map((d, i): JudgeView => {
      const holding = d.sims.filter((s) => s.positions.some((x) => x.symbol === p.symbol && x.market === p.market));
      if (holding.length) {
        return {
          account: d.who.account, held: true,
          reasons: holding.map((s) => {
            const x = s.positions.find((q) => q.symbol === p.symbol && q.market === p.market)!;
            const buy = histories.get(s.id)?.trades.find((t) => t.symbol === p.symbol && t.side === "buy");
            return `「${s.name}」${x.buyDay} 買進，持有 ${x.shares.toLocaleString("en-US")} 股、均價 ${r2(x.avgCost)}${buy?.reason ? `：${buy.reason}` : ""}`;
          }),
        };
      }
      const reasons = d.sims.map((s) => whyNotHeld(s, s.strategyId === AI_STRATEGY_ID ? "ai" : d.strategies.find((x) => x.id === s.strategyId) ?? null, signals[i].get(`${s.strategyId}|${p.symbol}`), histories.get(s.id), p.symbol));
      return { account: d.who.account, held: false, reasons: reasons.length ? reasons : ["還沒有模擬倉"] };
    });
    return { symbol: p.symbol, market: p.market, name: p.name, rating, views, conclusion: judgeConclusion(views, rating, p.market === "TW" ? marketPause : null) };
  });
  return { generatedAt, marketPause, items, omitted: all.length - picked.length };
}

export type AccountJudgement = Awaited<ReturnType<typeof loadJudgement>>;

/** 分歧說明：依目前的連結名單快取 5 分鐘（解除連結後立刻換一把鍵，不會看到舊的） */
export async function getAccountJudgement(me: Owner & { name: string }): Promise<AccountJudgement> {
  const ids = (await linkedAccounts(me.userId)).map((x) => x.userId).sort();
  return cached(`account-judge:v1:${me.userId}:${ids.join(",")}`, JUDGE_TTL_MS, () => loadJudgement(me));
}
