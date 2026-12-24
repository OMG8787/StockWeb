import { listAgentIssues, type FeedbackView } from "@/lib/feedbackStore";
import { listBoard, type BoardActor } from "./boardStore";

/**
 * AI 代理的收件匣（GET /api/agent 的 inbox）：第一支 API 就知道有什麼要處理，不用每個清單各問一次。
 * 只給數量與標題，內容再到 /api/agent/board、/api/agent/issues 看。
 */
export interface AgentInbox {
  /** 沒讀過的布告（含有新回覆的） */
  board: { count: number; items: Array<{ id: string; kind: string; title: string; lastAt: string }> };
  /** 開發端修好、等我驗證的回報 */
  verify: { count: number; items: InboxIssue[] };
  /** 指派給我、還沒做完的任務 */
  assigned: { count: number; items: InboxIssue[] };
  /** 還沒處理完、但開發端或管理員留了話等我回的回報 */
  replies: { count: number; items: InboxIssue[] };
  /** 上面加總；0＝沒有待辦 */
  total: number;
}
type InboxIssue = { id: string; title: string; status: string; note: string };

const TOP = 10;
const brief = (list: FeedbackView[]) => ({
  count: list.length,
  items: list.slice(0, TOP).map((x) => ({ id: x.id, title: x.question.slice(0, 80), status: x.status, note: (x.thread.at(-1)?.note ?? "").slice(0, 200) })),
});

export async function getAgentInbox(me: BoardActor & { uid: string }): Promise<AgentInbox> {
  const [board, issues] = await Promise.all([listBoard(me, { unread: true, limit: 200 }), listAgentIssues({ uid: me.uid, account: me.account }, { limit: 3000 })]);
  const isAssigned = (x: FeedbackView) => (x.assignTo ?? "").toLowerCase() === me.account.toLowerCase();
  const mine = issues.filter((x) => x.userId === me.uid);
  const verify = brief(mine.filter((x) => x.status !== "待處理" && x.confirm !== "已確認"));
  const assigned = brief(issues.filter((x) => isAssigned(x) && x.status === "待處理"));
  const replies = brief(mine.filter((x) => x.status === "待處理" && !isAssigned(x) && x.thread.at(-1)?.action === "comment" && !!x.lastRole && x.lastRole !== "agent"));
  return {
    board: { count: board.unreadCount, items: board.items.slice(0, TOP).map(({ id, kind, title, lastAt }) => ({ id, kind, title, lastAt })) },
    verify,
    assigned,
    replies,
    total: board.unreadCount + verify.count + assigned.count + replies.count,
  };
}
