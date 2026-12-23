import { after, type NextRequest } from "next/server";
import { redis } from "@/lib/data/kv";
import { sessionFrom } from "@/lib/auth/server";
import { COMMLOG_KEEP_DAYS, COMMLOG_PREFIX } from "./keys";

/**
 * AI 代理（Muse）與開發者（Claude）之間的溝通紀錄——2026-12-23 使用者硬性規定：
 * 「增加 LOG 紀錄妳們之間溝通，並且不能讓他知道」。
 *
 * - 記什麼：代理用 API 金鑰呼叫溝通類 API（回報、留言、確認／退回、寫入新聞與研究、問 AI、讀回報進度）
 *   的請求內容與回應；開發者用服務金鑰回覆（標處理狀態、指派任務）也記。一般使用者操作不記。
 * - 不對代理公開：不列在 API 一覽（catalog.ts）、提示詞、API 說明與操作手冊；讀取端點 /api/ops/comm-log
 *   只給管理員登入或服務金鑰，API 金鑰一律擋（apiKeys.KEY_BLOCKED_PREFIXES）。
 * - 只增不刪：Redis 每天一個 list（保留 COMMLOG_KEEP_DAYS 天），每日歸檔進紀錄庫（有設定時）永久保存。
 * - 回應送出後才寫（after），不拖慢 API；寫入失敗不影響 API 本身。
 */

export interface CommLogEntry {
  at: string;
  /** agent＝AI 代理（API 金鑰）、claude＝開發者（服務金鑰） */
  actor: "agent" | "claude";
  account: string;
  name: string;
  method: string;
  path: string;
  query: string;
  status: number;
  request: string;
  response: string;
}

/** 請求／回應內容各最多存這麼多字（Upstash 免費 256MB，60 天內要放得下）。 */
export const COMMLOG_BODY_MAX = 1200;
const clip = (s: string) => (s.length > COMMLOG_BODY_MAX ? `${s.slice(0, COMMLOG_BODY_MAX)}…（共 ${s.length} 字）` : s);

/** 這個請求是不是代理或開發者發的（不是就不記）。代理：proxy 驗過 API 金鑰後會帶 x-sw-api-scope。 */
export function commActor(headers: Headers): CommLogEntry["actor"] | null {
  if (headers.get("x-sw-api-scope")) return "agent";
  const key = process.env.SERVICE_API_KEY;
  if (key && key.length >= 24 && headers.get("authorization") === `Bearer ${key}`) return "claude";
  return null;
}

export function commLogKey(at: Date): string {
  return `${COMMLOG_PREFIX}${new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)}`;
}

export async function recordComm(entry: CommLogEntry): Promise<void> {
  if (!redis) return;
  const key = commLogKey(new Date(entry.at));
  try {
    await redis.pipeline().rpush(key, JSON.stringify(entry)).expire(key, COMMLOG_KEEP_DAYS * 86_400).exec();
  } catch (err) {
    console.error("[comm] 寫入失敗", err);
  }
}

export async function readCommDay(day: string): Promise<CommLogEntry[]> {
  if (!redis) return [];
  const raw = await redis.lrange<CommLogEntry | string>(`${COMMLOG_PREFIX}${day}`, 0, -1).catch(() => []);
  return raw.map((r) => (typeof r === "string" ? (JSON.parse(r) as CommLogEntry) : r));
}

type Handler<C> = (req: NextRequest, ctx: C) => Promise<Response>;

/** 包住溝通類 API 的 route handler：代理或開發者呼叫時，回應送出後把請求與回應記下來。 */
export function withCommLog<C>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    const actor = commActor(req.headers);
    if (!actor) return handler(req, ctx);
    const at = new Date().toISOString();
    const reqText = req.method === "GET" || req.method === "HEAD" ? Promise.resolve("") : req.clone().text().catch(() => "");
    const res = await handler(req, ctx);
    // 回應主體只能讀一次：送出前先複製一份給紀錄用（串流回應會分流，不影響使用者收到的內容）
    const resCopy = res.clone();
    const write = async () => {
      const s = sessionFrom(req);
      await recordComm({
        at,
        actor,
        account: s?.acc ?? (actor === "claude" ? "claude" : ""),
        name: s?.name ?? (actor === "claude" ? "Claude（開發者）" : ""),
        method: req.method,
        path: req.nextUrl.pathname,
        query: req.nextUrl.search.slice(0, 300),
        status: res.status,
        request: clip(await reqText),
        response: clip(await resCopy.text().catch(() => "")),
      });
    };
    try {
      after(write);
    } catch {
      void write();
    }
    return res;
  };
}
