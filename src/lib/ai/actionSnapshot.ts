import { getActionBrief, getActionListForSnapshot, type ActionBrief } from "./actionBrief";
import { getQuotesBatch } from "@/lib/data/quoteBatch";
import { quoteRelayOrigin, relayGetJson } from "@/lib/data/quoteRelay";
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
 * - 存檔：交易日 09:30～13:30（GitHub 每 5 分鐘），存「使用者當下看到的那份」今日建議：在 GitHub 排程向正式站 GET /api/action-brief
 *   （服務金鑰；AI 解說層只在 Vercel 快取，排程自己讀不到），名單層（暫停前排名、大盤摘要）用同一份共用名單。之後同一天不再覆寫。
 *   新鮮度：名單要是當天 09:00 後算的、AI 解說要是當天 09:00 後寫的；不夠新就等下一輪，到 SNAPSHOT_FORCE_MIN 仍不夠新照存並在 missing 寫明缺什麼。
 *   （2026-12-31 FBcb7e68 退回：第一版 09:05 讀到 08:27 盤前名單、notChase／ai 空、basePrice 空。）
 * - 計分：基準＝存檔當天官方收盤（baseBasis="close"）；收盤還沒出來時先用存檔當下價（baseBasis="snapshot"，只顯示、不算報酬）；1／5／20 個交易日後的官方收盤算報酬，跟 0050 同期比超額；最大回撤＝期間內最低收盤相對基準。
 *   三組分開：picks（實際列出的建議買進）、wouldPick（大盤暫停時原本會列的前 ACTION_TOP 檔＝反事實）、notChase（不建議追的那檔）。
 * - 程式算、不經 AI；資料不足（還沒到期、日K抓不到）的不計，不當 0。
 */

export const ACTION_SNAPSHOT_KEEP_MS = 400 * 86400_000;
/** 反事實取暫停前排名前幾檔（今日建議平常列出的檔數；唯一來源 actionPicks.WOULD_PICK_TOP） */
export const ACTION_TOP = WOULD_PICK_TOP;
export const SNAPSHOT_HORIZONS = [1, 5, 20] as const;
const SNAPSHOT_FROM_MIN = 9 * 60 + 30;
/** 到這個時間名單／AI 解說仍不夠新，就照存並標明缺什麼（不讓一整天沒有存檔） */
const SNAPSHOT_FORCE_MIN = 11 * 60;
const FRESH_FROM = "09:00";
const BRIEF_RELAY_TIMEOUT_MS = 90_000;
const SNAPSHOT_UNTIL_MIN = 13 * 60 + 30;
const BENCH = "0050";

