import { randomUUID } from "node:crypto";
import { getStore, type Row } from "@/lib/auth/store";
import { taipeiNow } from "@/lib/auth/accounts";

/**
 * 使用者回饋（AI 回答 👍／👎／📝回報、🛠 回報網站）的儲存：跟帳號放在同一份
 * Google 試算表的 Feedback 分頁（2026-10-07 使用者要求，原本存 Redis list
 * ask-feedback:v1，舊資料未搬移）。本機沒設試算表時存在 .cache/auth-dev-store.json。
 *
 * 處理流程（2026-10-07 使用者要求）：新回饋＝待處理 → 開發者改完程式標「已完成」並寫處理說明
 * （scripts/resolve-feedback.py）→ 管理員在 /admin「使用者回饋」確認完成，或退回重改
 * （狀態回到待處理）。這幾欄也可以直接在試算表改。
 */

/** agent＝AI 代理（Muse 等）透過 /api/agent/issues 回報的問題，或開發者指派給代理的任務 */
export const FEEDBACK_RATINGS = ["up", "down", "report", "site", "agent"] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];
export const FEEDBACK_STATUSES = ["待處理", "已完成", "不處理"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export const FEEDBACK_CONFIRMS = ["未確認", "已確認", "需重改"] as const;
export type FeedbackConfirm = (typeof FEEDBACK_CONFIRMS)[number];
/** 試算表只保留最近這麼多筆（超過會從最舊的刪掉） */
export const FEEDBACK_KEEP = 3000;

export function isFeedbackRating(v: unknown): v is FeedbackRating {
  return typeof v === "string" && (FEEDBACK_RATINGS as readonly string[]).includes(v);
}

export class FeedbackError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export interface FeedbackEntry {
  rating: FeedbackRating;
  question: string;
  answer: string;
  reason?: string;
  symbol?: string;
  /** 那則回答由哪個模型產生（模型 id；備援文字沒有） */
  model?: string;
  /** rating＝site 時：回報當下所在頁面 */
  page?: string;
  /** rating＝agent：分類（見 AGENT_ISSUE_CATEGORIES） */
  category?: string;
  /** rating＝agent：指派給哪個帳號處理／驗證（開發者指派任務給 AI 代理時用；空白＝給開發者） */
  assignTo?: string;
  /** rating＝agent：工作分類（見 AGENT_LOG_CATEGORIES；給小工具分類檢視用） */
  logCategory?: string;
  /** rating＝agent：誰提出的（見 AGENT_PROPOSERS） */
  proposedBy?: string;
  /** 回報的帳號（服務金鑰呼叫時沒有） */
  account?: string;
  name?: string;
  /** ISO UTC 時間（伺服器時間） */
  at: string;
}

/** 一筆回饋的往來時間軸（舊到新）。action：resolved 已修好、wontfix 不處理、reopen 改回待處理、confirm、rework、done、comment */
export interface FeedbackEvent {
  /** 台北時間 YYYY-MM-DD HH:mm:ss */
  at: string;
  role: FeedbackRole;
  by: string;
  action: "resolved" | "wontfix" | "reopen" | "confirm" | "rework" | "reset" | "done" | "comment";
  note: string;
}
export const FEEDBACK_ROLES = ["developer", "agent", "admin"] as const;
export type FeedbackRole = (typeof FEEDBACK_ROLES)[number];
/** 時間軸最多留幾則（超過丟最舊的） */
const THREAD_MAX = 40;

export interface FeedbackView extends FeedbackEntry {
  id: string;
  /** 回報者的 UserId（判斷是不是自己回報的；不對外顯示也沒關係） */
  userId: string;
  /** 台北日期 YYYY-MM-DD */
  date: string;
  /** 台北時間 YYYY-MM-DD HH:mm:ss */
  atTaipei: string;
  status: FeedbackStatus;
  confirm: FeedbackConfirm;
  resolveNote: string;
  resolvedAt: string;
  confirmedBy: string;
  confirmedAt: string;
  adminNote: string;
  /** 完整往來（處理說明、留言、驗證結果；退回重改後舊的說明也留著） */
  thread: FeedbackEvent[];
  /** 最後一次有動作的時間（ISO UTC）與是誰；2026-12-24 以前的舊資料是空字串 */
  lastAt: string;
  lastRole: FeedbackRole | "";
}

/** 讀時間軸；還沒有時間軸的舊資料用處理說明、管理員備註還原，第一次有新動作時才不會被蓋掉 */
function threadOf(r: Row): FeedbackEvent[] {
  if (r.Thread) {
    try {
      const t = JSON.parse(r.Thread) as unknown;
      if (Array.isArray(t)) return t as FeedbackEvent[];
    } catch {
      // 壞掉就用下面的還原
    }
  }
  const out: FeedbackEvent[] = [];
  if (r.ResolveNote) out.push({ at: r.ResolvedAt ?? "", role: "developer", by: "開發端", action: r.Status === "不處理" ? "wontfix" : "resolved", note: r.ResolveNote });
  if (r.AdminNote) out.push({ at: r.ConfirmedAt ?? "", role: "admin", by: r.ConfirmedBy || "管理員", action: "comment", note: r.AdminNote });
  return out;
}

/** 把新動作接到時間軸，並記下最後是誰動的（檢查腳本靠這個找「對方有新動作」的項目） */
function threadPatch(row: Row, events: Array<Omit<FeedbackEvent, "at">>, now: Date): Row {
  if (events.length === 0) return {};
  const at = taipeiNow(now);
  const thread = [...threadOf(row), ...events.map((e) => ({ at, ...e }))].slice(-THREAD_MAX);
  return { Thread: JSON.stringify(thread), LastAtUtc: now.toISOString(), LastRole: events[events.length - 1].role };
}

export async function appendFeedback(entry: FeedbackEntry, userId = ""): Promise<string> {
  const atTaipei = taipeiNow(new Date(entry.at));
  const id = "FB" + randomUUID().replace(/-/g, "").slice(0, 16);
  await getStore().batch([
    {
      op: "append",
      table: "Feedback",
      row: {
        ID: id,
        Date: atTaipei.slice(0, 10),
        At: atTaipei,
        Rating: entry.rating,
        Status: "待處理",
        Confirm: "未確認",
        Account: entry.account ?? "",
        Name: entry.name ?? "",
        Reason: entry.reason ?? "",
        Question: entry.question,
        Answer: entry.answer,
        ResolveNote: "",
        ResolvedAt: "",
        ConfirmedBy: "",
        ConfirmedAt: "",
        AdminNote: "",
        Symbol: entry.symbol ?? "",
        Page: entry.page ?? "",
        Model: entry.model ?? "",
        Category: entry.category ?? "",
        AssignTo: entry.assignTo ?? "",
        LogCategory: entry.logCategory ?? "",
        ProposedBy: entry.proposedBy ?? "",
        UserId: userId,
        AtUtc: entry.at,
        Thread: "",
        LastAtUtc: "",
        LastRole: "",
      },
    },
    { op: "trim", table: "Feedback", keep: FEEDBACK_KEEP },
  ]);
  return id;
}

/** 試算表裡手動填的值不在清單內（或空白）就用預設值 */
function pick<T extends string>(list: readonly T[], v: string | undefined, fallback: T): T {
  const t = (v ?? "").trim();
  return (list as readonly string[]).includes(t) ? (t as T) : fallback;
}

function toView(r: Row): FeedbackView | null {
  if (!isFeedbackRating(r.Rating)) return null;
  const opt = (k: string, v: string | undefined) => (v ? { [k]: v } : {});
  return {
    id: r.ID,
    userId: r.UserId ?? "",
    rating: r.Rating,
    question: r.Question ?? "",
    answer: r.Answer ?? "",
    ...opt("reason", r.Reason),
    ...opt("symbol", r.Symbol),
    ...opt("model", r.Model),
    ...opt("page", r.Page),
    ...opt("category", r.Category),
    ...opt("assignTo", r.AssignTo),
    ...opt("logCategory", r.LogCategory),
    ...opt("proposedBy", r.ProposedBy),
    ...opt("account", r.Account),
    ...opt("name", r.Name),
    at: r.AtUtc ?? "",
    date: r.Date || (r.At ?? "").slice(0, 10),
    atTaipei: r.At ?? "",
    status: pick(FEEDBACK_STATUSES, r.Status, "待處理"),
    confirm: pick(FEEDBACK_CONFIRMS, r.Confirm, "未確認"),
    resolveNote: r.ResolveNote ?? "",
    resolvedAt: r.ResolvedAt ?? "",
    confirmedBy: r.ConfirmedBy ?? "",
    confirmedAt: r.ConfirmedAt ?? "",
    adminNote: r.AdminNote ?? "",
    thread: threadOf(r),
    lastAt: r.LastAtUtc ?? "",
    lastRole: r.LastRole ? pick(FEEDBACK_ROLES, r.LastRole, "agent") : "",
  };
}

/** open＝待處理（含被退回重改的）、review＝已處理（已完成或不處理）待管理員確認、confirmed＝已確認、all＝全部 */
export const FEEDBACK_VIEWS = ["open", "review", "confirmed", "all"] as const;
export type FeedbackViewFilter = (typeof FEEDBACK_VIEWS)[number];

export function matchesView(f: Pick<FeedbackView, "status" | "confirm">, view: FeedbackViewFilter | undefined): boolean {
  switch (view) {
    case "open":
      return f.status === "待處理";
    case "review":
      return f.status !== "待處理" && f.confirm !== "已確認";
    case "confirmed":
      return f.confirm === "已確認";
    default:
      return true;
  }
}

/** 新到舊。 */
export async function listFeedback(
  limit: number,
  filter: { rating?: FeedbackRating; view?: FeedbackViewFilter } = {},
): Promise<FeedbackView[]> {
  const [rows] = (await getStore().batch([{ op: "read", table: "Feedback" }])) as Row[][];
  return rows
    .map(toView)
    .filter((x): x is FeedbackView => x !== null && (!filter.rating || x.rating === filter.rating) && matchesView(x, filter.view))
    .reverse()
    .slice(0, limit);
}

export interface FeedbackUpdate {
  status?: string;
  resolveNote?: string;
  /** 只有管理員能用：confirmed＝確認完成、rework＝退回重改、reset＝改回未確認 */
  confirm?: string;
  adminNote?: string;
  /** 只回一句話、不改狀態（開發端或管理員） */
  comment?: string;
}

const clip = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/**
 * 更新處理狀態。actor＝管理員；null＝本機腳本（服務金鑰）——腳本只能標處理狀態與處理說明，
 * 不能代替管理員確認。
 */
export async function updateFeedback(id: string, input: FeedbackUpdate, actor: { name: string } | null): Promise<FeedbackView> {
  const [rows] = (await getStore().batch([{ op: "read", table: "Feedback" }])) as Row[][];
  const row = rows.find((r) => r.ID === id);
  if (!row) throw new FeedbackError("查無這筆回饋", 404);
  const nowDate = new Date();
  const now = taipeiNow(nowDate);
  const patch: Row = {};
  const who = actor ? { role: "admin" as const, by: actor.name } : { role: "developer" as const, by: "開發端" };
  const events: Array<Omit<FeedbackEvent, "at">> = [];

  if (input.status !== undefined) {
    if (!(FEEDBACK_STATUSES as readonly string[]).includes(input.status)) throw new FeedbackError("未知的處理狀態");
    patch.Status = input.status;
    patch.ResolvedAt = input.status === "待處理" ? "" : now;
    // 重新標成已完成／不處理＝新的一輪處理，要再等管理員確認
    if (input.status !== "待處理") Object.assign(patch, { Confirm: "未確認", ConfirmedBy: "", ConfirmedAt: "" });
  }
  if (input.resolveNote !== undefined) patch.ResolveNote = clip(input.resolveNote, 1000);
  if (input.adminNote !== undefined) {
    if (!actor) throw new FeedbackError("管理員備註只能由管理員填寫", 403);
    patch.AdminNote = clip(input.adminNote, 1000);
  }
  if (input.confirm !== undefined) {
    if (!actor) throw new FeedbackError("只有管理員能確認", 403);
    if (input.confirm === "confirmed") {
      Object.assign(patch, { Confirm: "已確認", ConfirmedBy: actor.name, ConfirmedAt: now });
    } else if (input.confirm === "rework") {
      // 退回重改：回到待處理，開發者下次檢查會看到
      Object.assign(patch, { Confirm: "需重改", Status: "待處理", ResolvedAt: "", ConfirmedBy: actor.name, ConfirmedAt: now });
    } else if (input.confirm === "reset") {
      Object.assign(patch, { Confirm: "未確認", ConfirmedBy: "", ConfirmedAt: "" });
    } else {
      throw new FeedbackError("未知的確認動作");
    }
  }
  if (input.status !== undefined || (input.resolveNote !== undefined && patch.ResolveNote !== (row.ResolveNote ?? ""))) {
    const status = patch.Status ?? row.Status;
    events.push({ ...who, action: status === "已完成" ? "resolved" : status === "不處理" ? "wontfix" : input.status !== undefined ? "reopen" : "comment", note: patch.ResolveNote ?? "" });
  }
  if (input.confirm !== undefined) {
    const action = input.confirm === "confirmed" ? "confirm" : input.confirm === "rework" ? "rework" : "reset";
    events.push({ ...who, action, note: patch.AdminNote ?? "" });
  } else if (patch.AdminNote && patch.AdminNote !== (row.AdminNote ?? "")) {
    events.push({ ...who, action: "comment", note: patch.AdminNote });
  }
  if (input.comment !== undefined) {
    const text = clip(input.comment, 1000);
    if (!text) throw new FeedbackError("留言不可空白");
    events.push({ ...who, action: "comment", note: text });
    // adminNote 是舊欄位（只讀 adminNote 的小工具也看得到留言）
    patch.AdminNote = clip([patch.AdminNote ?? row.AdminNote ?? "", `［${now} ${who.by}］${text}`].filter(Boolean).join("\n"), 4000);
  }
  if (Object.keys(patch).length === 0) throw new FeedbackError("沒有要更新的內容");
  Object.assign(patch, threadPatch(row, events, nowDate));
  await getStore().batch([{ op: "update", table: "Feedback", key: id, patch }]);
  return toView({ ...row, ...patch })!;
}

// ───────── AI 代理問題回報看板（/api/agent/issues；2026-12-22 使用者要求 Muse 回報、開發者修正、雙方互相確認） ─────────

export const AGENT_ISSUE_CATEGORIES = ["資料錯誤", "功能異常", "AI 回答錯誤", "推薦／策略表現", "建議優化", "新聞事件", "驗證任務", "其他"] as const;

/**
 * 工作分類與提出者（選填；2026-12-23 Muse 回報 FBda46e3…：使用者要在小工具依「程式碼優化／資料查詢優化／網站優化」
 * 分類檢視並看誰提出的，原本只能用關鍵字推測）。category＝問題性質；logCategory＝要動哪一塊。
 */
export const AGENT_LOG_CATEGORIES = ["code", "data-query", "website", "news", "strategy", "data", "other"] as const;
export const AGENT_LOG_CATEGORY_LABEL: Record<(typeof AGENT_LOG_CATEGORIES)[number], string> = {
  code: "程式碼優化", "data-query": "資料查詢優化", website: "網站優化", news: "新聞", strategy: "策略與模擬倉", data: "資料正確性", other: "其他",
};
export const AGENT_PROPOSERS = ["user", "agent", "developer"] as const;
export const AGENT_PROPOSER_LABEL: Record<(typeof AGENT_PROPOSERS)[number], string> = { user: "使用者本人", agent: "AI 代理", developer: "開發端" };

/**
 * 回報者（或被指派的帳號）對一筆 agent 項目的動作：
 * - confirm：驗證修好了 → 已確認（ConfirmedBy＝回報者名字）
 * - rework：沒修好 → 退回待處理＋需重改，note 寫原因（開發者下次檢查會看到）
 * - done：被指派的任務做完了 → 已完成，note＝結果
 * - comment：補充說明（附在處理說明後面，不改狀態）
 */
export const AGENT_ISSUE_ACTIONS = ["confirm", "rework", "done", "comment"] as const;
export type AgentIssueAction = (typeof AGENT_ISSUE_ACTIONS)[number];

export async function agentIssueAction(
  id: string,
  actor: { uid: string; account: string; name: string; isAgent?: boolean },
  action: AgentIssueAction,
  noteRaw: unknown,
): Promise<FeedbackView> {
  const [rows] = (await getStore().batch([{ op: "read", table: "Feedback" }])) as Row[][];
  const row = rows.find((r) => r.ID === id);
  if (!row || row.Rating !== "agent") throw new FeedbackError("查無這筆回報", 404);
  const mine = row.UserId === actor.uid;
  const assigned = (row.AssignTo ?? "").toLowerCase() === actor.account.toLowerCase();
  // 2026-12-24 Muse 換帳號（Austin→AustinMuse）後，舊帳號回報的項目全部 403 無法 confirm（FB9f086998…）。
  // AI 代理帳號（有「API 串接」權限）可以驗證、退回、補充任何代理回報；「標記完成」仍限被指派的帳號。
  const peerAgent = Boolean(actor.isAgent) && action !== "done";
  if (!mine && !assigned && !peerAgent) throw new FeedbackError("只能處理自己回報、或指派給自己的項目", 403);
  const note = clip(noteRaw, 1000);
  const nowDate = new Date();
  const now = taipeiNow(nowDate);
  const stamp = `［${now} ${actor.name}］`;
  const appendTo = (old: string | undefined) => clip([old ?? "", note ? stamp + note : ""].filter(Boolean).join("\n"), 4000);
  const patch: Row = {};
  switch (action) {
    case "confirm":
      if (row.Status === "待處理") throw new FeedbackError("還沒處理完（狀態＝待處理），不能確認");
      Object.assign(patch, { Confirm: "已確認", ConfirmedBy: actor.name, ConfirmedAt: now });
      if (note) patch.AdminNote = appendTo(row.AdminNote);
      break;
    case "rework":
      if (!note) throw new FeedbackError("退回重改要寫原因（note）");
      Object.assign(patch, { Confirm: "需重改", Status: "待處理", ResolvedAt: "", ConfirmedBy: actor.name, ConfirmedAt: now, AdminNote: appendTo(row.AdminNote) });
      break;
    case "done":
      if (!assigned) throw new FeedbackError("只有被指派的帳號能標記完成", 403);
      Object.assign(patch, { Status: "已完成", ResolvedAt: now, Confirm: "未確認", ConfirmedBy: "", ConfirmedAt: "", ResolveNote: appendTo(row.ResolveNote) });
      break;
    case "comment":
      if (!note) throw new FeedbackError("補充說明不可空白");
      patch.AdminNote = appendTo(row.AdminNote);
      break;
    default:
      throw new FeedbackError("未知的動作");
  }
  Object.assign(patch, threadPatch(row, [{ role: actor.isAgent === false ? "admin" : "agent", by: actor.name, action, note }], nowDate));
  await getStore().batch([{ op: "update", table: "Feedback", key: id, patch }]);
  return toView({ ...row, ...patch })!;
}

/** 某帳號看得到的 agent 項目：自己回報的＋指派給自己的（all＝管理員／服務金鑰看全部）。新到舊。 */
export async function listAgentIssues(
  who: { uid: string; account: string } | "all",
  filter: { view?: FeedbackViewFilter; limit: number; mine?: "reported" | "assigned" },
): Promise<FeedbackView[]> {
  const items = await listFeedback(FEEDBACK_KEEP, { rating: "agent", view: filter.view });
  return items
    .filter((x) => {
      if (who === "all") return true;
      const reported = x.userId === who.uid;
      const assigned = (x.assignTo ?? "").toLowerCase() === who.account.toLowerCase();
      if (filter.mine === "reported") return reported;
      if (filter.mine === "assigned") return assigned;
      return reported || assigned;
    })
    .slice(0, filter.limit);
}
