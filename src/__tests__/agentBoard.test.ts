import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStore, setStoreForTests } from "@/lib/auth/store";
import { boardAction, createPost, listBoard, readAll, replyPost, type BoardActor } from "@/lib/agentApi/boardStore";
import { getAgentInbox } from "@/lib/agentApi/inbox";
import { agentIssueAction, appendFeedback, listAgentIssues, updateFeedback } from "@/lib/feedbackStore";
import { valuationConclusion } from "@/lib/valuation/river";

const dev: BoardActor = { role: "developer", account: "claude", name: "Claude（開發者）" };
const muse: BoardActor = { role: "agent", account: "AustinMuse", name: "Muse" };
const boss: BoardActor = { role: "admin", account: "boss", name: "老闆" };
const t = (min: number) => new Date(Date.parse("2026-12-24T01:00:00Z") + min * 60_000);
const now = t(100).getTime();

beforeEach(() => setStoreForTests(new MemoryStore()));
afterEach(() => setStoreForTests(null));

describe("布告欄", () => {
  it("發文者自己算已讀，其他人未讀；標已讀後有新回覆會變回未讀", async () => {
    const p = await createPost(dev, { kind: "公告", title: "新功能", body: "內容" }, t(0));
    expect((await listBoard(dev, {}, now)).unreadCount).toBe(0);
    expect((await listBoard(muse, { unread: true }, now)).items.map((x) => x.id)).toEqual([p.id]);
    await boardAction(muse, p.id, "read", p.lastAt);
    expect((await listBoard(muse, {}, now)).unreadCount).toBe(0);
    const r = await replyPost(muse, p.id, "收到，已改用新欄位", t(5));
    expect(r.replies.map((x) => x.body)).toEqual(["收到，已改用新欄位"]);
    expect((await listBoard(muse, {}, now)).unreadCount).toBe(0);
    const forDev = await listBoard(dev, { unread: true }, now);
    expect(forDev.items).toHaveLength(1);
    expect(forDev.items[0].readBy).toEqual(["austinmuse"]);
  });

  it("讀完之後才進來的回覆，標已讀時不會被一起吃掉", async () => {
    const p = await createPost(muse, { kind: "提問", title: "問題", body: "？" }, t(0));
    await replyPost(boss, p.id, "第一則", t(1));
    const seen = (await listBoard(muse, { id: p.id }, now)).items[0].lastAt;
    await replyPost(dev, p.id, "第二則", t(2));
    await boardAction(muse, p.id, "read", seen);
    expect((await listBoard(muse, {}, now)).unreadCount).toBe(1);
    expect(await readAll(muse)).toBeLessThanOrEqual(1);
  });

  it("權限：代理不能置頂、不能結案別人的；回覆已結案的會重新打開", async () => {
    const p = await createPost(dev, { kind: "決定", title: "定案", body: "照 A", pinned: true }, t(0));
    await expect(createPost(muse, { kind: "公告", title: "x", body: "y", pinned: true })).rejects.toThrow("置頂");
    await expect(boardAction(muse, p.id, "close")).rejects.toThrow("自己發的");
    await expect(boardAction(muse, p.id, "unpin")).rejects.toThrow("置頂");
    await boardAction(boss, p.id, "close");
    expect((await listBoard(muse, { open: true }, now)).items).toHaveLength(0);
    expect((await replyPost(muse, p.id, "還有問題", t(3))).closed).toBe(false);
  });

  it("輸入檢查：類型、標題、內容、不存在的主題", async () => {
    await expect(createPost(muse, { kind: "閒聊", title: "x", body: "y" })).rejects.toThrow("kind 必須是");
    await expect(createPost(muse, { kind: "提問", title: " ", body: "y" })).rejects.toThrow("title");
    await expect(createPost(muse, { kind: "提問", title: "x" })).rejects.toThrow("body");
    await expect(createPost(muse, { kind: "提問", title: "x".repeat(121), body: "y" })).rejects.toThrow("最多 120 字，目前 121 字");
    await expect(replyPost(muse, "BPnone", "hi")).rejects.toThrow("沒有這則");
  });

  it("超過 30 天沒讀過的舊布告不算未讀，置頂的仍算", async () => {
    await createPost(dev, { kind: "公告", title: "舊", body: "b" }, t(0));
    await createPost(dev, { kind: "公告", title: "舊但置頂", body: "b", pinned: true }, t(0));
    const later = now + 40 * 86_400_000;
    expect((await listBoard(muse, { unread: true }, later)).items.map((x) => x.title)).toEqual(["舊但置頂"]);
  });
});