export interface ActionSnapshot {
  v: 1;
  day: string;
  takenAt: string;
  listAt: string;
  /** listAt 的台北日期（名單是哪一天算的） */
  listDate?: string;
  /** 名單或 AI 解說不夠新、到時限照存時寫明缺什麼；齊全是空陣列 */
  missing?: string[];
  /** 實際列出的建議買進 */
  picks: Array<{ symbol: string; name: string; label: string; confidence?: string }>;
  /** 大盤閘門暫停／縮量說明；沒有是 null */
  pause: string | null;
  /** 暫停時原本會列出的前 ACTION_TOP 檔（反事實）；沒暫停是空陣列 */
  wouldPick: Array<{ symbol: string; name: string }>;
  /** 暫停前完整排名（最多 20 檔，供查證） */
  uncapped: Array<{ symbol: string; name: string }>;
  notChase: { symbol: string; name: string } | null;
  /** notChase 是 null 的原因（漲幅榜無資料／沒有該避開的） */
  notChaseReason?: string;
  /** 存檔當下各檔價格（代號→價）；計分基準優先用當天官方收盤，收盤出來前用這個 */
  prices?: Record<string, number>;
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

/** 台北「YYYY-MM-DD HH:MM」 */
const taipeiStamp = (iso: string | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? new Date(t + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ") : "";
};

/** 使用者當下看到的今日建議：GitHub 排程向正式站拿（AI 解說層只在 Vercel 快取）；在 Vercel 上直接讀。 */
async function shownActionBrief(): Promise<ActionBrief | null> {
  if (quoteRelayOrigin()) return (await relayGetJson<{ actionBrief?: ActionBrief }>("/api/action-brief", BRIEF_RELAY_TIMEOUT_MS))?.actionBrief ?? null;
  return getActionBrief(false).catch(() => null);
}

/** 名單／AI 解說夠不夠新（當天 09:00 後）：回傳缺的項目，齊全是空陣列。純函式。 */
export function snapshotFreshness(day: string, brief: ActionBrief | null): string[] {
  if (!brief) return ["今日建議抓不到（正式站逾時或忙碌）"];
  const miss: string[] = [];
  const list = taipeiStamp(brief.listAt);
  if (!(list.slice(0, 10) === day && list.slice(11) >= FRESH_FROM)) miss.push(`名單不是今天盤中算的（listAt ${list || "無"}）`);
  const ai = taipeiStamp(brief.generatedAt);
  if (!brief.usedAi || !brief.model) miss.push("AI 解說沒有產生（程式版）");
  else if (!(ai.slice(0, 10) === day && ai.slice(11) >= FRESH_FROM)) miss.push(`AI 解說不是今天盤中寫的（${ai || "無"}）`);
  return miss;
}

/** 排程呼叫：交易日 09:30～13:30、今天還沒存檔 → 存使用者當下看到的那份。回傳簡短狀態。 */
export async function takeActionSnapshotDue(now = new Date()): Promise<string> {
  const day = taipeiDayKey(now);
  const { minute, iso } = taipeiParts(now);
  if (!isTwTradingDay(now) || minute < SNAPSHOT_FROM_MIN || minute > SNAPSHOT_UNTIL_MIN) return "skipped";
  if (await readDurable<ActionSnapshot>(snapshotKey(day)).catch(() => undefined)) return "already";
  const [brief, list] = await Promise.all([shownActionBrief(), getActionListForSnapshot(now).catch(() => null)]);
  if (!list) return "list-not-ready";
  const missing = snapshotFreshness(day, brief);
  if (missing.length && minute < SNAPSHOT_FORCE_MIN) return `waiting-fresh: ${missing.join("；")}`;

  // 結論以使用者看到的那份為準（picks、不追、暫停說明、名單時間）；暫停前排名與大盤摘要用同一份共用名單
  const picks = (brief?.picks ?? list.picks).map((p) => ({ symbol: p.symbol, name: p.name, label: p.label, ...(p.confidence ? { confidence: p.confidence } : {}) }));
  const pause = brief ? (brief.marketPause ?? brief.listCapNote ?? null) : list.pause;
  const notChaseSym = brief ? (brief.notChaseSymbol ?? null) : (list.notChase?.symbol ?? null);
  const wouldPick = wouldPickOf(pause, picks, list.uncapped);
  const symbols = [...new Set([...picks, ...wouldPick].map((p) => p.symbol).concat(notChaseSym ? [notChaseSym] : []))];
  const quotes = symbols.length ? await getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => []) : [];
  const prices: Record<string, number> = {};
  let notChaseName: string | null = list.notChase?.symbol === notChaseSym ? list.notChase.name : null;
  quotes.forEach((q, i) => {
    if (q && Number.isFinite(q.price) && q.price > 0) prices[symbols[i]] = q.price;
    if (q && symbols[i] === notChaseSym && !notChaseName) notChaseName = q.name;
  });
  const notChase = notChaseSym ? { symbol: notChaseSym, name: notChaseName ?? notChaseSym } : null;
  const listAt = brief?.listAt ?? list.listAt;
  const snap: ActionSnapshot = {
    v: 1,
    day,
    takenAt: iso,
    listAt,
    listDate: taipeiStamp(listAt).slice(0, 10),
    missing,
    picks,
    pause,
    wouldPick,
    uncapped: list.uncapped.slice(0, 20),
    notChase,
    ...(notChase ? {} : { notChaseReason: list.gainersAvailable ? "漲幅榜沒有該避開的標的（體質大多說得過去）" : "漲幅榜無資料" }),
    prices,
    indexSummary: list.indexSummary,
    ai: brief?.usedAi && brief.model ? { generatedAt: brief.generatedAt, model: brief.model.name ?? null, fellBackToLite: !!brief.fellBackToLite } : null,
    degradedReasons: list.degradedReasons,
  };
  await writeDurable(snapshotKey(day), snap, ACTION_SNAPSHOT_KEEP_MS);
  const index = (await readDurable<string[]>(INDEX_KEY).catch(() => undefined)) ?? [];
  if (!index.includes(day)) await writeDurable(INDEX_KEY, [...index, day].sort(), ACTION_SNAPSHOT_KEEP_MS);
  return missing.length ? `ok (missing: ${missing.join("；")})` : "ok";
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
  /** close＝存檔當天官方收盤（計分用）；snapshot＝收盤還沒出來，先放存檔當下價（只供參考，不算報酬）；null＝都沒有 */
  baseBasis: "close" | "snapshot" | null;
  baseDate: string;
  /** key＝天數；null＝還沒到期或資料不足 */
  results: Record<number, { endDate: string; endPrice: number; returnPct: number; benchPct: number | null; excessPct: number | null; maxDrawdownPct: number } | null>;
}

const official = (c: Candle[]) => c.filter((x) => !x.live).map((x) => ({ day: x.time.slice(0, 10), close: x.close }));
const r2 = (n: number) => Math.round(n * 100) / 100;

export function scoreItem(day: string, group: SnapshotGroup, s: { symbol: string; name: string }, candles: Candle[] | null, bench: Candle[] | null, snapshotPrice?: number): ScoredItem {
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
  const close = i0 >= 0 && bars[i0].close > 0 ? bars[i0].close : null;
  const snapPx = snapshotPrice && snapshotPrice > 0 ? snapshotPrice : null;
  return { day, group, symbol: s.symbol, name: s.name, basePrice: close ?? snapPx, baseBasis: close != null ? "close" : snapPx != null ? "snapshot" : null, baseDate: day, results };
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
  return cached(`action-snapshot-score:v3:${from ?? ""}:${to ?? ""}`, 30 * 60_000, async () => {
    const snaps = await readActionSnapshots(from, to);
    const want: Array<{ day: string; group: SnapshotGroup; s: { symbol: string; name: string }; px?: number }> = [];
    for (const sn of snaps) {
      const px = (sym: string) => sn.prices?.[sym];
      for (const p of sn.picks) want.push({ day: sn.day, group: "picks", s: p, px: px(p.symbol) });
      for (const p of sn.wouldPick) want.push({ day: sn.day, group: "wouldPick", s: p, px: px(p.symbol) });
      if (sn.notChase) want.push({ day: sn.day, group: "notChase", s: sn.notChase, px: px(sn.notChase.symbol) });
    }
    const symbols = [...new Set([BENCH, ...want.map((w) => w.s.symbol)])];
    const charts = new Map<string, Candle[] | null>();
    for (const sym of symbols) charts.set(sym, (await getChart(sym, "6m", "TW").catch(() => null))?.candles ?? null);
    const items = want.map((w) => scoreItem(w.day, w.group, w.s, charts.get(w.s.symbol) ?? null, charts.get(BENCH) ?? null, w.px));
    return { days: snaps.length, items, stats: aggregate(items), weeks: weeklyStats(items) };
  });
}
