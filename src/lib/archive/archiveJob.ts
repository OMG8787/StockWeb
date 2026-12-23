import { readRatingLog } from "@/lib/ai/ratingLog";
import { readRecLedger } from "@/lib/ai/recLedger";
import { redis } from "@/lib/data/kv";
import { listFeedback } from "@/lib/feedbackStore";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { readSimArchive } from "@/lib/simPortfolio/archive";
import { readApiLogDay } from "./apiLog";
import { readCommDay } from "./commLog";
import { archiveAppend, archiveConfigured, type ArchiveRow } from "./gasClient";
import { ARCHIVE_DONE_PREFIX, DISCREPANCY_PREFIX, USAGE_LIST_KEY, shiftDay } from "./keys";
import { readRedisUsage } from "./usage";

/**
 * 每日歸檔：把「已結束的台北日」的紀錄整批寫進紀錄庫（試算表），永久保存。
 * 重跑安全：每列都有 Uid（日期＋序號／ID），紀錄庫遇到重複的 Uid 會略過。
 * 只在紀錄庫有設定時執行；沒設定時紀錄只留在 Redis（API 紀錄 14 天後到期——所以設定紀錄庫是必要的）。
 */

const tryRead = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    console.warn("[archive] 讀取失敗", (err as Error).message);
    return fallback;
  }
};

const taipeiDay = (iso: string) => (iso ? new Date(new Date(iso).getTime() + 8 * 3_600_000).toISOString().slice(0, 10) : "");

export async function buildDayRows(day: string): Promise<Record<string, ArchiveRow[]>> {
  const rows: Record<string, ArchiveRow[]> = { ApiLog: [], CommLog: [], DataDiscrepancy: [], FeedbackArchive: [], HistoryArchive: [] };

  (await tryRead(() => readApiLogDay(day), [])).forEach((e, i) =>
    rows.ApiLog.push({ Uid: `${day}-${i}`, Day: e.day, At: e.at, KeyLast4: e.keyLast4, Account: e.account, UserId: e.userId, Method: e.method, Path: e.path, Query: e.query, Ip: e.ip, Ua: e.ua }),
  );

  (await tryRead(() => readCommDay(day), [])).forEach((e, i) =>
    rows.CommLog.push({ Uid: `${day}-${i}`, Day: day, At: e.at, Actor: e.actor, Account: e.account, Name: e.name, Method: e.method, Path: e.path, Query: e.query, Status: String(e.status), Request: e.request, Response: e.response }),
  );

  const disc = redis ? await tryRead(() => redis!.lrange<unknown>(`${DISCREPANCY_PREFIX}${day}`, 0, -1), []) : [];
  disc.forEach((raw, i) => {
    let o: Record<string, unknown> = {};
    if (typeof raw === "string") {
      try {
        o = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        o = { note: raw };
      }
    } else if (raw && typeof raw === "object") o = raw as Record<string, unknown>;
    const s = (v: unknown) => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
    rows.DataDiscrepancy.push({
      Uid: `${day}-${i}`,
      Day: day,
      At: s(o.at ?? o.time),
      Symbol: s(o.symbol),
      Field: s(o.field),
      Sources: s(o.sources ?? o.values),
      Note: s(o.note ?? o.message),
      Severity: s(o.severity),
      Raw: JSON.stringify(o).slice(0, 4000),
    });
  });

  const fb = await tryRead(() => listFeedback(3000), []);
  fb.filter((f) => f.date === day || taipeiDay(f.resolvedAt) === day || taipeiDay(f.confirmedAt) === day || f.resolvedAt?.slice(0, 10) === day || f.confirmedAt?.slice(0, 10) === day).forEach((f) =>
    rows.FeedbackArchive.push({
      Uid: `${day}-${f.id}`, Day: day, Id: f.id, At: f.atTaipei, Rating: f.rating, Category: f.category ?? "", Status: f.status, Confirm: f.confirm,
      Account: f.account ?? "", Name: f.name ?? "", Symbol: f.symbol ?? "", Page: f.page ?? "", Model: f.model ?? "",
      Question: f.question, Answer: f.answer, Reason: f.reason ?? "", ResolveNote: f.resolveNote, AdminNote: f.adminNote,
    }),
  );

  const ratings = await tryRead(() => readRatingLog(day, day), []);
  if (ratings.length) {
    const byLabel: Record<string, number> = {};
    ratings.forEach((r) => (byLabel[r.label] = (byLabel[r.label] ?? 0) + 1));
    rows.HistoryArchive.push({ Uid: `${day}-rating-log`, Day: day, Kind: "rating-log", Summary: { count: ratings.length, byLabel } });
  }
  const ledger = await tryRead(() => readRecLedger(), null);
  if (ledger) {
    const todays = ledger.entries.filter((e) => taipeiDay(e.at) === day);
    if (todays.length) rows.HistoryArchive.push({ Uid: `${day}-rec-ledger`, Day: day, Kind: "rec-ledger", Summary: { count: todays.length, symbols: todays.map((e) => (e as { symbol?: string }).symbol).filter(Boolean).slice(0, 60) } });
  }
  const sim = await tryRead(() => readSimArchive("daily", day.slice(0, 7)), []);
  const simDay = sim.filter((d) => d.day === day).slice(-1)[0];
  if (simDay) {
    rows.HistoryArchive.push({ Uid: `${day}-sim-portfolio`, Day: day, Kind: "sim-portfolio", Summary: { nav: simDay.nav, cash: simDay.cash, index: simDay.index, holdings: simDay.holdings.map((h) => ({ symbol: h.symbol, shares: h.shares, price: h.price, pnl: h.pnl })) } });
  }
  return rows;
}

