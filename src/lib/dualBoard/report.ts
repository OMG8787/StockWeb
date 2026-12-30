import {
  divergence,
  DUAL_BOARD_HORIZONS,
  DUAL_BOARD_TOP,
  museBoard,
  progressOf,
  scoreBoards,
  systemBoard,
  type BoardEntry,
  type BoardScore,
  type DualBoardDay,
  systemStatusOf,
  type SystemStatus,
} from "./core";
import { readDay, readLatestDate, readSummaries } from "./store";

/**
 * 雙榜的對外檢視（API /api/agent/dual-board 與 /scoreboard/dual 頁共用同一份組裝，不各算各的）。
 * 精簡輸出：小奧只讀這份就有雙榜前 30、分歧理由、進度與版本，不用逐檔查（省 token）。
 */

/** 樣本少於這個數，統計標「樣本不足」 */
export const DUAL_BOARD_MIN_SAMPLES = 30;

export interface BoardRow {
  rank: number;
  symbol: string;
  name: string;
  close: number | null;
  turnover: number | null;
  from: string[];
  muse: {
    score: number;
    buy: boolean;
    /** 成立的條件（名稱＋權重） */
    passed: Array<{ name: string; weight: number }>;
    /** 缺資料的條件（不計分、不當 0 分） */
    missing: string[];
    missingWeight: number;
    /** 逐項命中（只有分歧清單附，名稱、權重、成立／不成立／缺資料、當下數值） */
    hits?: Array<{ name: string; weight: number; pass: boolean | null; detail: string }>;
  } | null;
  museError?: string;
  system: {
    code: string;
    label: string;
    buy: boolean;
    support: number;
    against: number;
    net: number;
    confidence: "高" | "中" | "低" | null;
    /** 結論原因分類（anti_flip_pending／flip_out_pending／veto／chips_against／below_threshold／buy）與一句說明 */
    status: SystemStatus;
    facets?: Record<string, string>;
    reason?: string;
  } | null;
  systemError?: string;
}

export interface DualBoardView {
  date: string;
  progress: { done: number; total: number; pending: number; complete: boolean };
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  museStrategy: { id: string; name: string; version: string; buyScore: number; weights: Array<{ name: string; weight: number; backtestable: boolean }> };
  systemVersion: string;
  museBoard: BoardRow[];
  systemBoard: BoardRow[];
  divergence: { museOnly: BoardRow[]; systemOnly: BoardRow[]; pendingConfirm: BoardRow[] };
  dataGaps: { museMissing: number; museIncomplete: number; systemMissing: number; notBacktestable: string[] };
  /** missing＝還沒納入的來源（「名稱（原因）」；之後排程補抓，補滿次數仍沒有就放棄）；refillTries＝已補抓次數 */
  pool: { total: number; bySource: Record<string, number>; missing: string[]; refillTries: number };
  notes: string[];
  note: string;
}

export function rowOf(day: DualBoardDay, e: BoardEntry, rank: number, detailed: boolean): BoardRow {
  const meta = new Map(day.muse.weights.map((w) => [w.id, w]));
  const m = e.muse;
  return {
    rank,
    symbol: e.symbol,
    name: e.name,
    close: e.close,
    turnover: e.turnover,
    from: e.from,
    muse: m
      ? {
          score: m.score,
          buy: m.buy,
          passed: m.hits.filter((h) => h[1] === 1).map((h) => ({ name: meta.get(h[0])?.name ?? h[0], weight: meta.get(h[0])?.weight ?? 0 })),
          missing: m.missing,
          missingWeight: m.missingWeight,
          ...(detailed
            ? { hits: m.hits.map((h) => ({ name: meta.get(h[0])?.name ?? h[0], weight: meta.get(h[0])?.weight ?? 0, pass: h[1] == null ? null : h[1] === 1, detail: h[2] })) }
            : {}),
        }
      : null,
    ...(e.museError ? { museError: e.museError } : {}),
    system: e.system
      ? {
          code: e.system.code,
          label: e.system.label,
          buy: e.system.buy,
          support: e.system.support,
          against: e.system.against,
          net: e.system.net,
          confidence: e.system.confidence,
          status: systemStatusOf(e.system),
          ...(detailed ? { facets: Object.fromEntries(e.system.facets), reason: e.system.reason } : {}),
        }
      : null,
    ...(e.systemError ? { systemError: e.systemError } : {}),
  };
}

