import { detectMarket, normalizeSymbol } from "@/lib/data";
import { findInUniverse } from "@/lib/data/universe";
import { getStockRating } from "@/lib/ai/stockRating";
import { readRatingLog } from "@/lib/ai/ratingLog";
import { taipeiNow } from "@/lib/auth/accounts";
import { getMarketStatus, nextTwTradingDay, prevTwTradingDay, twClosedReason } from "@/lib/marketStatus";
import { AI_STRATEGY_ID, AI_STRATEGY_NAME, consensusBuy, ratingSignal, strategySignalSeries, type Signal } from "./history";
import { INDICATOR_TYPE_MAP, type IndicatorNeed } from "./indicatorCatalog";
import { DataCache, needsOf, rangeFor, warmUniverseBriefly, type Target } from "./runner";
import { ALERT_LIMITS, listIndicators, listStrategies, prefetchStrategyTables, StrategyError } from "./store";
import { resolveTracked, type AlertTrackConfig, type TrackSource } from "./alertTargets";
import { WEAK_MARKET_MA_DAYS, weakMarketPauseText } from "@/lib/ai/actionPicks";
import { getTaiexBelowMa } from "@/lib/ai/learning/regimeData";
import { readActionListLog } from "@/lib/ai/actionListLog";
import type { AiRemovalInfo, AlertLine } from "./alertFormat";
import { readLearningSummary } from "@/lib/ai/learning/learningStore";
import { readHistory } from "./historyTest";
import { aiTrack, signalVerdict, strategyTrack, type StrategyTrack } from "./strategyTrack";

/**
 * 策略疊圖（2026-10-08 使用者要求）：選 1～10 檔股票、疊多個策略（含 AI 建議策略），
 * 看每個策略最近每天的買賣訊號，以及「全部策略同時買進」的日子。即時提醒也共用這裡的判斷。
 */

export const MAX_COMPARE_SYMBOLS = 10;
export const MAX_COMPARE_STRATEGIES = 8;
export const COMPARE_DAYS = 120;

export interface StrategyLine {
  id: string;
  name: string;
  signals: Signal[];
  current: Signal;
  summary: string;
  /** 只在最新一天判斷的指標（籌碼、基本面、評等…）提示 */
  latestOnly: boolean;
  /** 這次抓不到（跟「觀察」分開，提醒比對用） */
  unavailable?: boolean;
}

export interface CompareRow {
  symbol: string;
  market: "TW" | "US";
  name: string;
  days: string[];
  closes: number[];
  /** 最後一根是不是盤中補上的（價格會跳動） */
  live: boolean;
  lines: StrategyLine[];
  consensus: boolean[];
  error?: string;
}

function toTarget(raw: string): Target | null {
  const symbol = normalizeSymbol(raw);
  if (!symbol || !/^[A-Z0-9.^-]{1,12}$/.test(symbol)) return null;
  const market = detectMarket(symbol) === "US" ? "US" : "TW";
  return { symbol, market, name: (market === "TW" ? findInUniverse(symbol, "TW")?.name : undefined) ?? symbol };
}