export interface ArchiveDayResult {
  day: string;
  counts: Record<string, { added: number; skipped: number }>;
  errors: string[];
}

export async function archiveDay(day: string): Promise<ArchiveDayResult> {
  const out: ArchiveDayResult = { day, counts: {}, errors: [] };
  const rows = await buildDayRows(day);
  for (const [table, list] of Object.entries(rows)) {
    if (!list.length) continue;
    try {
      const r = await archiveAppend(table as "ApiLog", list);
      if (r) out.counts[table] = r;
    } catch (err) {
      out.errors.push(`${table}：${(err as Error).message}`);
    }
  }
  return out;
}

/** 今天的用量：寫 Redis 清單（網站的用量圖用）＋紀錄庫 DbUsage。 */
export async function archiveUsage(day: string, sheetCells: number | null, sheetPercent: number | null): Promise<void> {
  const u = await readRedisUsage();
  const row = { day, at: new Date().toISOString(), redisKeys: u.keys, redisBytes: u.usedBytes, redisLimitBytes: u.limitBytes, sheetCells, sheetPercent };
  if (redis) {
    const list = await redis.lrange<string | typeof row>(USAGE_LIST_KEY, -1, -1).catch(() => []);
    const lastRaw = list[0];
    const last = typeof lastRaw === "string" ? (JSON.parse(lastRaw) as typeof row) : lastRaw;
    if (!last || last.day !== day) await redis.rpush(USAGE_LIST_KEY, JSON.stringify(row)).catch(() => {});
  }
  await archiveAppend("DbUsage", [{ Uid: day, Day: day, At: row.at, RedisKeys: u.keys, RedisBytes: u.usedBytes, RedisLimitBytes: u.limitBytes, SheetCells: sheetCells, SheetPercent: sheetPercent }]);
}

/** 預設歸檔昨天與前天（還沒標記完成的）；回傳每天的結果。 */
export async function runArchive(opts: { days?: string[]; now?: Date } = {}) {
  if (!archiveConfigured()) return { configured: false as const, results: [] as ArchiveDayResult[] };
  const today = taipeiDayKey(opts.now);
  const days = opts.days ?? [shiftDay(today, -2), shiftDay(today, -1)];
  const results: ArchiveDayResult[] = [];
  for (const day of days) {
    if (day >= today) continue; // 還沒結束的日子不歸檔
    if (!opts.days && redis && (await redis.get(`${ARCHIVE_DONE_PREFIX}${day}`).catch(() => null))) continue;
    const r = await archiveDay(day);
    results.push(r);
    if (!r.errors.length && redis) await redis.set(`${ARCHIVE_DONE_PREFIX}${day}`, "1", { ex: 30 * 86_400 }).catch(() => {});
  }
  return { configured: true as const, results };
}
