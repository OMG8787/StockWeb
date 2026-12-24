import { randomUUID } from "node:crypto";
import { taipeiNow } from "@/lib/auth/accounts";
import { getStore, type Row } from "@/lib/auth/store";

/**
 * 布告欄（2026-12-24 使用者：「你們之間溝通橋梁就是布告欄跟回報資訊，請完成跟優化全功能」）。
 * 跟問題回報看板（feedbackStore.ts）的分工：
 * - 回報＝一個具體問題，有處理狀態與驗證；
 * - 布告欄＝不需要逐筆驗證的溝通：公告、提問、提案、決定、進度。每則可以回覆，各帳號各自記已讀。
 *
 * 儲存：AgentBoard 表，主題與回覆各一列（回覆的 ParentId＝主題 ID）。主題列的 LastAtUtc 在有人回覆時更新，
 * 已讀＝ReadBy[我] ≥ LastAtUtc；自己發的、回覆的自動算已讀。
 */

export const BOARD_KINDS = ["公告", "提問", "提案", "決定", "進度"] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];
export const BOARD_ROLES = ["developer", "agent", "admin"] as const;
export type BoardRole = (typeof BOARD_ROLES)[number];
export const BOARD_ROLE_LABEL: Record<BoardRole, string> = { developer: "開發端", agent: "AI 代理", admin: "管理員" };
export const BOARD_ACTIONS = ["read", "close", "reopen", "pin", "unpin"] as const;
export type BoardAction = (typeof BOARD_ACTIONS)[number];
/** 主題＋回覆合計最多留這麼多列（超過從最舊的刪） */
export const BOARD_KEEP = 2000;
/** 沒讀過的主題超過這個天數就不再算未讀（新帳號不用補讀全部歷史）；置頂的不受限 */
export const BOARD_UNREAD_DAYS = 30;
export const BOARD_TITLE_MAX = 120;
export const BOARD_BODY_MAX = 4000;

export class BoardError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** 誰在操作。readKey＝記已讀用的代號（開發端共用一個，其他人用帳號） */
export interface BoardActor {
  role: BoardRole;
  account: string;
  name: string;
}

export interface BoardReply {
  id: string;
  at: string;
  atTaipei: string;
  role: BoardRole;
  name: string;
  body: string;
}

export interface BoardPost extends BoardReply {
  kind: BoardKind;
  title: string;
  pinned: boolean;
  closed: boolean;
  /** 最後一次有人發言的時間（標已讀時帶回來當 seenAt） */
  lastAt: string;
  unread: boolean;
  /** 誰讀到最新（顯示用：role 名稱或帳號） */
  readBy: string[];
  replies: BoardReply[];
}

const readKey = (a: BoardActor) => (a.role === "developer" ? "developer" : a.account.toLowerCase());
/** 太長就擋下來說清楚，不默默截斷（發的人會以為整段都送到了） */
function text(v: unknown, max: number, label: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > max) throw new BoardError(`${label}最多 ${max} 字，目前 ${s.length} 字，請縮短或分成幾則`);
  return s;
}
const asRole = (v: string | undefined): BoardRole => ((BOARD_ROLES as readonly string[]).includes(v ?? "") ? (v as BoardRole) : "agent");
const asKind = (v: string | undefined): BoardKind => ((BOARD_KINDS as readonly string[]).includes(v ?? "") ? (v as BoardKind) : "公告");