export function boardView(day: DualBoardDay, top = DUAL_BOARD_TOP): DualBoardView {
  const entries = Object.values(day.entries);
  const div = divergence(entries, top);
  const bySource: Record<string, number> = {};
  for (const p of day.pool) for (const f of p.from) bySource[f] = (bySource[f] ?? 0) + 1;
  const pr = progressOf(day);
  return {
    date: day.date,
    progress: pr,
    createdAt: day.createdAt,
    updatedAt: day.updatedAt,
    completedAt: day.completedAt,
    museStrategy: {
      id: day.muse.strategyId,
      name: day.muse.strategyName,
      version: day.muse.version,
      buyScore: day.muse.buyScore,
      weights: day.muse.weights.map((w) => ({ name: w.name, weight: w.weight, backtestable: w.backtestable })),
    },
    systemVersion: day.systemVersion,
    museBoard: museBoard(entries, top).map((e, i) => rowOf(day, e, i + 1, false)),
    systemBoard: systemBoard(entries, top).map((e, i) => rowOf(day, e, i + 1, false)),
    divergence: {
      museOnly: div.museOnly.map((e, i) => rowOf(day, e, i + 1, true)),
      systemOnly: div.systemOnly.map((e, i) => rowOf(day, e, i + 1, true)),
      pendingConfirm: div.pendingConfirm.map((e, i) => rowOf(day, e, i + 1, true)),
    },
    dataGaps: {
      museMissing: entries.filter((e) => !e.muse).length,
      museIncomplete: entries.filter((e) => e.muse && e.muse.missing.length > 0).length,
      systemMissing: entries.filter((e) => !e.system).length,
      notBacktestable: day.muse.weights.filter((w) => !w.backtestable).map((w) => w.name),
    },
    pool: { total: day.pool.length, bySource, missing: (day.missing ?? []).map((m) => `${m.label}（${m.reason}）`), refillTries: day.refillTries ?? 0 },
    notes: day.notes,
    note: pr.complete
      ? "雙方都只在同一份股票池、同一天收盤資料上打分。小奧分數＝策略引擎依小奧策略當日快照計算；系統＝本站綜合評等（getStockRating）。缺資料的條件列在 missing、不計分（不是 0 分）。"
      : `計算中（${pr.done}/${pr.total}）：交易日 16:50 起每 5 分鐘算一批，榜單只含已算完的股票。`,
  };
}

/** 讀某一天（沒給＝最近一天）的雙榜；沒有紀錄回 null */
export async function readBoardView(date?: string | null, top = DUAL_BOARD_TOP): Promise<DualBoardView | null> {
  const d = date || (await readLatestDate());
  if (!d) return null;
  const day = await readDay(d);
  return day ? boardView(day, top) : null;
}

export interface DualBoardScoreView {
  days: number;
  firstDate: string | null;
  lastDate: string | null;
  horizons: readonly number[];
  minSamples: number;
  /** smallSample＝最短期（1 日）已滿期樣本仍少於 minSamples；各期另看 horizons[].n */
  scores: Array<BoardScore & { smallSample: boolean }>;
  /** 各版本第一天與最後一天（權重版本可查） */
  versions: Array<{ board: "muse" | "system"; version: string; firstDate: string; lastDate: string; days: number }>;
  note: string;
}

export async function readScoreView(): Promise<DualBoardScoreView> {
  const sums = await readSummaries();
  const complete = sums.filter((s) => s.complete);
  const versions: DualBoardScoreView["versions"] = [];
  for (const board of ["muse", "system"] as const) {
    const map = new Map<string, string[]>();
    for (const s of complete) {
      const v = board === "muse" ? s.museVersion : s.systemVersion;
      map.set(v, [...(map.get(v) ?? []), s.date]);
    }
    for (const [version, dates] of map) versions.push({ board, version, firstDate: dates[0], lastDate: dates.at(-1)!, days: dates.length });
  }
  return {
    days: complete.length,
    firstDate: complete[0]?.date ?? null,
    lastDate: complete.at(-1)?.date ?? null,
    horizons: DUAL_BOARD_HORIZONS,
    minSamples: DUAL_BOARD_MIN_SAMPLES,
    scores: scoreBoards(sums).map((s) => ({ ...s, smallSample: (s.horizons[0]?.n ?? 0) < DUAL_BOARD_MIN_SAMPLES })),
    versions,
    note:
      "起點＝紀錄日收盤（雙方同池同日），第 N 個紀錄日收盤結算；超額＝個股報酬 − 同期 0050 報酬；最大回撤＝持有期間最低收盤相對起點。subset：top＝前 30 名全部、buy＝其中達買進門檻／建議買進。舊版本成績保留，version＝all 是不分版本合計。",
  };
}
