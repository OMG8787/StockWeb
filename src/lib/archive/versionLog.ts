import { redis } from "@/lib/data/kv";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { archiveAppend } from "./gasClient";
import { VERSION_LIST_KEY } from "./keys";

/** 每一版更新紀錄（push 觸發 GitHub Actions → /api/cron/version-log；自動修改流程也會寫）。只增不刪。 */
export interface VersionEntry {
  day: string;
  at: string;
  commit: string;
  title: string;
  body: string;
  /** auto-fix＝自動修改流程；manual＝手動 push */
  source: "auto-fix" | "manual";
  issueIds: string;
  testResult: string;
  author: string;
}

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

export function normalizeVersion(b: Record<string, unknown>, now = new Date()): VersionEntry | null {
  const commit = clip(b.commit, 40);
  const title = clip(b.title, 200);
  if (!/^[0-9a-f]{7,40}$/i.test(commit) || !title) return null;
  const msg = clip(b.body, 3000);
  const source = b.source === "auto-fix" || /\[auto-fix\]|自動修改|auto-fix/i.test(`${title}\n${msg}`) ? "auto-fix" : "manual";
  const ids = Array.isArray(b.issueIds) ? b.issueIds.map((x) => clip(x, 40)).filter(Boolean).join(",") : clip(b.issueIds, 400);
  return {
    day: taipeiDayKey(now),
    at: now.toISOString(),
    commit: commit.toLowerCase(),
    title,
    body: msg,
    source,
    issueIds: ids,
    testResult: clip(b.testResult, 300),
    author: clip(b.author, 80),
  };
}

export async function readVersions(): Promise<VersionEntry[]> {
  if (!redis) return [];
  const raw = await redis.lrange<VersionEntry | string>(VERSION_LIST_KEY, 0, -1).catch(() => []);
  return raw
    .map((x) => {
      if (typeof x !== "string") return x;
      try {
        return JSON.parse(x) as VersionEntry;
      } catch {
        return null;
      }
    })
    .filter((x): x is VersionEntry => !!x && typeof x === "object")
    .reverse();
}

/** 寫 Redis（同一個 commit 只記一次）＋紀錄庫；回傳 false＝這個 commit 已經記過。紀錄庫失敗不影響 Redis 那份。 */
export async function addVersion(entry: VersionEntry): Promise<{ added: boolean; archived: boolean | null }> {
  if (redis) {
    const existing = await readVersions();
    if (existing.some((v) => v.commit === entry.commit)) return { added: false, archived: null };
    await redis.rpush(VERSION_LIST_KEY, JSON.stringify(entry));
  }
  let archived: boolean | null = null;
  try {
    const r = await archiveAppend("VersionLog", [
      { Uid: entry.commit, Day: entry.day, At: entry.at, Commit: entry.commit, Title: entry.title, Body: entry.body, Source: entry.source, IssueIds: entry.issueIds, TestResult: entry.testResult, Author: entry.author },
    ]);
    archived = r ? true : null;
  } catch (err) {
    console.warn("[versionLog] 紀錄庫寫入失敗", (err as Error).message);
    archived = false;
  }
  return { added: true, archived };
}
