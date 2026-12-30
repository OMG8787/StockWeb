import { peekActionAiModel, peekActionListForSnapshot } from "./actionBrief";
import { WOULD_PICK_TOP, wouldPickOf } from "./actionPicks";
import { getChart } from "@/lib/data/chart";
import { readDurable, writeDurable } from "@/lib/data/durable";
import { cached } from "@/lib/data/cache";
import type { Candle } from "@/lib/data/types";
import { isTwTradingDay } from "@/lib/marketStatus";
import { taipeiDayKey } from "@/lib/pollingSchedule";

/**
 * 今日建議逐日存檔與到期計分（FBcb7e68，2026-12-30 小奧：「每日快照 action-brief 完整結論…不可事後改寫；1/5/20 日逐檔計分、
 * 暫停日以原本名單做反事實對照、notChase 單獨計分」）。
 *
 * - 存檔：交易日 09:05～13:30 第一次排程（GitHub 每 5 分鐘）讀「已經算好」的今日建議名單（不重算）寫一份，之後同一天不再覆寫。
 * - 計分：基準＝存檔當天官方收盤；1／5／20 個交易日後的官方收盤算報酬，跟 0050 同期比超額；最大回撤＝期間內最低收盤相對基準。
 *   三組分開：picks（實際列出的建議買進）、wouldPick（大盤暫停時原本會列的前 ACTION_TOP 檔＝反事實）、notChase（不建議追的那檔）。
 * - 程式算、不經 AI；資料不足（還沒到期、日K抓不到）的不計，不當 0。
 */

export const ACTION_SNAPSHOT_KEEP_MS = 400 * 86400_000;
/** 反事實取暫停前排名前幾檔（今日建議平常列出的檔數；唯一來源 actionPicks.WOULD_PICK_TOP） */
export const ACTION_TOP = WOULD_PICK_TOP;
export const SNAPSHOT_HORIZONS = [1, 5, 20] as const;
const SNAPSHOT_FROM_MIN = 9 * 60 + 5;
const SNAPSHOT_UNTIL_MIN = 13 * 60 + 30;
const BENCH = "0050";

export interface ActionSnapshot {
  v: 1;
  day: string;
  takenAt: string;
  listAt: string;
  /** 實際列出的建議買進 */
  picks: Array<{ symbol: string; name: string; label: string; confidence?: string }>;
  /** 大盤閘門暫停／縮量說明；沒有是 null */
  pause: string | null;
  /** 暫停時原本會列出的前 ACTION_TOP 檔（反事實）；沒暫停是空陣列 */
  wouldPick: Array<{ symbol: string; name: string }>;
  /** 暫停前完整排名（最多 20 檔，供查證） */
  uncapped: Array<{ symbol: string; name: string }>;
  notChase: { symbol: string; name: string } | null;
  indexSummary: string;
  /** 撰寫解說的模型與時間（結論由程式規則算，模型只寫文字） */
  ai: { generatedAt: string; model: string | null; fellBackToLite: boolean } | null;
  degradedReasons: string[];
}

export const snapshotKey = (day: string) => `action-snapshot:v1:${day}`;
const INDEX_KEY = "action-snapshot:v1:index";

const taipeiParts = (now: Date) => {
  const t = new Date(now.getTime() + 8 * 3600_000);
  return { minute: t.getUTCHours() * 60 + t.getUTCMinutes(), iso: t.toISOString().slice(0, 19).replace("T", " ") };
};

