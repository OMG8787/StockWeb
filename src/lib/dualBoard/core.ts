import { createHash } from "node:crypto";
import type { StrategyConfig, StrategyDecision, UserIndicator } from "@/lib/strategy/engine";
import { INDICATOR_TYPE_MAP } from "@/lib/strategy/indicatorCatalog";
import { confidenceRank, ratingConfidence, VETO_FACETS } from "@/lib/ai/siteRating";
import { QUALIFY_MAX_AGAINST, QUALIFY_MIN_SUPPORT } from "@/lib/ai/actionScoring";
import type { StockRatingResult } from "@/lib/ai/stockRating";

/**
 * 小奧加權評分 × 本站綜合評等「雙榜」的純邏輯（2026-12-29 董峻宏：「開始做小奧加權評分雙榜」；
 * 需求 FBc40228e6527547f2／BP281b278b89db459f）。不抓資料、不寫資料庫——I/O 在 job.ts／store.ts。
 *
 * 唯一來源：
 *  - 小奧分數＝小奧帳號那個 score 模式策略的「當日快照」交給策略引擎 evaluateStrategy() 算（不另寫一份 12 項規則；
 *    小奧改權重＝改策略，雙榜隔天自動跟著，權重版本＝museVersionOf() 的雜湊）。
 *  - 系統分數＝getStockRating() 的結果（siteRating.ts），這裡只整理欄位、不重算。
 */

/** 股票池：全市場成交值前幾名。不是小奧提的 400：Vercel Active CPU 已超標、證交所對連續請求會限流（428／503），先 200；2026-12-29 Active CPU 30 天用到 98%，再縮為 60（池子上限 100），用量降下來再加回去。 */
export const DUAL_BOARD_POOL_TOP_N = 60;
/** 每個小奧模擬倉最多帶幾檔進股票池（來源可能是「全市場」這種上千檔的篩選） */
export const DUAL_BOARD_SIM_SOURCE_CAP = 20;
/** 股票池總上限（成交值前 N ∪ 今日建議 ∪ 小奧模擬倉；超過時依加入順序截斷） */
export const DUAL_BOARD_POOL_MAX = 100;
/** 雙榜各取前幾名（API、計分都用這個） */
export const DUAL_BOARD_TOP = 30;
/** 計分的持有交易日數 */
export const DUAL_BOARD_HORIZONS = [1, 5, 20] as const;
export type DualBoardHorizon = (typeof DUAL_BOARD_HORIZONS)[number];
/** 每次排程（warm-cache 每 5 分鐘一次）最多算幾檔；並行數跟模擬倉一樣保守（每檔本身會並行抓好幾個月份） */
export const DUAL_BOARD_BATCH = 20;
export const DUAL_BOARD_CONCURRENCY = 2;
/** 每次排程抓資料的時間預算（warm-cache maxDuration 120 秒，after() 繼續跑；留時間寫回） */
export const DUAL_BOARD_BUDGET_MS = 70_000;
/**
 * 計算時段（台北）：交易日 16:50 起建當日股票池並開始算——三大法人約 15:00～16:30 公布，小奧規則有「法人 5 日買超」；
 * 也避開 16:40 策略模擬倉收盤執行。沒算完可延續到隔天 08:00（盤前 08:30 模擬組合開工前收手）。09:00～13:30 盤中一律不跑。
 */
export const DUAL_BOARD_START_MIN = 16 * 60 + 50;
export const DUAL_BOARD_STOP_MIN = 8 * 60;
/** 個股代號：4 位數普通股（排除 00 開頭的 ETF、權證、特別股） */
export const DUAL_BOARD_STOCK_RE = /^[1-9]\d{3}$/;

// ============================================================
// 時段
// ============================================================

export type DualBoardPhase = "build" | "continue" | "idle";