function readMap(r: Row): Record<string, string> {
  try {
    const m = JSON.parse(r.ReadBy || "{}") as unknown;
    return m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function toReply(r: Row): BoardReply {
  return { id: r.ID, at: r.AtUtc ?? "", atTaipei: r.At ?? "", role: asRole(r.Role), name: r.Name ?? "", body: r.Body ?? "" };
}

async function readRows(): Promise<Row[]> {
  const [rows] = (await getStore().batch([{ op: "read", table: "AgentBoard" }])) as Row[][];
  return rows;
}

function toPost(r: Row, replies: Row[], me: BoardActor, now: number): BoardPost {
  const reads = readMap(r);
  const lastAt = r.LastAtUtc || r.AtUtc || "";
  const pinned = r.Pinned === "1";
  const recent = pinned || now - Date.parse(lastAt) < BOARD_UNREAD_DAYS * 86_400_000;
  const unread = (reads[readKey(me)] ?? "") < lastAt && (recent || !!reads[readKey(me)]);
  return {
    ...toReply(r),
    kind: asKind(r.Kind),
    title: r.Title ?? "",
    pinned,
    closed: r.Closed === "1",
    lastAt,
    unread,
    readBy: Object.entries(reads).filter(([, t]) => t >= lastAt).map(([k]) => (k === "developer" ? BOARD_ROLE_LABEL.developer : k)),
    replies: replies.map(toReply).sort((a, b) => (a.at < b.at ? -1 : 1)),
  };
}

export interface BoardFilter {
  unread?: boolean;
  kind?: string;
  /** open＝還沒結案（預設全部） */
  open?: boolean;
  /** 只要這個時間（ISO）之後有新內容的 */
  since?: string;
  id?: string;
  limit?: number;
}

/** 置頂在前，其餘依最後發言時間新到舊 */
export async function listBoard(me: BoardActor, f: BoardFilter = {}, now = Date.now()): Promise<{ unreadCount: number; items: BoardPost[] }> {
  const rows = await readRows();
  const byParent = new Map<string, Row[]>();
  for (const r of rows) if (r.ParentId) byParent.set(r.ParentId, [...(byParent.get(r.ParentId) ?? []), r]);
  const posts = rows.filter((r) => !r.ParentId).map((r) => toPost(r, byParent.get(r.ID) ?? [], me, now));
  const items = posts
    .filter((p) => (!f.unread || p.unread) && (!f.kind || p.kind === f.kind) && (!f.open || !p.closed) && (!f.since || p.lastAt > f.since) && (!f.id || p.id === f.id))
    .sort((a, b) => Number(b.pinned && !b.closed) - Number(a.pinned && !a.closed) || (a.lastAt < b.lastAt ? 1 : -1))
    .slice(0, Math.min(Math.max(f.limit ?? 50, 1), 200));
  return { unreadCount: posts.filter((p) => p.unread).length, items };
}

function newRow(actor: BoardActor, at: Date, extra: Row): Row {
  return {
    ID: "BP" + randomUUID().replace(/-/g, "").slice(0, 16),
    At: taipeiNow(at),
    AtUtc: at.toISOString(),
    Role: actor.role,
    Account: actor.account,
    Name: actor.name,
    ...extra,
  };
}

/** 發一則主題 */
export async function createPost(actor: BoardActor, input: { kind?: unknown; title?: unknown; body?: unknown; pinned?: unknown }, at = new Date()): Promise<BoardPost> {
  const kind = typeof input.kind === "string" ? input.kind.trim() : "";
  if (!(BOARD_KINDS as readonly string[]).includes(kind)) throw new BoardError(`kind 必須是：${BOARD_KINDS.join("、")}`);
  const title = text(input.title, BOARD_TITLE_MAX, "title ");
  const body = text(input.body, BOARD_BODY_MAX, "body ");
  if (!title) throw new BoardError("缺少 title（一句話說明）");
  if (!body) throw new BoardError("缺少 body（內容）");
  const pinned = input.pinned === true;
  if (pinned && actor.role === "agent") throw new BoardError("置頂只能由開發端或管理員設定", 403);
  const iso = at.toISOString();
  const row = newRow(actor, at, { Kind: kind, Title: title, Body: body, Pinned: pinned ? "1" : "", Closed: "", ParentId: "", LastAtUtc: iso, ReadBy: JSON.stringify({ [readKey(actor)]: iso }) });
  await getStore().batch([{ op: "append", table: "AgentBoard", row }, { op: "trim", table: "AgentBoard", keep: BOARD_KEEP }]);
  return toPost(row, [], actor, at.getTime());
}

async function rootOf(id: string): Promise<{ root: Row; replies: Row[] }> {
  const rows = await readRows();
  const root = rows.find((r) => r.ID === id && !r.ParentId);
  if (!root) throw new BoardError("布告欄沒有這則主題", 404);
  return { root, replies: rows.filter((r) => r.ParentId === id) };
}

/** 回覆一則主題（已結案的也能回，回了會自動重新打開，避免留言沒人看到） */
export async function replyPost(actor: BoardActor, id: string, bodyRaw: unknown, at = new Date()): Promise<BoardPost> {
  const body = text(bodyRaw, BOARD_BODY_MAX, "回覆");
  if (!body) throw new BoardError("回覆內容不可空白");
  const { root, replies } = await rootOf(id);
  const iso = at.toISOString();
  const row = newRow(actor, at, { ParentId: id, Body: body });
  const reads = readMap(root);
  // 回覆的人是看完才回的，算已讀
  const patch: Row = { LastAtUtc: iso, Closed: "", ReadBy: JSON.stringify({ ...reads, [readKey(actor)]: iso }) };
  await getStore().batch([{ op: "append", table: "AgentBoard", row }, { op: "update", table: "AgentBoard", key: id, patch }, { op: "trim", table: "AgentBoard", keep: BOARD_KEEP }]);
  return toPost({ ...root, ...patch }, [...replies, row], actor, at.getTime());
}

/**
 * 標已讀、結案、重新打開、置頂。
 * seenAt＝讀取時拿到的 lastAt：標已讀只算到那個時間，讀完之後才進來的新回覆仍是未讀。
 */
export async function boardAction(actor: BoardActor, id: string, action: BoardAction, seenAt?: unknown): Promise<BoardPost> {
  const { root, replies } = await rootOf(id);
  const patch: Row = {};
  const lastAt = root.LastAtUtc || root.AtUtc || "";
  switch (action) {
    case "read": {
      const reads = readMap(root);
      const seen = typeof seenAt === "string" && seenAt && seenAt < lastAt ? seenAt : lastAt;
      const old = reads[readKey(actor)] ?? "";
      patch.ReadBy = JSON.stringify({ ...reads, [readKey(actor)]: seen > old ? seen : old });
      break;
    }
    case "close":
    case "reopen":
      if (actor.role === "agent" && (root.Account ?? "").toLowerCase() !== actor.account.toLowerCase()) throw new BoardError("只能結案或重開自己發的主題", 403);
      patch.Closed = action === "close" ? "1" : "";
      break;
    case "pin":
    case "unpin":
      if (actor.role === "agent") throw new BoardError("置頂只能由開發端或管理員設定", 403);
      patch.Pinned = action === "pin" ? "1" : "";
      break;
    default:
      throw new BoardError(`action 必須是：${BOARD_ACTIONS.join("、")}`);
  }
  await getStore().batch([{ op: "update", table: "AgentBoard", key: id, patch }]);
  return toPost({ ...root, ...patch }, replies, actor, Date.now());
}

/** 一次把目前所有未讀標成已讀（每則只算到現在看到的 lastAt） */
export async function readAll(actor: BoardActor): Promise<number> {
  const { items } = await listBoard(actor, { unread: true, limit: 200 });
  for (const p of items) await boardAction(actor, p.id, "read", p.lastAt);
  return items.length;
}
