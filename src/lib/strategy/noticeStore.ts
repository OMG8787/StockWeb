import { randomUUID } from "node:crypto";
import { taipeiNow } from "@/lib/auth/accounts";
import { getStore, type Row } from "@/lib/auth/store";
import { NOTICE_SOURCES } from "./alertFormat";
import { StrategyError } from "./store";

/**
 * 通知紀錄（AlertNotices 表）：網站每跳出一則通知就記一筆，之後查得到「哪個帳號、哪種來源、哪條規則、何時、內容」。
 * 2026-12-24 使用者「一直收到錯誤通知」，當時紀錄只在瀏覽器裡、查不到來源。
 * 所有帳號合計最多 NOTICE_KEEP 筆（舊的自動丟）；讀取只回自己帳號的。
 */
export const NOTICE_KEEP = 3000;
export const NOTICE_MAX_PER_POST = 20;

export interface NoticeRecord {
  id: string;
  at: string;
  atUtc: string;
  account: string;
  source: string;
  rule: string;
  title: string;
  body: string;
  device: string;
}

const text = (v: unknown, max: number) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);

export async function addNotices(owner: { userId: string; account: string }, input: unknown, device: string): Promise<{ added: number }> {
  if (!Array.isArray(input) || input.length === 0) throw new StrategyError("notices 必須是陣列，至少一則");
  if (input.length > NOTICE_MAX_PER_POST) throw new StrategyError(`一次最多 ${NOTICE_MAX_PER_POST} 則`);
  const at = taipeiNow();
  const atUtc = new Date().toISOString();
  const rows: Row[] = [];
  for (const raw of input as Array<Record<string, unknown>>) {
    const title = text(raw?.title, 120);
    if (!title) continue;
    rows.push({
      ID: `AN${randomUUID().replace(/-/g, "").slice(0, 14)}`,
      UserId: owner.userId,
      Account: owner.account,
      At: at,
      AtUtc: atUtc,
      Source: (NOTICE_SOURCES as readonly string[]).includes(String(raw.source)) ? String(raw.source) : "其他",
      Rule: text(raw.rule, 200),
      Title: title,
      Body: text(raw.body, 600),
      Device: device,
    });
  }
  if (rows.length) await getStore().batch([{ op: "upsert", table: "AlertNotices", rows }, { op: "trim", table: "AlertNotices", keep: NOTICE_KEEP }]);
  return { added: rows.length };
}

export async function listNotices(userId: string, q: { from?: string; to?: string; source?: string; limit?: number }): Promise<NoticeRecord[]> {
  const [rows] = (await getStore().batch([{ op: "readKeys", table: "AlertNotices", col: "UserId", values: [userId] }])) as Row[][];
  return rows
    .map((r) => ({ id: r.ID, at: r.At ?? "", atUtc: r.AtUtc ?? "", account: r.Account ?? "", source: r.Source ?? "", rule: r.Rule ?? "", title: r.Title ?? "", body: r.Body ?? "", device: r.Device ?? "" }))
    .filter((n) => (!q.from || n.at.slice(0, 10) >= q.from) && (!q.to || n.at.slice(0, 10) <= q.to) && (!q.source || n.source === q.source))
    .sort((a, b) => b.atUtc.localeCompare(a.atUtc))
    .slice(0, Math.min(Math.max(q.limit || 100, 1), 500));
}
