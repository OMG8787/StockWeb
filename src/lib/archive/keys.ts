/** 紀錄庫相關的 Redis 鍵與保留天數（唯一來源）。 */
export const APILOG_PREFIX = "apilog:v1:";
export const APILOG_KEEP_DAYS = 14;
/** AI 代理（Muse）與開發者（Claude）之間的溝通紀錄（不對代理公開，見 commLog.ts）。Redis 保留天數；每日歸檔進紀錄庫永久保存。 */
export const COMMLOG_PREFIX = "commlog:v1:";
export const COMMLOG_KEEP_DAYS = 60;
export const DISCREPANCY_PREFIX = "data:discrepancy:v1:";
export const VERSION_LIST_KEY = "versionlog:v1";
export const USAGE_LIST_KEY = "dbusage:v1";
export const ARCHIVE_DONE_PREFIX = "archive:done:v1:";

/** YYYY-MM-DD 往前／往後推幾天（純日期運算） */
export function shiftDay(day: string, delta: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + delta * 86_400_000).toISOString().slice(0, 10);
}

export const isDay = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