describe("布告欄 API 身分", () => {
  it("沒有登入身分（服務金鑰）＝開發端；可以發文與讀取", async () => {
    vi.resetModules();
    const { setStoreForTests: set, MemoryStore: M } = await import("@/lib/auth/store");
    set(new M());
    const { GET, POST } = await import("@/app/api/agent/board/route");
    const url = "http://x/api/agent/board";
    const res = await POST(new NextRequest(url, { method: "POST", body: JSON.stringify({ kind: "公告", title: "a", body: "b", pinned: true }) }), undefined);
    expect(res.status).toBe(200);
    expect((await res.json()).item).toMatchObject({ role: "developer", pinned: true });
    expect((await (await GET(new NextRequest(url), undefined)).json()).items).toHaveLength(1);
    expect((await POST(new NextRequest(url, { method: "POST", body: "{}" }), undefined)).status).toBe(400);
    expect((await (await POST(new NextRequest(url, { method: "POST", body: "{壞掉" }), undefined)).json()).error).toContain("JSON");
    const issues = await import("@/app/api/agent/issues/route");
    const iss = await issues.POST(new NextRequest("http://x/api/agent/issues", { method: "POST", body: JSON.stringify({ category: "其他", title: "t", detail: "d".repeat(1200) }) }), undefined);
    expect((await iss.json()).truncated).toEqual(["detail 只存前 1000 字"]);
    set(null);
  });
});

describe("回報往來時間軸與收件匣", () => {
  const actor = { uid: "U-muse", account: "AustinMuse", name: "Muse", isAgent: true };
  const me = { ...muse, uid: "U-muse" };
  const report = (over = {}) => appendFeedback({ rating: "agent", category: "資料錯誤", question: "收盤價不對", answer: "", account: "AustinMuse", name: "Muse", at: new Date().toISOString(), ...over }, "U-muse");

  it("退回重改後，第一次的處理說明仍留在時間軸", async () => {
    const id = await report();
    await updateFeedback(id, { status: "已完成", resolveNote: "第一次修正 abc" }, null);
    await agentIssueAction(id, actor, "rework", "首頁還是錯");
    await updateFeedback(id, { status: "已完成", resolveNote: "第二次修正 def" }, null);
    const [x] = await listAgentIssues("all", { limit: 10 });
    expect(x.thread.map((e) => [e.role, e.action, e.note])).toEqual([
      ["developer", "resolved", "第一次修正 abc"],
      ["agent", "rework", "首頁還是錯"],
      ["developer", "resolved", "第二次修正 def"],
    ]);
    expect(x.lastRole).toBe("developer");
  });

  it("開發端留言不改狀態，出現在收件匣的 replies；代理回話後消失", async () => {
    const id = await report();
    const v = await updateFeedback(id, { comment: "請問是哪個頁面？" }, null);
    expect(v).toMatchObject({ status: "待處理", confirm: "未確認", lastRole: "developer" });
    expect(v.adminNote).toContain("請問是哪個頁面？");
    let box = await getAgentInbox(me);
    expect(box.replies.items).toMatchObject([{ id, note: "請問是哪個頁面？" }]);
    await agentIssueAction(id, actor, "comment", "個股頁");
    box = await getAgentInbox(me);
    expect(box.total).toBe(0);
    await expect(updateFeedback(id, { comment: " " }, null)).rejects.toThrow("不可空白");
  });

  it("收件匣分得出待驗證、指派任務、未讀布告", async () => {
    const id = await report();
    await updateFeedback(id, { status: "已完成", resolveNote: "修好了" }, null);
    await appendFeedback({ rating: "agent", category: "驗證任務", question: "請驗證 2330", answer: "", account: "claude", name: "Claude", assignTo: "austinmuse", at: new Date().toISOString() }, "");
    await createPost(dev, { kind: "公告", title: "新功能", body: "b" });
    const box = await getAgentInbox(me);
    expect([box.board.count, box.verify.count, box.assigned.count, box.replies.count, box.total]).toEqual([1, 1, 1, 0, 3]);
    await agentIssueAction(id, actor, "confirm", "");
    expect((await getAgentInbox(me)).verify.count).toBe(0);
  });

  it("沒有時間軸的舊資料：用處理說明還原，第一次有新動作時不會不見", async () => {
    const store = new MemoryStore();
    setStoreForTests(store);
    await store.batch([{ op: "append", table: "Feedback", row: { ID: "FBold", Rating: "agent", UserId: "U-muse", Question: "舊", Status: "已完成", Confirm: "未確認", ResolveNote: "舊的處理說明", ResolvedAt: "2026-12-20 10:00:00" } }]);
    const v = await agentIssueAction("FBold", actor, "rework", "又壞了");
    expect(v.thread.map((e) => e.note)).toEqual(["舊的處理說明", "又壞了"]);
  });
});

describe("河流圖結論：本益比與殖利率矛盾時要說明", () => {
  const per = { value: 21, percentile: 42, level: "中間" as const };
  it("差兩級以上說明原因，一致時照舊", () => {
    const bad = valuationConclusion(per, { value: 1.2, percentile: 16, level: "昂貴" });
    expect(bad).toContain("兩個指標看法不同（本益比中間、殖利率昂貴）");
    expect(bad).toContain("配息占獲利的比例比過去低");
    expect(valuationConclusion(per, { value: 5, percentile: 90, level: "便宜" })).toContain("比過去高");
    expect(valuationConclusion(per, { value: 2, percentile: 40, level: "中間" })).toContain("落在自己的歷史中間");
  });
});
