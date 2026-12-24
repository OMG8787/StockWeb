import { withCommLog } from "@/lib/archive/commLog";
import { after } from "next/server";
import { NextResponse, type NextRequest } from "next/server";
import { maybeDispatchAutoFix } from "@/lib/autoFix/dispatch";
import { hasPerm, isAdmin, PERM } from "@/lib/auth/permissions";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import {
  AGENT_ISSUE_ACTIONS,
  AGENT_ISSUE_CATEGORIES,
  AGENT_LOG_CATEGORIES,
  AGENT_PROPOSERS,
  FEEDBACK_KEEP,
  FEEDBACK_VIEWS,
  FeedbackError,
  agentIssueAction,
  appendFeedback,
  listAgentIssues,
  type AgentIssueAction,
  type FeedbackViewFilter,
} from "@/lib/feedbackStore";

/**
 * AI 代理問題回報看板（2026-12-22 使用者：「muse 一邊操作一邊回報問題，你偵測到問題就要直接做修改」「你們要互相監督、互相確認工作內容」）。
 * 存在 Feedback 表（rating＝agent），所以 scripts/check-feedback.py、/admin「使用者回饋」都看得到；
 * 開發者改完用 scripts/resolve-feedback.py 標已完成，回報者再用 PATCH 確認或退回。
 *
 * - POST：回報；本機腳本（服務金鑰、沒有登入身分）可帶 assignTo 指派任務給某個帳號（例如請 Muse 驗證）。
 * - GET：登入者看自己回報的＋指派給自己的；管理員與本機腳本看全部。
 * - PATCH：{ id, action, note }，見 feedbackStore.agentIssueAction。開發端用 scripts/resolve-feedback.py（標狀態或 --comment 只留言）。
 * - 每筆的 thread＝完整往來時間軸，lastAt／lastRole＝最後一次有動作的時間與是誰。
 */
/** 各欄位最多幾字；超過的會截斷並在回應的 truncated 列出（回報不因太長而被拒收，但要讓回報者知道） */
const FIELD_MAX: Record<string, number> = { title: 120, detail: 1000, expected: 500, actual: 500, evidence: 800, note: 1000 };
const truncatedOf = (b: Record<string, unknown>) =>
  Object.entries(FIELD_MAX).filter(([k, max]) => typeof b[k] === "string" && (b[k] as string).trim().length > max).map(([k, max]) => `${k} 只存前 ${max} 字`);
const withTruncated = (b: Record<string, unknown>) => {
  const t = truncatedOf(b);
  return t.length ? { truncated: t } : {};
};
const clip = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function handlePOST(req: NextRequest) {
  const s = sessionFrom(req);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const category = clip(b.category, 20);
  if (!(AGENT_ISSUE_CATEGORIES as readonly string[]).includes(category)) {
    return NextResponse.json({ error: `category 必須是：${AGENT_ISSUE_CATEGORIES.join("、")}` }, { status: 400 });
  }
  const title = clip(b.title, FIELD_MAX.title);
  const detail = clip(b.detail, FIELD_MAX.detail);
  if (!title) return NextResponse.json({ error: "缺少 title（一句話說明問題）" }, { status: 400 });
  const extra = [
    ["預期", clip(b.expected, FIELD_MAX.expected)],
    ["實際", clip(b.actual, FIELD_MAX.actual)],
    ["證據", clip(b.evidence, FIELD_MAX.evidence)],
  ].filter(([, v]) => v).map(([k, v]) => `【${k}】${v}`).join("\n");
  const assignTo = !s ? clip(b.assignTo, 60) : "";
  const logCategory = clip(b.logCategory, 20);
  if (logCategory && !(AGENT_LOG_CATEGORIES as readonly string[]).includes(logCategory)) {
    return NextResponse.json({ error: `logCategory 必須是：${AGENT_LOG_CATEGORIES.join("、")}` }, { status: 400 });
  }
  const proposedBy = clip(b.proposedBy, 20) || (s ? "" : "developer");
  if (proposedBy && !(AGENT_PROPOSERS as readonly string[]).includes(proposedBy)) {
    return NextResponse.json({ error: `proposedBy 必須是：${AGENT_PROPOSERS.join("、")}` }, { status: 400 });
  }
  try {
    const id = await appendFeedback(
      {
        rating: "agent",
        category,
        question: title,
        answer: extra,
        ...(detail ? { reason: detail } : {}),
        ...(clip(b.symbol, 20) ? { symbol: clip(b.symbol, 20) } : {}),
        ...(clip(b.page, 200) ? { page: clip(b.page, 200) } : {}),
        ...(assignTo ? { assignTo } : {}),
        ...(logCategory ? { logCategory } : {}),
        ...(proposedBy ? { proposedBy } : {}),
        ...(s ? { account: s.acc, name: s.name } : { account: "claude", name: "Claude（開發者）" }),
        at: new Date().toISOString(),
      },
      s?.uid ?? "",
    );
    // 打開「自動修改發布」時通知 GitHub 啟動修改流程（20 分鐘內多筆合併一次；失敗不影響回報）
    try {
      after(() => maybeDispatchAutoFix());
    } catch {
      void maybeDispatchAutoFix(); // 不在請求範圍內（例如單元測試）
    }
    return NextResponse.json({ ok: true, id, ...withTruncated(b) });
  } catch (err) {
    return authErrorResponse(err);
  }
}