/**
 * build＝交易日（週一～五）16:50 之後：可以建今天的股票池並計算；continue＝隔天 08:00 前：只延續還沒算完的那一天；
 * idle＝其餘時間（含 09:00～13:30 盤中）完全不做事、不碰資料庫。休市日由 job 用 0050 最後成交日判斷。
 */
export function dualBoardPhase(now: Date): DualBoardPhase {
  const tp = new Date(now.getTime() + 8 * 3600_000);
  const minutes = tp.getUTCHours() * 60 + tp.getUTCMinutes();
  const wd = tp.getUTCDay();
  if (minutes >= DUAL_BOARD_START_MIN) return wd >= 1 && wd <= 5 ? "build" : "continue";
  if (minutes < DUAL_BOARD_STOP_MIN) return "continue";
  return "idle";
}

// ============================================================
// 股票池
// ============================================================

export interface PoolMember {
  symbol: string;
  name: string;
  /** 當日成交值（元）；不是從成交值排行來的可能是 null */
  turnover: number | null;
  /** 來源（成交值前N／今日建議／小奧模擬倉：名稱） */
  from: string[];
}

export interface PoolSource {
  label: string;
  items: Array<{ symbol: string; name?: string; turnover?: number | null }>;
  /** 這個來源最多帶幾檔（沒給＝全部） */
  cap?: number;
}

/** 合併股票池：依來源順序去重，同一檔記下所有來源；只收台股普通股代號；總數上限 max。 */
export function mergePool(sources: PoolSource[], max = DUAL_BOARD_POOL_MAX): PoolMember[] {
  const out = new Map<string, PoolMember>();
  for (const src of sources) {
    let taken = 0;
    for (const it of src.items) {
      if (src.cap != null && taken >= src.cap) break;
      const sym = String(it.symbol ?? "").trim().toUpperCase();
      if (!DUAL_BOARD_STOCK_RE.test(sym)) continue;
      taken++;
      const cur = out.get(sym);
      if (cur) {
        if (!cur.from.includes(src.label)) cur.from.push(src.label);
        if (!cur.name && it.name) cur.name = it.name;
        if (it.turnover != null && (cur.turnover == null || it.turnover > cur.turnover)) cur.turnover = it.turnover;
        continue;
      }
      if (out.size >= max) continue;
      out.set(sym, { symbol: sym, name: it.name ?? "", turnover: it.turnover ?? null, from: [src.label] });
    }
  }
  return [...out.values()];
}

/** 建池時沒納入的來源（逾時、失敗）：之後的排程再補抓最多 DUAL_BOARD_REFILL_MAX 次 */
export interface PoolMissing {
  /** "action"＝今日建議；"sim:<模擬倉ID>"＝小奧某一倉的候選 */
  key: string;
  label: string;
  reason: string;
}
export const DUAL_BOARD_REFILL_MAX = 3;

/**
 * 補進股票池（純函式）：新來源的股票接在原股票池後面（總數上限 max），已在池裡的只補記來源。回傳新加入的代號（呼叫端放進 pending）。
 * 不動原股票池的順序與已算好的結果。
 */
export function addToPool(pool: PoolMember[], sources: PoolSource[], max = DUAL_BOARD_POOL_MAX): { pool: PoolMember[]; added: string[] } {
  const out = pool.map((p) => ({ ...p, from: [...p.from] }));
  const bySym = new Map(out.map((p) => [p.symbol, p]));
  const added: string[] = [];
  for (const m of mergePool(sources, Number.POSITIVE_INFINITY)) {
    const cur = bySym.get(m.symbol);
    if (cur) {
      for (const f of m.from) if (!cur.from.includes(f)) cur.from.push(f);
      if (!cur.name && m.name) cur.name = m.name;
      continue;
    }
    if (out.length >= max) continue;
    out.push(m);
    bySym.set(m.symbol, m);
    added.push(m.symbol);
  }
  return { pool: out, added };
}

/** 還要不要補抓沒納入的來源 */
export function needsRefill(day: Pick<DualBoardDay, "missing" | "refillTries">): boolean {
  return (day.missing?.length ?? 0) > 0 && (day.refillTries ?? 0) < DUAL_BOARD_REFILL_MAX;
}

