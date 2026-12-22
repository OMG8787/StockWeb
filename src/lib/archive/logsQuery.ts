import { redis } from "@/lib/data/kv";
import { listFeedback } from "@/lib/feedbackStore";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { readApiLogDay } from "./apiLog";
import { archiveConfigured, archiveRead, type ArchiveTable } from "./gasClient";
import { APILOG_KEEP_DAYS, DISCREPANCY_PREFIX, USAGE_LIST_KEY, shiftDay } from "./keys";
import { readVersions } from "./versionLog";

/**
 * GET /api/agent/logs 的資料來源：只讀，全站沒有任何刪除紀錄的程式。
 * 近期的在 Redis（快）、較舊的在紀錄庫（試算表，慢，只有範圍超出 Redis 保留期才讀）。
 */
export const LOG_KINDS = ["api", "versions", "feedback", "history", "discrepancy", "usage"] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export interface Viewer {
  /** 管理員或本機腳本（服務金鑰）＝看全部 */
  all: boolean;
  uid?: string;
  account?: string;
}

const parse = (x: unknown): Record<string, unknown> | null => {
  if (x && typeof x === "object") return x as Record<string, unknown>;
  if (typeof x === "string") {
    try {
      return JSON.parse(x) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
};

function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = to; d >= from && out.length < 400; d = shiftDay(d, -1)) out.push(d);
  return out;
}

export async function queryLogs(kind: LogKind, q: { from?: string; to?: string; limit: number }, viewer: Viewer): Promise<{ items: unknown[]; source: string[]; note?: string }> {
  const today = taipeiDayKey();
  const to = q.to ?? today;
  const from = q.from ?? shiftDay(to, -6);
  const limit = q.limit;
  const source: string[] = [];
  let note: string | undefined;

  if (kind === "versions") {
    source.push("redis");
    const all = (await readVersions()).filter((v) => v.day >= from && v.day <= to);
    return { items: all.slice(0, limit), source };
  }

  if (kind === "feedback") {
    source.push("db");
    const rows = (await listFeedback(3000)).filter((f) => f.date >= from && f.date <= to && (viewer.all || f.userId === viewer.uid || (viewer.account && f.account === viewer.account)));
    return { items: rows.slice(0, limit).map(({ userId: _u, ...rest }) => (void _u, rest)), source };
  }

  if (kind === "usage") {
    if (!viewer.all) return { items: [], source, note: "資料庫用量只有管理員與本機腳本能看" };
    source.push("redis");
    const list = redis ? await redis.lrange<unknown>(USAGE_LIST_KEY, 0, -1).catch(() => []) : [];
    const items = list.map(parse).filter((x): x is Record<string, unknown> => !!x && String(x.day) >= from && String(x.day) <= to).reverse();
    return { items: items.slice(0, limit), source };
  }

  // api／discrepancy：Redis 保留期內的日子讀 Redis，更早的日子讀紀錄庫
  const redisFrom = shiftDay(today, -(APILOG_KEEP_DAYS - 1));
  const items: unknown[] = [];
  const recentDays = dayRange(from < redisFrom ? redisFrom : from, to);
  if (kind === "api") {
    source.push("redis");
    for (const d of recentDays) {
      const rows = (await readApiLogDay(d)).filter((e) => viewer.all || e.userId === viewer.uid).reverse();
      items.push(...rows);
      if (items.length >= limit) break;
    }
  } else if (kind === "discrepancy") {
    source.push("redis");
    for (const d of recentDays) {
      const raw = redis ? await redis.lrange<unknown>(`${DISCREPANCY_PREFIX}${d}`, 0, -1).catch(() => []) : [];
      items.push(...raw.map(parse).filter(Boolean).reverse().map((x) => ({ day: d, ...x })));
      if (items.length >= limit) break;
    }
  }
  if (kind === "history" || (from < redisFrom && items.length < limit)) {
    const table: ArchiveTable = kind === "api" ? "ApiLog" : kind === "discrepancy" ? "DataDiscrepancy" : "HistoryArchive";
    if (archiveConfigured()) {
      try {
        source.push("archive");
        const olderTo = kind === "history" ? to : shiftDay(redisFrom, -1);
        const where: Record<string, string> = kind === "api" && !viewer.all && viewer.uid ? { UserId: viewer.uid } : {};
        const rows = (await archiveRead(table, { from, to: olderTo, limit: limit - items.length, where })) ?? [];
        items.push(...rows);
      } catch (err) {
        note = `紀錄庫暫時讀不到：${(err as Error).message}`;
      }
    } else if (kind === "history") {
      note = "歷史數據摘要存在紀錄庫（試算表），目前沒有設定 ARCHIVE_GAS_URL／ARCHIVE_GAS_SECRET";
    }
  }
  return { items: items.slice(0, limit), source, ...(note ? { note } : {}) };
}