export async function compareStrategies(
  userId: string,
  rawSymbols: string[],
  strategyIds: string[],
  opts: { days?: number; live?: boolean; maxSymbols?: number } = {},
): Promise<CompareRow[]> {
  const days = Math.min(COMPARE_DAYS, Math.max(5, opts.days ?? COMPARE_DAYS));
  await prefetchStrategyTables(userId);
  const [strategies, indicators] = await Promise.all([listStrategies(userId), listIndicators(userId)]);
  const wanted = [...new Set(strategyIds)].slice(0, MAX_COMPARE_STRATEGIES);
  const picked = wanted.map((id) => (id === AI_STRATEGY_ID ? AI_STRATEGY_ID : strategies.find((s) => s.id === id))).filter(Boolean);
  if (picked.length === 0) throw new StrategyError("請至少選一個策略");

  await warmUniverseBriefly();
  const targets = [...new Set(rawSymbols.map((s) => s.trim()).filter(Boolean))]
    .slice(0, opts.maxSymbols ?? MAX_COMPARE_SYMBOLS)
    .map(toTarget)
    .filter((t): t is Target => !!t);
  if (targets.length === 0) throw new StrategyError("請輸入至少一檔股票代號");

  const cache = new DataCache(new Set<IndicatorNeed>(["candles"]), opts.live ?? true);
  for (const p of picked) {
    if (p !== AI_STRATEGY_ID && p) cache.addNeeds(needsOf(p.config, indicators), rangeFor(p.config, indicators));
  }
  const useAi = picked.includes(AI_STRATEGY_ID);

  // AI 建議策略的歷史：評等紀錄裡每天最後一次的本站評等
  const today = taipeiNow().slice(0, 10);
  const from = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
  const aiHistory = new Map<string, Map<string, string>>();
  if (useAi) {
    const log = await readRatingLog(from, today).catch(() => []);
    for (const e of log) {
      const m = aiHistory.get(e.symbol) ?? new Map<string, string>();
      m.set(e.day, e.code); // 舊到新排序，同一天後面的蓋前面的
      aiHistory.set(e.symbol, m);
    }
  }

  const rows: CompareRow[] = [];
  // 一次兩檔，避免對證交所併發太多
  for (let i = 0; i < targets.length; i += 2) {
    const batch = targets.slice(i, i + 2);
    rows.push(
      ...(await Promise.all(
        batch.map(async (t): Promise<CompareRow> => {
          const ctx = await cache.get(t);
          if (!ctx || ctx.candles.length === 0) {
            return { symbol: t.symbol, market: t.market, name: t.name, days: [], closes: [], live: false, lines: [], consensus: [], error: "抓不到日K" };
          }
          const window = ctx.candles.slice(-days);
          const dayList = window.map((c) => c.time.slice(0, 10));
          const lines: StrategyLine[] = [];
          for (const p of picked) {
            if (p === AI_STRATEGY_ID) {
              const hist = aiHistory.get(t.symbol);
              const rating = await getStockRating(t.symbol, t.market).catch(() => null);
              const signals = dayList.map((d, idx) => (idx === dayList.length - 1 && rating ? ratingSignal(rating.rating.code) : ratingSignal(hist?.get(d))));
              lines.push({
                id: AI_STRATEGY_ID,
                name: AI_STRATEGY_NAME,
                signals,
                current: signals.at(-1) ?? null,
                summary: rating ? rating.rating.label : "評等暫時無法取得",
                latestOnly: false,
                ...(rating ? {} : { unavailable: true }),
              });
              continue;
            }
            if (!p) continue;
            const { signals, latest } = strategySignalSeries(p.config, indicators, ctx, days);
            const used = new Set(p.config.mode === "score" ? Object.keys(p.config.weights) : [...p.config.buy.ids, ...p.config.sell.ids]);
            // 用到需要日K以外資料（籌碼、基本面、評等…）的指標：歷史日子無法判斷，只有最新一天
            const latestOnly = indicators.some((ind) => used.has(ind.id) && (INDICATOR_TYPE_MAP.get(ind.typeId)?.needs ?? []).some((n) => n !== "candles"));
            lines.push({ id: p.id, name: p.name, signals, current: signals.at(-1) ?? null, summary: latest.summary, latestOnly });
          }
          return {
            symbol: t.symbol,
            market: t.market,
            name: t.name,
            days: dayList,
            closes: window.map((c) => c.close),
            live: !!window.at(-1)?.live,
            lines,
            consensus: consensusBuy(lines.map((l) => l.signals)),
          };
        }),
      )),
    );
  }
  return rows;
}

const AI_TRACK_TTL_MS = 10 * 60_000;
let aiTrackMemo: { at: number; value: Promise<StrategyTrack> } | null = null;
/** 成績彙總一天才變一次；提醒每幾秒檢查一次，只放記憶體、不必每次讀資料庫 */
function currentAiTrack(): Promise<StrategyTrack> {
  if (!aiTrackMemo || Date.now() - aiTrackMemo.at > AI_TRACK_TTL_MS) {
    aiTrackMemo = { at: Date.now(), value: readLearningSummary().then((s) => aiTrack(s?.byCode)).catch(() => aiTrack(null)) };
  }
  return aiTrackMemo.value;
}

/** 每個策略過去的成績（id → 成績） */
async function tracksFor(userId: string, strategyIds: string[]): Promise<Map<string, StrategyTrack>> {
  const [strategies, indicators] = await Promise.all([listStrategies(userId), listIndicators(userId)]);
  const mine = strategies.filter((s) => strategyIds.includes(s.id));
  const out = new Map(await Promise.all(mine.map(async (s) => [s.id, strategyTrack(s.config, indicators, await readHistory(s.config, indicators))] as const)));
  if (strategyIds.includes(AI_STRATEGY_ID)) out.set(AI_STRATEGY_ID, await currentAiTrack());
  return out;
}

