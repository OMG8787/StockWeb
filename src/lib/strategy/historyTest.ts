import { createHash } from "node:crypto";
import { mapWithConcurrency, peekCached, writeCached } from "@/lib/data/cache";
import { redis as durable } from "@/lib/data/kv";
import type { Candle } from "@/lib/data/types";
import { backtestWarning, backtestWindow, runBacktestInBackground, unsupportedIndicators, type BacktestSegment, type BacktestSeries } from "./backtest";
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
  /** 實際回測的檔數與代號清單（依固定股票池順序；抓不到日K的列在 skippedSymbols） */
  symbols: number;
  symbolList: string[];
  skippedSymbols: string[];
  years: number;
  initialCash: number;
  /** 樣本外起始日（含當天）＝結束日往前推 1 年 */
  splitDay: string;
  /** 抓到的日K最新一天；比 end 晚代表 0050 當時缺這天，回測一併截到 end */
  dataLastDay: string;
  /** 0050 對照：benchStartDay 開盤 → benchEndDay 收盤（分割調整、不含股息） */
  benchStartDay: string | null;
  benchStartOpen: number | null;
  benchEndDay: string | null;
  benchEndClose: number | null;
  /** 期間與對照口徑說明 */
  note: string;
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
  return `strategy-history:v2:${createHash("sha256").update(body).digest("hex").slice(0, 24)}`;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const orNull = (n: number | null | undefined) => (n == null ? null : r1(n));
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(r1(n))}%`;

export function describeHistory(stored: Stored | undefined, unsupported: string[]): HistoryView {
  const none = (status: HistoryStatus, text: string, result: HistoryResult | null = null): HistoryView => ({ status, beatsBoth: false, text, result });
  if (unsupported.length) return none("unsupported", `未驗證：用到沒有逐日歷史的條件（${unsupported.slice(0, 2).join("、")}${unsupported.length > 2 ? ` 等 ${unsupported.length} 項` : ""}），無法回測，請用模擬倉累積成績`);
  if (!stored) return none("untested", "未驗證：還沒跑歷年回測，系統會自動排入（排程每 30 分鐘補跑一次）");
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

/**
 * 歷年回測結果存 Turso（2026-12-29 起）。之前走 cache.ts 的通用快取＝Vercel Runtime Cache：GitHub Actions 寫不到，
 * 而且快取被淘汰後 Vercel 會整批重算（吃 Active CPU）。一個策略一列、60 天過期，寫入量很小。沒有資料庫時退回通用快取（本機）。
 */
async function readStored(key: string): Promise<Stored | undefined> {
  if (!durable) return peekCached<Stored>(key);
  return (await durable.get<Stored>(key)) ?? undefined;
}
async function writeStored(key: string, value: Stored, ttlMs: number): Promise<void> {
  if (!durable) return writeCached<Stored>(key, value, ttlMs);
  await durable.set(key, value, { ex: Math.max(1, Math.round(ttlMs / 1000)) });
}

export async function readHistory(cfg: StrategyConfig, indicators: UserIndicator[]): Promise<HistoryView> {
  const unsupported = unsupportedIndicators(cfg, indicators);
  if (unsupported.length) return describeHistory(undefined, unsupported);
  return describeHistory(await readStored(historyKey(cfg, indicators)).catch(() => undefined), []);
}

/** 依日K算一次歷年回測（純計算的部分，有測試） */
export async function historyFromSeries(cfg: StrategyConfig, indicators: UserIndicator[], series: BacktestSeries[], bench: Candle[] | null): Promise<HistoryResult> {
  const w = backtestWindow(series, bench, HISTORY_YEARS);
  const loaded = series.filter((s) => s.candles.length > 0).length;
  // 少掉太多股票，成績就不能跟別的策略比
  if (!w || !bench?.length || loaded < HISTORY_POOL.length * 0.8) throw new Error("歷史日K暫時抓不齊");
  const splitDay = backtestWindow(series, bench, 1)!.startDay;
  const r = await runBacktestInBackground({ cfg, indicators, series: w.series, bench: w.bench, startDay: w.startDay, initialCash: HISTORY_CASH, splitDay });
  const symbolList = w.series.map((s) => s.symbol).filter((s) => !r.skipped.includes(s));
  const lag = w.dataLastDay > w.end ? `本次 0050 日K只到 ${w.end}（個股已有 ${w.dataLastDay}），回測一併截到 ${w.end}。` : "";
  return {
    ranAt: new Date().toISOString(),
    start: r.start,
    end: r.end,
    symbols: symbolList.length,
    symbolList,
    skippedSymbols: r.skipped,
    years: HISTORY_YEARS,
    initialCash: HISTORY_CASH,
    splitDay,
    dataLastDay: w.dataLastDay,
    benchStartDay: r.benchStartDay,
    benchStartOpen: r.benchStartOpen,
    benchEndDay: r.benchEndDay,
    benchEndClose: r.benchEndClose,
    note: `${lag}期間隨執行日往後滾動（結果最多沿用 60 天，看 ranAt、end），不同 end 的 0050 報酬與樣本分段會不同，比較策略變體請確認股票清單與 end 相同。重現：POST /api/strategy/backtest，symbols＝symbolList、years、initialCash、splitDay 照填，endDay＝end。`,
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

export async function computeHistory(cfg: StrategyConfig, indicators: UserIndicator[]): Promise<HistoryResult> {
  await warmUniverseBriefly();
  const [series, bench] = await Promise.all([
    loadBacktestSeries(HISTORY_POOL.map((symbol) => ({ symbol, market: "TW" as const }))),
    getBacktestCandles("0050", "TW"),
  ]);
  return historyFromSeries(cfg, indicators, series, bench);
}

/**
 * 補跑還沒有結果的策略；一次最多 opts.max 個（預設 HISTORY_MAX_PER_REQUEST）。
 * 2026-12-29 起平常由 GitHub Actions（scripts/jobs/heavy.ts）呼叫；Vercel 端只在 HEAVY_JOBS_ON_VERCEL=1 時放在 after() 裡跑。
 */
export async function runMissingHistory(strategies: Array<{ config: StrategyConfig }>, indicators: UserIndicator[], opts: { max?: number } = {}): Promise<number> {
  const max = opts.max ?? HISTORY_MAX_PER_REQUEST;
  const todo = new Map(strategies.filter((s) => !unsupportedIndicators(s.config, indicators).length).map((s) => [historyKey(s.config, indicators), s.config]));
  const stored = new Map(await mapWithConcurrency([...todo.keys()], 10, async (k) => [k, await readStored(k)] as const));
  // 已經有一批在跑就等它跑完，不要每次開頁面都再疊一批
  if ([...stored.values()].some((s) => s?.state === "running")) return 0;
  let ran = 0;
  for (const [key, config] of todo) {
    if (ran >= max) break;
    if (stored.get(key)) continue;
    ran++;
    await writeStored(key, { state: "running" }, RUNNING_TTL_MS);
    try {
      await writeStored(key, { state: "done", result: await computeHistory(config, indicators) }, RESULT_TTL_MS);
    } catch (err) {
      console.error("[strategy-history] failed:", err);
      await writeStored(key, { state: "failed", error: err instanceof Error ? err.message : "計算失敗" }, FAILED_TTL_MS);
    }
  }
  return ran;
}

export async function withHistory<T extends { config: StrategyConfig }>(strategies: T[], indicators: UserIndicator[]): Promise<Array<T & { history: HistoryView }>> {
  return mapWithConcurrency(strategies, 10, async (s) => ({ ...s, history: await readHistory(s.config, indicators) }));
}