// ============================================================
// 小奧策略快照與權重版本
// ============================================================

export interface MuseWeightItem {
  id: string;
  name: string;
  typeId: string;
  weight: number;
  /** 只靠日K就能逐日回測（需要法人、基本面、月營收、本站評等等的條件沒有完整逐日歷史，標 false） */
  backtestable: boolean;
}

export interface MuseSnapshot {
  strategyId: string;
  strategyName: string;
  userId: string;
  /** 權重版本＝策略設定（權重、門檻、各指標類型與參數）的雜湊；權重或參數一改就不同 */
  version: string;
  buyScore: number;
  /** 當天計算用的完整設定與參考指標（整天固定用這份，不受盤後改策略影響） */
  config: StrategyConfig;
  indicators: UserIndicator[];
  weights: MuseWeightItem[];
}

const sortObj = (o: Record<string, unknown>) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/** 權重版本雜湊（12 碼）：只看會影響分數與買進判斷的欄位 */
export function museVersionOf(cfg: StrategyConfig, indicators: UserIndicator[]): string {
  const ids = Object.keys(cfg.weights).sort();
  const byId = new Map(indicators.map((i) => [i.id, i]));
  const canon = {
    mode: cfg.mode,
    buyScore: cfg.buyScore,
    weights: ids.map((id) => [id, cfg.weights[id], byId.get(id)?.typeId ?? null, byId.get(id) ? sortObj(byId.get(id)!.params) : null]),
  };
  return createHash("sha1").update(JSON.stringify(canon)).digest("hex").slice(0, 12);
}

/** 哪些條件只靠日K就能逐日回測 */
export function isBacktestableType(typeId: string): boolean {
  const t = INDICATOR_TYPE_MAP.get(typeId);
  return !!t && t.needs.every((n) => n === "candles");
}

export function buildMuseSnapshot(s: { id: string; name: string; userId: string; config: StrategyConfig }, indicators: UserIndicator[]): MuseSnapshot {
  const byId = new Map(indicators.map((i) => [i.id, i]));
  const used = Object.keys(s.config.weights);
  const usedInds = used.map((id) => byId.get(id)).filter((x): x is UserIndicator => !!x);
  return {
    strategyId: s.id,
    strategyName: s.name,
    userId: s.userId,
    version: museVersionOf(s.config, indicators),
    buyScore: s.config.buyScore,
    config: s.config,
    indicators: usedInds.map((i) => ({ id: i.id, name: i.name, typeId: i.typeId, params: i.params })),
    weights: usedInds
      .map((i) => ({ id: i.id, name: i.name, typeId: i.typeId, weight: s.config.weights[i.id], backtestable: isBacktestableType(i.typeId) }))
      .sort((a, b) => b.weight - a.weight),
  };
}

// ============================================================
// 每檔結果
// ============================================================

/** [參考指標 id, 成立 1／不成立 0／缺資料 null, 當下數值說明] */
export type MuseHit = [string, 1 | 0 | null, string];

