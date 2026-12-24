import { createHash } from "node:crypto";
import { mapWithConcurrency, peekCached, writeCached } from "@/lib/data/cache";
import { backtestWarning, runBacktestInBackground, unsupportedIndicators, type BacktestSegment } from "./backtest";
import { getBacktestCandles, loadBacktestSeries } from "./backtestData";
import { normalizeParams } from "./indicatorCatalog";
import type { StrategyConfig, UserIndicator } from "./engine";
import { warmUniverseBriefly } from "./runner";

/**
 * 策略自動歷年回測（2026-12-24 使用者：任何新策略都要跑歷年數據測試，結果附在策略旁，沒跑過的標未驗證、不列入推薦）。
 * 每個策略用同一組固定股票、同一段 3 年期間、最近 1 年當樣本外，彼此才能比較；
 * 結果依「條件內容」存，不分帳號：改了條件就對不到舊結果、會重跑。
 */

/** 固定 20 檔大型股，涵蓋電子、金融、塑化、鋼鐵、食品、電信；不挑近年漲最多的，避免回測變漂亮 */
export const HISTORY_POOL = [
  "2330", "2317", "2454", "2412", "2308", "2303", "3711", "2881", "2882", "2886",
  "2891", "2884", "6505", "1301", "1303", "2002", "1216", "3045", "2382", "5880",
] as const;
export const HISTORY_YEARS = 3;
const HISTORY_CASH = 1_000_000;
/** 結果保留 60 天，過期重跑一次（把新的行情算進去） */
const RESULT_TTL_MS = 60 * 86_400_000;
/** 執行中、失敗的記號：避免同一個策略重複跑，或失敗後一直重試 */
const RUNNING_TTL_MS = 5 * 60_000;
const FAILED_TTL_MS = 30 * 60_000;
/** 一次請求最多順便補跑幾個（回測吃 CPU） */
export const HISTORY_MAX_PER_REQUEST = 2;

export interface HistoryResult {
  ranAt: string;
  start: string;
  end: string;
  symbols: number;
  totalReturnPct: number;
  cagrPct: number;
  maxDrawdownPct: number;
  winRate: number | null;
  sells: number;
  buys: number;
  benchReturnPct: number | null;
  excessReturnPct: number | null;
  costPct: number | null;
  /** 漲跌停鎖死而沒成交的買單、賣單 */
  limitBlocked: { buys: number; sells: number };
  segments: Array<Pick<BacktestSegment, "label" | "start" | "end" | "returnPct" | "benchReturnPct" | "excessReturnPct" | "maxDrawdownPct" | "winRate" | "sells">>;
  warning: string | null;
}

/** verified＝有可以看的結果；untested＝還沒跑完；unsupported＝條件沒有逐日歷史、測不了；inconclusive＝跑了但沒有觸發買進 */
export type HistoryStatus = "verified" | "untested" | "unsupported" | "inconclusive";

export interface HistoryView {
  status: HistoryStatus;
  /** 樣本內、樣本外兩段都贏 0050 */
  beatsBoth: boolean;
  text: string;
  result: HistoryResult | null;
}

type Stored = { state: "done"; result: HistoryResult } | { state: "running" } | { state: "failed"; error: string };

