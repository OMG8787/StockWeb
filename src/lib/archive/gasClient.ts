import { randomBytes } from "node:crypto";

/**
 * 紀錄庫（gas/Archive.gs）的連線端。只做四件事：append／read／status／backup——跟 Apps Script 端一樣，沒有修改、刪除。
 * 環境變數 ARCHIVE_GAS_URL、ARCHIVE_GAS_SECRET 沒設＝紀錄庫沒啟用，所有呼叫都回 null／安靜略過（紀錄先留在 Redis）。
 *
 * Google 回結果的轉址網址只能讀一次（見 PROGRESS 雷區索引「GasStore 轉址」）：POST 用 redirect:"manual"，
 * 再 GET 轉址網址取結果；結果遺失就用同一個 reqId 重送（Archive.gs 會回上次的結果、不重複寫入；有 Uid 的表也會去重）。
 */

export const ARCHIVE_TABLE_NAMES = ["ApiLog", "CommLog", "VersionLog", "FeedbackArchive", "HistoryArchive", "DataDiscrepancy", "DbUsage"] as const;
export type ArchiveTable = (typeof ARCHIVE_TABLE_NAMES)[number];

export type ArchiveRow = Record<string, string | number | boolean | null | undefined | Record<string, unknown> | unknown[]>;

export interface ArchiveStatus {
  limit: number;
  usedCells: number;
  percent: number;
  sheets: Array<{ name: string; rows: number; maxRows: number; maxCols: number; cells: number }>;
  lastBackup: { name: string; url: string; at: number; atText: string } | null;
  backupMaxAgeHours: number;
}

export interface ArchiveBackupResult {
  name: string;
  url: string;
  at: number;
  atText: string;
}

const TIMEOUT_MS = 40_000;
const MAX_ATTEMPTS = 3;

export function archiveConfigured(): boolean {
  return Boolean(process.env.ARCHIVE_GAS_URL && process.env.ARCHIVE_GAS_SECRET);
}

export class ArchiveError extends Error {}

async function sendOnce(payload: Record<string, unknown>, reqId: string): Promise<unknown> {
  const url = process.env.ARCHIVE_GAS_URL!;
  const secret = process.env.ARCHIVE_GAS_SECRET!;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ ...payload, secret, reqId }),
    redirect: "manual",
    cache: "no-store",
    signal,
  });
  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location) res = await fetch(location, { cache: "no-store", signal });
  const text = await res.text().catch(() => "");
  let data: { success?: boolean; data?: unknown; message?: string } | null = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!res.ok && !data) throw new ArchiveError(`紀錄庫回應 ${res.status}`);
  // 讀到 doGet 的健康檢查文字＝結果網址已被讀過（結果遺失）
  if (typeof data?.data === "string" && data.data.startsWith("StockRadar 紀錄庫")) throw new ArchiveError("紀錄庫結果遺失（轉址網址已被讀過）");
  if (!data?.success) throw new ArchiveError(data?.message ?? `紀錄庫回應格式不正確${text ? `（開頭：${text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120)}）` : ""}`);
  return data.data;
}

/** 送出一個操作；沒設定回 null；失敗用同一個 reqId 重送最多 3 次。 */
export async function archiveCall<T>(payload: Record<string, unknown>): Promise<T | null> {
  if (!archiveConfigured()) return null;
  const reqId = randomBytes(12).toString("hex");
  let last: unknown;
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    try {
      return (await sendOnce(payload, reqId)) as T;
    } catch (err) {
      last = err;
      if (err instanceof ArchiveError && /驗證失敗|未知的/.test(err.message)) break;
    }
  }
  throw last instanceof Error ? last : new ArchiveError("紀錄庫呼叫失敗");
}

/** 新增列（一次最多 2000 列，自動分批）；回傳 { added, skipped }，沒設定回 null。 */
export async function archiveAppend(table: ArchiveTable, rows: ArchiveRow[]): Promise<{ added: number; skipped: number } | null> {
  if (!archiveConfigured()) return null;
  const total = { added: 0, skipped: 0 };
  for (let i = 0; i < rows.length; i += 1000) {
    const r = await archiveCall<{ added: number; skipped: number }>({ op: "append", table, rows: rows.slice(i, i + 1000) });
    if (r) {
      total.added += r.added;
      total.skipped += r.skipped;
    }
  }
  return total;
}

export function archiveRead(table: ArchiveTable, q: { from?: string; to?: string; limit?: number; where?: Record<string, string> } = {}) {
  return archiveCall<Array<Record<string, string>>>({ op: "read", table, ...q });
}

export const archiveStatus = () => archiveCall<ArchiveStatus>({ op: "status" });
export const archiveBackup = () => archiveCall<ArchiveBackupResult>({ op: "backup" });