export interface MuseResult {
  /** 成立條件的權重和（缺資料的條件不計分，另列在 missing，不是當 0 分靜默帶過） */
  score: number;
  buy: boolean;
  hits: MuseHit[];
  /** 缺資料的條件名稱 */
  missing: string[];
  /** 缺資料的條件若全部成立最多還能加幾分（判斷「差一點」用） */
  missingWeight: number;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function museResultOf(d: StrategyDecision, cfg: StrategyConfig): MuseResult {
  const hits: MuseHit[] = d.hits.map((h) => [h.id, h.pass === true ? 1 : h.pass === false ? 0 : null, clip(h.detail ?? "", 48)]);
  const missingHits = d.hits.filter((h) => h.pass == null);
  return {
    score: Math.round(d.score * 100) / 100,
    buy: d.buy,
    hits,
    missing: missingHits.map((h) => h.name),
    missingWeight: Math.round(missingHits.reduce((a, h) => a + Math.max(0, cfg.weights[h.id] ?? 0), 0) * 100) / 100,
  };
}

export interface SystemResult {
  code: string;
  label: string;
  buy: boolean;
  support: number;
  against: number;
  /** 系統分數＝支持面向數 − 不支持面向數（評等本身沒有加權分，這裡不自創權重） */
  net: number;
  confidence: "高" | "中" | "低" | null;
  /** 排序用：高 0／中 1／低 2／沒有 3（siteRating.confidenceRank） */
  confRank: number;
  facets: Array<[string, string]>;
  reason: string;
  /** 翻轉確認中、今天資料指向的新結論（buy＝已達門檻待確認；avoid＝已轉弱待確認）；沒有＝null。舊資料沒有這欄，由 reason 推 */
  pendingTo?: "buy" | "avoid" | null;
}

/**
 * 系統結論的原因分類（FB7e4c93，2026-12-30：2379 支持 3、不支持 0，系統只是在等連續 2 日確認，雙榜卻標「分歧」）：
 * anti_flip_pending＝今天已達買進門檻、等下一交易日確認（1/2）；flip_out_pending＝公布仍是建議買進、但今天資料已不達門檻（1/2）；
 * veto＝技術面不支持一票否決；chips_against＝三大法人賣超；below_threshold＝支持／不支持數未達門檻；buy＝建議買進。
 */
export type SystemStatusKind = "buy" | "anti_flip_pending" | "flip_out_pending" | "veto" | "chips_against" | "below_threshold";
export interface SystemStatus {
  kind: SystemStatusKind;
  text: string;
  /** 翻轉確認進度（目前規則連續 2 日，待確認的都是 1/2） */
  progress?: string;
}

const verdictOf = (s: SystemResult, prefix: string) => s.facets.find(([n]) => n.startsWith(prefix))?.[1];

/** 唯一來源：雙榜分歧、API、頁面都用這支分類系統結論（舊資料沒有 pendingTo 時從 reason 文字推） */
export function systemStatusOf(s: SystemResult): SystemStatus {
  const pendingTo =
    s.pendingTo !== undefined
      ? s.pendingTo
      : !s.buy && /今天已達買進門檻|今天的資料指向未持有「建議買進/.test(s.reason)
      ? "buy"
      : s.buy && /連續 2 個交易日確認/.test(s.reason)
      ? "avoid"
      : null;
  if (!s.buy && pendingTo === "buy")
    return { kind: "anti_flip_pending", progress: "1/2", text: "系統待確認（今天已達買進門檻，確認進度 1/2，下一個交易日仍達標就改判建議買進）" };
  if (s.buy && pendingTo === "avoid")
    return { kind: "flip_out_pending", progress: "1/2", text: "系統待確認轉弱（公布仍是建議買進，但今天資料已不達門檻，確認進度 1/2）" };
  if (s.buy) return { kind: "buy", text: "建議買進" };
  const vetoed = VETO_FACETS.filter((v) => verdictOf(s, v) === "不支持");
  if (vetoed.length) return { kind: "veto", text: `${vetoed.join("、")}不支持，本站一票否決` };
  if (verdictOf(s, "籌碼面") === "不支持") return { kind: "chips_against", text: "三大法人賣超（籌碼面不支持），本站不列為買進" };
  return {
    kind: "below_threshold",
    text: `支持 ${s.support} 項、不支持 ${s.against} 項，未達本站買進門檻（至少 ${QUALIFY_MIN_SUPPORT} 項支持、不支持最多 ${QUALIFY_MAX_AGAINST} 項）`,
  };
}

export function systemResultOf(r: StockRatingResult): SystemResult {
  const pending = r.rating.confirmState?.pending;
  return {
    pendingTo: pending ? (pending.code === "buy" ? "buy" : "avoid") : null,
    code: r.rating.code,
    label: clip(r.rating.label, 80),
    buy: r.rating.code === "buy",
    support: r.rating.supportCount,
    against: r.rating.againstCount,
    net: r.rating.supportCount - r.rating.againstCount,
    confidence: ratingConfidence(r.rating)?.level ?? null,
    confRank: confidenceRank(r.rating),
    facets: r.facets.map((f) => [f.name, f.verdict]),
    reason: clip(r.rating.reason, 160),
  };
}

export interface BoardEntry {
  symbol: string;
  name: string;
  turnover: number | null;
  from: string[];
  /** 當日收盤（日K最後一根，日期要等於紀錄日） */
  close: number | null;
  /** null＝缺資料（原因見 museError），不是 0 分 */
  muse: MuseResult | null;
  museError?: string;
  system: SystemResult | null;
  systemError?: string;
}

// ============================================================
// 每日紀錄
// ============================================================

export interface DualBoardDay {
  v: 1;
  /** 資料日（最新收盤交易日，台北） */
  date: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  muse: MuseSnapshot;
  /** 系統評等版本（stockRating 快取版本） */
  systemVersion: string;
  pool: PoolMember[];
  /** 還沒算的代號（依股票池順序） */
  pending: string[];
  entries: Record<string, BoardEntry>;
  /** 股票池來源的備註（某個來源失敗、截斷…） */
  notes: string[];
  /** 還沒納入的來源（之後排程補抓；補到或補滿 DUAL_BOARD_REFILL_MAX 次就不再試）；舊紀錄沒有 */
  missing?: PoolMissing[];
  /** 已補抓幾次 */
  refillTries?: number;
  /** 當日收盤價（全市場報價表；股票池＋過去 25 天上榜股票），計分用 */
  closes: Record<string, number>;
  /** 0050 當日收盤 */
  bench: number | null;
}

/** 計分用的精簡每日摘要（一天一筆；收盤價含股票池與過去 25 天上榜股票，之後計算 1／5／20 日報酬用） */
export interface DualBoardSummary {
  v: 1;
  date: string;
  complete: boolean;
  museVersion: string;
  systemVersion: string;
  /** 小奧榜前 N：[代號, 分數, 是否達買進門檻] */
  muse: Array<[string, number, boolean]>;
  /** 系統榜前 N：[代號, 淨支持數, 是否建議買進] */
  system: Array<[string, number, boolean]>;
  closes: Record<string, number>;
  /** 0050 當日收盤 */
  bench: number | null;
}

export function progressOf(day: DualBoardDay): { done: number; total: number; pending: number; complete: boolean } {
  const total = day.pool.length;
  return { done: total - day.pending.length, total, pending: day.pending.length, complete: day.pending.length === 0 };
}

// ============================================================
// 雙榜與分歧
// ============================================================

const byTurnover = (a: BoardEntry, b: BoardEntry) => (b.turnover ?? -1) - (a.turnover ?? -1) || a.symbol.localeCompare(b.symbol);

/** 小奧榜：分數高到低（同分看成交值）；缺資料（muse＝null）的不排 */
export function museBoard(entries: BoardEntry[], top = DUAL_BOARD_TOP): BoardEntry[] {
  return entries.filter((e) => e.muse).sort((a, b) => b.muse!.score - a.muse!.score || byTurnover(a, b)).slice(0, top);
}

/** 系統榜：建議買進在前 → 把握程度高到低 → 淨支持數 → 成交值；沒有評等的不排 */
export function systemBoard(entries: BoardEntry[], top = DUAL_BOARD_TOP): BoardEntry[] {
  return entries
    .filter((e) => e.system)
    .sort((a, b) => Number(b.system!.buy) - Number(a.system!.buy) || a.system!.confRank - b.system!.confRank || b.system!.net - a.system!.net || byTurnover(a, b))
    .slice(0, top);
}

export interface Divergence {
  /** 小奧達買進門檻、系統先不要買（真分歧：否決、不支持或未達門檻） */
  museOnly: BoardEntry[];
  /** 系統建議買進、小奧未達門檻（真分歧） */
  systemOnly: BoardEntry[];
  /** 看起來不同、其實只是系統在等連續 2 日確認（FB7e4c93）：小奧買＋系統已達門檻待確認，或系統待轉弱＋小奧不買 */
  pendingConfirm: BoardEntry[];
}

/** 分歧清單：兩邊都有結果才比（缺資料的一邊不算分歧）；各自依自己的排序。翻轉確認中的另列 pendingConfirm，不算真分歧 */
export function divergence(entries: BoardEntry[], top = DUAL_BOARD_TOP): Divergence {
  const both = entries.filter((e) => e.muse && e.system);
  const pendingKind = (e: BoardEntry) => systemStatusOf(e.system!).kind;
  const museOnlyAll = both.filter((e) => e.muse!.buy && !e.system!.buy);
  const systemOnlyAll = both.filter((e) => e.system!.buy && !e.muse!.buy);
  const isPending = (e: BoardEntry) => pendingKind(e) === "anti_flip_pending" || pendingKind(e) === "flip_out_pending";
  return {
    museOnly: museBoard(museOnlyAll.filter((e) => !isPending(e)), top),
    systemOnly: systemBoard(systemOnlyAll.filter((e) => !isPending(e)), top),
    pendingConfirm: museBoard([...museOnlyAll, ...systemOnlyAll].filter(isPending), top),
  };
}

export function summaryOf(day: DualBoardDay, top = DUAL_BOARD_TOP): DualBoardSummary {
  const entries = Object.values(day.entries);
  return {
    v: 1,
    date: day.date,
    complete: day.pending.length === 0,
    museVersion: day.muse.version,
    systemVersion: day.systemVersion,
    muse: museBoard(entries, top).map((e) => [e.symbol, e.muse!.score, e.muse!.buy]),
    system: systemBoard(entries, top).map((e) => [e.symbol, e.system!.net, e.system!.buy]),
    closes: day.closes,
    bench: day.bench,
  };
}

// ============================================================
// 分批計算（時間預算）
// ============================================================

/**
 * 依序處理 pending：最多 limit 檔、並行 concurrency；超過 deadline 就不再開始新的一檔（已開始的做完）。
 * 回傳這次做完的結果與剩下的代號（順序不變）。
 */
export async function processBatch<R>(
  pending: string[],
  opts: { limit: number; concurrency: number; deadline: number; now?: () => number; run: (symbol: string) => Promise<R> },
): Promise<{ done: Map<string, R>; remaining: string[] }> {
  const now = opts.now ?? Date.now;
  const queue = pending.slice(0, opts.limit);
  const done = new Map<string, R>();
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(opts.concurrency, queue.length)) }, async () => {
      while (i < queue.length && now() <= opts.deadline) {
        const sym = queue[i++];
        done.set(sym, await opts.run(sym));
      }
    }),
  );
  return { done, remaining: pending.filter((s) => !done.has(s)) };
}