/** 排程呼叫：交易日 09:05～13:30、今天還沒存檔、名單已算好 → 存一份。回傳簡短狀態。 */
export async function takeActionSnapshotDue(now = new Date()): Promise<string> {
  const day = taipeiDayKey(now);
  const { minute, iso } = taipeiParts(now);
  if (!isTwTradingDay(now) || minute < SNAPSHOT_FROM_MIN || minute > SNAPSHOT_UNTIL_MIN) return "skipped";
  if (await readDurable<ActionSnapshot>(snapshotKey(day)).catch(() => undefined)) return "already";
  const list = await peekActionListForSnapshot(day, "today");
  if (!list) return "list-not-ready";
  const ai = await peekActionAiModel(day, "today").catch(() => null);
  const snap: ActionSnapshot = {
    v: 1,
    day,
    takenAt: iso,
    listAt: list.listAt,
    picks: list.picks.map((p) => ({ symbol: p.symbol, name: p.name, label: p.label, ...(p.confidence ? { confidence: p.confidence } : {}) })),
    pause: list.pause,
    wouldPick: wouldPickOf(list.pause, list.picks, list.uncapped),
    uncapped: list.uncapped.slice(0, 20),
    notChase: list.notChase,
    indexSummary: list.indexSummary,
    ai,
    degradedReasons: list.degradedReasons,
  };
  await writeDurable(snapshotKey(day), snap, ACTION_SNAPSHOT_KEEP_MS);
  const index = (await readDurable<string[]>(INDEX_KEY).catch(() => undefined)) ?? [];
  if (!index.includes(day)) await writeDurable(INDEX_KEY, [...index, day].sort(), ACTION_SNAPSHOT_KEEP_MS);
  return "ok";
}

export async function readActionSnapshots(from = "0000-00-00", to = "9999-99-99"): Promise<ActionSnapshot[]> {
  const index = (await readDurable<string[]>(INDEX_KEY).catch(() => undefined)) ?? [];
  const days = index.filter((d) => d >= from && d <= to);
  const snaps = await Promise.all(days.map((d) => readDurable<ActionSnapshot>(snapshotKey(d)).catch(() => undefined)));
  return snaps.filter((s): s is ActionSnapshot => !!s);
}

// ============================================================
// 計分（純函式）
// ============================================================

export type SnapshotGroup = "picks" | "wouldPick" | "notChase";

export interface ScoredItem {
  day: string;
  group: SnapshotGroup;
  symbol: string;
  name: string;
  basePrice: number | null;
  baseDate: string;
  /** key＝天數；null＝還沒到期或資料不足 */
  results: Record<number, { endDate: string; endPrice: number; returnPct: number; benchPct: number | null; excessPct: number | null; maxDrawdownPct: number } | null>;
}

const official = (c: Candle[]) => c.filter((x) => !x.live).map((x) => ({ day: x.time.slice(0, 10), close: x.close }));
const r2 = (n: number) => Math.round(n * 100) / 100;

export function scoreItem(day: string, group: SnapshotGroup, s: { symbol: string; name: string }, candles: Candle[] | null, bench: Candle[] | null): ScoredItem {
  const bars = candles ? official(candles) : [];
  const bBars = bench ? official(bench) : [];
  const i0 = bars.findIndex((b) => b.day === day);
  const j0 = bBars.findIndex((b) => b.day === day);
  const results: ScoredItem["results"] = {};
  for (const h of SNAPSHOT_HORIZONS) {
    const end = i0 >= 0 ? bars[i0 + h] : undefined;
    if (!end || !(bars[i0].close > 0)) {
      results[h] = null;
      continue;
    }
    const base = bars[i0].close;
    const ret = (end.close / base - 1) * 100;
    const bEnd = j0 >= 0 ? bBars.find((b) => b.day === end.day) : undefined;
    const benchPct = bEnd && bBars[j0].close > 0 ? (bEnd.close / bBars[j0].close - 1) * 100 : null;
    const low = Math.min(...bars.slice(i0 + 1, i0 + h + 1).map((b) => b.close));
    results[h] = {
      endDate: end.day,
      endPrice: end.close,
      returnPct: r2(ret),
      benchPct: benchPct == null ? null : r2(benchPct),
      excessPct: benchPct == null ? null : r2(ret - benchPct),
      maxDrawdownPct: r2(Math.min(0, (low / base - 1) * 100)),
    };
  }
  return { day, group, symbol: s.symbol, name: s.name, basePrice: i0 >= 0 ? bars[i0].close : null, baseDate: day, results };
}