/** items 為空時的原因（API 欄位 emptyReason；休市不會讓 items 變空，休市時照最近一個交易日收盤計算） */
export const ALERT_EMPTY_REASONS = {
  "no-symbols": "追蹤名單是空的：手動輸入、關注清單、AI 建議名單、智能清單都沒有股票，或來源沒勾",
  "no-strategies": "沒有選要檢查的策略",
  "no-data": "名單裡的股票都抓不到資料，請稍後再試",
} as const;
export type AlertEmptyCode = keyof typeof ALERT_EMPTY_REASONS;
export const alertEmptyReason = (code: AlertEmptyCode, extra?: string | null) => ({ code, text: extra ? `${ALERT_EMPTY_REASONS[code]}；${extra}` : ALERT_EMPTY_REASONS[code] });

/** 即時提醒的一次檢查：追蹤名單裡每檔股票、每個策略「現在」的訊號（盤中用即時價補今天的日K），並回傳名單來源與清單內容 */
export async function checkAlerts(userId: string, cfg: AlertTrackConfig) {
  const now = new Date();
  const twStatus = getMarketStatus("TW", now);
  const marketOpen = twStatus === "open" || getMarketStatus("US", now) === "open";
  // 台股狀態（認得證交所休市日）：休市時訊號是最近一個交易日的收盤，basedOn 寫那一天
  const closedReason = twClosedReason(now);
  const twMarket = {
    status: twStatus,
    tradingDay: !closedReason,
    ...(closedReason ? { closedReason, basedOn: prevTwTradingDay(now) } : {}),
    nextTradingDay: nextTwTradingDay(now),
  };
  const tracked = await resolveTracked(userId, cfg);
  // AI 建議名單的移出原因（通知用）：只有追蹤 AI 名單時才讀，取最近 24 小時、每檔最新一筆
  const aiRemovals: AiRemovalInfo[] = [];
  if (cfg.trackAiPicks) {
    const since = Date.now() - 24 * 3_600_000;
    const seen = new Set<string>();
    for (const e of await readActionListLog().catch(() => [])) {
      if (e.event !== "remove" || Date.parse(e.at) < since || seen.has(e.symbol)) continue;
      seen.add(e.symbol);
      aiRemovals.push({ symbol: e.symbol, name: e.name, label: e.label, reason: e.reason ?? "", price: e.price, time: e.time });
    }
  }
  // 大盤閘門：本站暫停新的建議買進時，AI 策略的買進不當成有效訊號通知（跟今日建議名單同一個判斷）
  const marketPause = weakMarketPauseText(await getTaiexBelowMa(WEAK_MARKET_MA_DAYS).catch(() => null));
  const base = { at: now.toISOString(), marketOpen, twMarket, lists: tracked.lists, aiRemovals, marketPause, truncated: tracked.truncated, items: [] as AlertCheckItem[] };
  if (tracked.symbols.length === 0) {
    const aiPaused = cfg.trackAiPicks && marketPause && (tracked.lists.ai?.length ?? 0) === 0;
    return { ...base, emptyReason: alertEmptyReason("no-symbols", aiPaused ? `AI 建議名單目前是空的（${marketPause}）` : null) };
  }
  if (cfg.strategyIds.length === 0) return { ...base, emptyReason: alertEmptyReason("no-strategies") };
  const rows = await compareStrategies(userId, tracked.symbols, cfg.strategyIds, { days: 2, live: true, maxSymbols: ALERT_LIMITS.maxSymbols });
  if (rows.length === 0) return { ...base, emptyReason: alertEmptyReason("no-data") };
  const tracks = await tracksFor(userId, cfg.strategyIds);
  return {
    ...base,
    items: rows.map((r) => {
      const pause = r.market === "TW" ? marketPause : null;
      const lines: AlertLine[] = r.lines.map((l) => ({
        id: l.id, name: l.name, current: l.current, summary: l.summary, track: tracks.get(l.id),
        ...(l.unavailable ? { unavailable: true } : {}),
        ...(pause && l.id === AI_STRATEGY_ID && l.current === "buy" ? { paused: true } : {}),
      }));
      return {
        symbol: r.symbol,
        name: r.name,
        price: r.closes.at(-1) ?? null,
        error: r.error,
        allBuy: r.lines.length > 0 && r.lines.every((l) => l.current === "buy"),
        verdict: signalVerdict(lines),
        ...(pause && lines.some((l) => l.current === "buy") ? { marketPause: pause } : {}),
        from: tracked.sources[r.symbol] ?? [],
        lines,
      };
    }),
  };
}

export interface AlertCheckItem {
  symbol: string;
  name: string;
  price: number | null;
  error?: string;
  allBuy: boolean;
  verdict: string | null;
  marketPause?: string;
  from: TrackSource[];
  lines: AlertLine[];
}