// ============================================================
// 計分（1／5／20 日）
// ============================================================

export interface HorizonStats {
  horizon: number;
  /** 已滿期樣本數 */
  n: number;
  /** 報酬 > 0 的比例（%） */
  winRate: number | null;
  avgReturn: number | null;
  /** 平均超額＝個股報酬 − 同期 0050 報酬（百分點） */
  avgExcess: number | null;
  /** 超額 > 0 的比例（%） */
  beatRate: number | null;
  /** 持有期間最大回撤（以起點收盤為準，期間最低收盤；%，≤0）：平均與最差 */
  avgMaxDrawdown: number | null;
  worstDrawdown: number | null;
  /** 缺收盤價跳過的筆數 */
  skipped: number;
}

export interface BoardScore {
  board: "muse" | "system";
  /** top＝前 N 名全部；buy＝其中達買進門檻／建議買進的 */
  subset: "top" | "buy";
  /** all＝不分版本；其餘＝權重版本雜湊（小奧）或評等版本（系統） */
  version: string;
  days: number;
  horizons: HorizonStats[];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const mean = (a: number[]) => (a.length ? round2(a.reduce((s, x) => s + x, 0) / a.length) : null);
const pctOf = (k: number, n: number) => (n ? round2((k / n) * 100) : null);

interface Sample {
  ret: number;
  excess: number | null;
  mdd: number;
}

/** 單筆：第 i 天收盤買、第 i+h 個紀錄日收盤結算（紀錄日＝有雙榜紀錄的交易日） */
export function pickOutcome(days: DualBoardSummary[], i: number, symbol: string, h: number): Sample | "skip" | "pending" {
  if (i + h >= days.length) return "pending";
  const entry = days[i].closes[symbol];
  if (!(entry > 0)) return "skip";
  let minClose = entry;
  for (let k = i + 1; k <= i + h; k++) {
    const c = days[k].closes[symbol];
    if (!(c > 0)) return "skip";
    minClose = Math.min(minClose, c);
  }
  const exit = days[i + h].closes[symbol];
  const ret = (exit / entry - 1) * 100;
  const b0 = days[i].bench;
  const b1 = days[i + h].bench;
  const excess = b0 && b1 ? ret - (b1 / b0 - 1) * 100 : null;
  return { ret, excess, mdd: Math.min(0, (minClose / entry - 1) * 100) };
}

/** 雙方並列的計分：每個榜 × 前N／只算買進 × 版本（all＋各版本）× 1／5／20 日。days 要舊到新、每天一筆。 */
export function scoreBoards(days: DualBoardSummary[], horizons: readonly number[] = DUAL_BOARD_HORIZONS): BoardScore[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const out: BoardScore[] = [];
  for (const board of ["muse", "system"] as const) {
    const versionOf = (d: DualBoardSummary) => (board === "muse" ? d.museVersion : d.systemVersion);
    const versions = ["all", ...new Set(sorted.filter((d) => d.complete).map(versionOf))];
    for (const subset of ["top", "buy"] as const) {
      for (const version of versions) {
        const idx = sorted.map((d, i) => (d.complete && (version === "all" || versionOf(d) === version) ? i : -1)).filter((i) => i >= 0);
        const horizonsOut: HorizonStats[] = horizons.map((h) => {
          const samples: Sample[] = [];
          let skipped = 0;
          for (const i of idx) {
            const picks = (board === "muse" ? sorted[i].muse : sorted[i].system).filter((p) => subset === "top" || p[2]);
            for (const [sym] of picks) {
              const o = pickOutcome(sorted, i, sym, h);
              if (o === "pending") continue;
              if (o === "skip") skipped++;
              else samples.push(o);
            }
          }
          const ex = samples.map((s) => s.excess).filter((x): x is number => x != null);
          return {
            horizon: h,
            n: samples.length,
            winRate: pctOf(samples.filter((s) => s.ret > 0).length, samples.length),
            avgReturn: mean(samples.map((s) => s.ret)),
            avgExcess: mean(ex),
            beatRate: pctOf(ex.filter((x) => x > 0).length, ex.length),
            avgMaxDrawdown: mean(samples.map((s) => s.mdd)),
            worstDrawdown: samples.length ? round2(Math.min(...samples.map((s) => s.mdd))) : null,
            skipped,
          };
        });
        out.push({ board, subset, version, days: idx.length, horizons: horizonsOut });
      }
    }
  }
  return out;
}

/** 收盤價要記哪些代號：今天的股票池＋過去幾天上榜的（之後算 1／5／20 日報酬才有連續收盤） */
export function trackedSymbols(pool: PoolMember[], recent: DualBoardSummary[]): Set<string> {
  const s = new Set(pool.map((p) => p.symbol));
  for (const d of recent) for (const [sym] of [...d.muse, ...d.system]) s.add(sym);
  return s;
}