async function handleGET(req: NextRequest) {
  const s = sessionFrom(req);
  const p = req.nextUrl.searchParams;
  const view = p.get("view") ?? "all";
  if (!(FEEDBACK_VIEWS as readonly string[]).includes(view)) {
    return NextResponse.json({ error: "view 必須是 open、review、confirmed 或 all" }, { status: 400 });
  }
  const mineRaw = p.get("mine");
  const mine = mineRaw === "reported" || mineRaw === "assigned" ? mineRaw : undefined;
  const limit = Math.min(Math.max(Math.floor(Number(p.get("limit") ?? "50")) || 50, 1), 500);
  try {
    const who = !s || (isAdmin(s.perms) && !mine) ? "all" : { uid: s.uid, account: s.acc };
    const logCat = p.get("logCategory");
    const proposer = p.get("proposedBy");
    const since = p.get("since");
    const items = (await listAgentIssues(who, { view: view as FeedbackViewFilter, limit: logCat || proposer || since ? FEEDBACK_KEEP : limit, mine }))
      .filter((x) => (!logCat || x.logCategory === logCat) && (!proposer || x.proposedBy === proposer) && (!since || (x.lastAt || x.at) > since))
      .slice(0, limit);
    return NextResponse.json({ count: items.length, items: items.map(({ userId: _u, ...rest }) => (void _u, rest)) });
  } catch (err) {
    return authErrorResponse(err);
  }
}

async function handlePATCH(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "本機腳本請用 scripts/resolve-feedback.py 標處理狀態" }, { status: 400 });
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const id = clip(b.id, 40);
  const action = clip(b.action, 20) as AgentIssueAction;
  if (!id) return NextResponse.json({ error: "缺少 id" }, { status: 400 });
  if (!(AGENT_ISSUE_ACTIONS as readonly string[]).includes(action)) {
    return NextResponse.json({ error: `action 必須是：${AGENT_ISSUE_ACTIONS.join("、")}` }, { status: 400 });
  }
  try {
    const item = await agentIssueAction(id, { uid: s.uid, account: s.acc, name: s.name, isAgent: hasPerm(s.perms, [PERM.API]) }, action, b.note);
    const { userId: _u, ...rest } = item;
    void _u;
    return NextResponse.json({ item: rest, ...withTruncated(b) });
  } catch (err) {
    if (err instanceof FeedbackError) return NextResponse.json({ error: err.message }, { status: err.status });
    return authErrorResponse(err);
  }
}

// 代理與開發者的溝通紀錄（lib/archive/commLog.ts）
export const GET = withCommLog(handleGET);
export const POST = withCommLog(handlePOST);
export const PATCH = withCommLog(handlePATCH);