/** 只取會影響回測的條件（指標種類與參數、風控、部位）；名稱、備註、選股名單不算 */
export function historyKey(cfg: StrategyConfig, indicators: UserIndicator[]): string {
  const sig = new Map(
    indicators.map((i) => [i.id, `${i.typeId}:${JSON.stringify(Object.entries(normalizeParams(i.typeId, i.params)).sort(([a], [b]) => a.localeCompare(b)))}`]),
  );
  const side = (s: { ids: string[]; match: number }) => [s.ids.map((id) => sig.get(id) ?? "?").sort(), s.match];
  const rule = cfg.mode === "score"
    ? [Object.entries(cfg.weights).map(([id, w]) => `${sig.get(id) ?? "?"}=${w}`).sort(), cfg.buyScore, cfg.sellScore]
    : [side(cfg.buy), side(cfg.sell)];
  const body = JSON.stringify([cfg.mode, rule, cfg.stopLossPct, cfg.takeProfitPct, cfg.maxHoldDays, cfg.positionPct, cfg.maxPositions]);
  return `strategy-history:v1:${createHash("sha256").update(body).digest("hex").slice(0, 24)}`;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const orNull = (n: number | null | undefined) => (n == null ? null : r1(n));
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(r1(n))}%`;

export function describeHistory(stored: Stored | undefined, unsupported: string[]): HistoryView {
  const none = (status: HistoryStatus, text: string, result: HistoryResult | null = null): HistoryView => ({ status, beatsBoth: false, text, result });
  if (unsupported.length) return none("unsupported", `未驗證：用到沒有逐日歷史的條件（${unsupported.slice(0, 2).join("、")}${unsupported.length > 2 ? ` 等 ${unsupported.length} 項` : ""}），無法回測，請用模擬倉累積成績`);
  if (!stored) return none("untested", "未驗證：還沒跑歷年回測，系統會自動排入");
  if (stored.state === "running") return none("untested", "未驗證：歷年回測進行中，通常幾分鐘內完成");
  if (stored.state === "failed") return none("untested", `未驗證：歷年回測沒有跑成功（${stored.error}），稍後會自動重試`);
  const r = stored.result;
  if (r.buys === 0) return none("inconclusive", `未驗證：${r.start}～${r.end} 一筆買進都沒有觸發，看不出好壞`, r);
  const seg = r.segments.map((s) => `${s.label} ${signed(s.returnPct)}${s.benchReturnPct != null ? `（0050 ${signed(s.benchReturnPct)}）` : ""}`).join("、");
  const beatsBoth = r.segments.length === 2 && r.segments.every((s) => (s.excessReturnPct ?? -1) > 0);
  return {
    status: "verified",
    beatsBoth,
    text: `${HISTORY_YEARS} 年回測（固定 ${r.symbols} 檔大型股，${r.start}～${r.end}）${signed(r.totalReturnPct)}，${r.excessReturnPct == null ? "沒有 0050 對照" : `比 0050 ${r.excessReturnPct >= 0 ? "多" : "少"} ${Math.abs(r.excessReturnPct)} 個百分點`}；最大回撤 ${signed(r.maxDrawdownPct)}；${seg}`,
    result: r,
  };
}

export async function readHistory(cfg: StrategyConfig, indicators: UserIndicator[]): Promise<HistoryView> {
  const unsupported = unsupportedIndicators(cfg, indicators);
  if (unsupported.length) return describeHistory(undefined, unsupported);
  return describeHistory(await peekCached<Stored>(historyKey(cfg, indicators)).catch(() => undefined), []);
}

const shiftYears = (day: string, years: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
};

export async function computeHistory(cfg: StrategyConfig, indicators: UserIndicator[]): Promise<HistoryResult> {
  await warmUniverseBriefly();
  const [series, bench] = await Promise.all([
    loadBacktestSeries(HISTORY_POOL.map((symbol) => ({ symbol, market: "TW" as const }))),
    getBacktestCandles("0050", "TW"),
  ]);
  const latest = bench?.at(-1)?.time;
  const loaded = series.filter((s) => s.candles.length > 0).length;
  // 少掉太多股票，成績就不能跟別的策略比
  if (!latest || loaded < HISTORY_POOL.length * 0.8) throw new Error("歷史日K暫時抓不齊");
  const r = await runBacktestInBackground({ cfg, indicators, series, bench, startDay: shiftYears(latest, -HISTORY_YEARS), initialCash: HISTORY_CASH, splitDay: shiftYears(latest, -1) });
  return {
    ranAt: new Date().toISOString(),
    start: r.start,
    end: r.end,
    symbols: HISTORY_POOL.length - r.skipped.length,
    totalReturnPct: r1(r.totalReturnPct),
    cagrPct: r1(r.cagrPct),
    maxDrawdownPct: r1(r.maxDrawdownPct),
    winRate: orNull(r.stats.winRate),
    sells: r.stats.sells,
    buys: r.stats.buys,
    benchReturnPct: orNull(r.benchReturnPct),
    excessReturnPct: orNull(r.excessReturnPct),
    costPct: orNull(r.stats.costPct),
    limitBlocked: { buys: r.limitBlocked.buys, sells: r.limitBlocked.sells },
    segments: (r.segments ?? []).map((s) => ({
      label: s.label, start: s.start, end: s.end, returnPct: r1(s.returnPct), benchReturnPct: orNull(s.benchReturnPct),
      excessReturnPct: orNull(s.excessReturnPct), maxDrawdownPct: r1(s.maxDrawdownPct), winRate: orNull(s.winRate), sells: s.sells,
    })),
    warning: backtestWarning(r, HISTORY_POOL.length).warning,
  };
}

/** 補跑還沒有結果的策略（放在 after() 裡，不拖慢回應）；一次最多 HISTORY_MAX_PER_REQUEST 個 */
export async function runMissingHistory(strategies: Array<{ config: StrategyConfig }>, indicators: UserIndicator[]): Promise<number> {
  const todo = new Map(strategies.filter((s) => !unsupportedIndicators(s.config, indicators).length).map((s) => [historyKey(s.config, indicators), s.config]));
  const stored = new Map(await mapWithConcurrency([...todo.keys()], 10, async (k) => [k, await peekCached<Stored>(k)] as const));
  // 已經有一批在跑就等它跑完，不要每次開頁面都再疊一批
  if ([...stored.values()].some((s) => s?.state === "running")) return 0;
  let ran = 0;
  for (const [key, config] of todo) {
    if (ran >= HISTORY_MAX_PER_REQUEST) break;
    if (stored.get(key)) continue;
    ran++;
    await writeCached<Stored>(key, { state: "running" }, RUNNING_TTL_MS);
    try {
      await writeCached<Stored>(key, { state: "done", result: await computeHistory(config, indicators) }, RESULT_TTL_MS);
    } catch (err) {
      console.error("[strategy-history] failed:", err);
      await writeCached<Stored>(key, { state: "failed", error: err instanceof Error ? err.message : "計算失敗" }, FAILED_TTL_MS);
    }
  }
  return ran;
}

export async function withHistory<T extends { config: StrategyConfig }>(strategies: T[], indicators: UserIndicator[]): Promise<Array<T & { history: HistoryView }>> {
  return mapWithConcurrency(strategies, 10, async (s) => ({ ...s, history: await readHistory(s.config, indicators) }));
}