export interface GroupStat {
  group: SnapshotGroup;
  horizon: number;
  n: number;
  /** 報酬 > 0 的比例（%）；notChase 另看 avoidedPct */
  winRatePct: number | null;
  avgReturnPct: number | null;
  avgExcessPct: number | null;
  worstDrawdownPct: number | null;
  /** notChase：之後跑輸 0050 的比例（避開是對的） */
  avoidedPct?: number | null;
}

export function aggregate(items: ScoredItem[]): GroupStat[] {
  const out: GroupStat[] = [];
  for (const group of ["picks", "wouldPick", "notChase"] as const) {
    for (const h of SNAPSHOT_HORIZONS) {
      const rs = items.filter((i) => i.group === group).map((i) => i.results[h]).filter((x): x is NonNullable<typeof x> => !!x);
      const ex = rs.map((r) => r.excessPct).filter((x): x is number => x != null);
      const avg = (a: number[]) => (a.length ? r2(a.reduce((s, x) => s + x, 0) / a.length) : null);
      out.push({
        group,
        horizon: h,
        n: rs.length,
        winRatePct: rs.length ? r2((rs.filter((r) => r.returnPct > 0).length / rs.length) * 100) : null,
        avgReturnPct: avg(rs.map((r) => r.returnPct)),
        avgExcessPct: avg(ex),
        worstDrawdownPct: rs.length ? Math.min(...rs.map((r) => r.maxDrawdownPct)) : null,
        ...(group === "notChase" ? { avoidedPct: ex.length ? r2((ex.filter((x) => x < 0).length / ex.length) * 100) : null } : {}),
      });
    }
  }
  return out;
}

/** 存檔日所在週的週一（YYYY-MM-DD） */
export function weekStartOf(day: string): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  const dow = new Date(t).getUTCDay(); // 0＝週日
  return new Date(t - ((dow + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
}

export interface WeekStat {
  /** 週一日期 */
  week: string;
  /** 這週有存檔的交易日 */
  days: string[];
  stats: GroupStat[];
}

/** 每週檢視（FBcb7e68 需求 6）：依存檔日所在週分組，各組各天數的統計（同 aggregate；還沒到期的不計）。新到舊。 */
export function weeklyStats(items: ScoredItem[]): WeekStat[] {
  const byWeek = new Map<string, ScoredItem[]>();
  for (const it of items) {
    const w = weekStartOf(it.day);
    byWeek.set(w, [...(byWeek.get(w) ?? []), it]);
  }
  return [...byWeek.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([week, its]) => ({ week, days: [...new Set(its.map((i) => i.day))].sort(), stats: aggregate(its) }));
}

/** 讀檔＋抓日K＋計分（30 分鐘快取）：小奧每週檢視用 */
export async function actionSnapshotScore(from?: string, to?: string): Promise<{ days: number; items: ScoredItem[]; stats: GroupStat[]; weeks: WeekStat[] }> {
  return cached(`action-snapshot-score:v2:${from ?? ""}:${to ?? ""}`, 30 * 60_000, async () => {
    const snaps = await readActionSnapshots(from, to);
    const want: Array<{ day: string; group: SnapshotGroup; s: { symbol: string; name: string } }> = [];
    for (const sn of snaps) {
      for (const p of sn.picks) want.push({ day: sn.day, group: "picks", s: p });
      for (const p of sn.wouldPick) want.push({ day: sn.day, group: "wouldPick", s: p });
      if (sn.notChase) want.push({ day: sn.day, group: "notChase", s: sn.notChase });
    }
    const symbols = [...new Set([BENCH, ...want.map((w) => w.s.symbol)])];
    const charts = new Map<string, Candle[] | null>();
    for (const sym of symbols) charts.set(sym, (await getChart(sym, "6m", "TW").catch(() => null))?.candles ?? null);
    const items = want.map((w) => scoreItem(w.day, w.group, w.s, charts.get(w.s.symbol) ?? null, charts.get(BENCH) ?? null));
    return { days: snaps.length, items, stats: aggregate(items), weeks: weeklyStats(items) };
  });
}
