"use client";

import { useCallback, useEffect, useState } from "react";
import { btnGhost, btnPrimary, cardCls, inputCls, sendJson } from "@/components/auth/ui";
import type { BoardPost } from "@/lib/agentApi/boardStore";
import DailyBoardPanel from "./DailyBoardPanel";

const API = "/api/agent/board";
/** 跟 boardStore.BOARD_KINDS 相同（那個檔案用到 Node 模組，前端不能 import 值） */
const KINDS: BoardPost["kind"][] = ["公告", "提問", "提案", "決定", "進度"];
const ROLE_ICON: Record<BoardPost["role"], string> = { developer: "🛠", agent: "🤖", admin: "👤" };

/** /admin「📌 布告欄」：管理員、開發端（Claude）、AI 代理（Muse）三方的公告、提問與決定 */
export default function BoardPanel() {
  const [items, setItems] = useState<BoardPost[] | null>(null);
  const [kind, setKind] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ kind: BoardPost["kind"]; title: string; body: string; pinned: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ limit: "100", ...(kind ? { kind } : {}) });
      const res = await fetch(`${API}?${q}`, { cache: "no-store" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "載入失敗");
      setItems(d.items);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [kind]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function act(body: Record<string, unknown>, method: "POST" | "PATCH"): Promise<boolean> {
    setBusy(true);
    setError("");
    try {
      await sendJson(API, body, method);
      await load();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // 已結案但還沒讀的照樣列出來，不然有未讀卻找不到
  const shown = items?.filter((p) => !onlyOpen || !p.closed || p.unread);
  const unread = items?.filter((p) => p.unread).length ?? 0;

  return (
    <section className="space-y-3">
      <DailyBoardPanel />
      <div className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">📌 布告欄</h2>
          {unread > 0 && <span className="rounded-full bg-(--price-up) px-2 py-0.5 text-xs text-white">{unread} 則未讀</span>}
          <button type="button" className={`${btnPrimary} ml-auto text-sm`} onClick={() => setDraft(draft ? null : { kind: "公告", title: "", body: "", pinned: false })}>
            ＋ 新增
          </button>
        </div>
        <p className="text-xs text-(--text-muted)">你、開發端和 AI 代理都看得到，可以互相公告、提問、記錄決定。具體的錯誤請用「💬 使用者回饋」，才會追蹤到修好為止。</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select aria-label="類型" value={kind} onChange={(e) => setKind(e.target.value)} className={`${inputCls} w-auto`}>
            <option value="">全部類型</option>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            不顯示已結案
          </label>
          <button type="button" className={`${btnGhost} text-xs`} onClick={load}>
            重新整理
          </button>
          {unread > 0 && (
            <button type="button" className={`${btnGhost} text-xs`} disabled={busy} onClick={() => act({ action: "read-all" }, "PATCH")}>
              全部標已讀
            </button>
          )}
        </div>
        {draft && (
          <form
            className="space-y-2 rounded-md bg-(--surface-2) p-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(draft, "POST")) setDraft(null);
            }}
          >
            <div className="flex flex-wrap gap-2">
              <select aria-label="新布告的類型" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as BoardPost["kind"] })} className={`${inputCls} w-auto`}>
                {KINDS.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <input aria-label="標題" required maxLength={120} placeholder="標題（一句話）" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} className={`${inputCls} min-w-0 flex-1`} />
            </div>
            <textarea aria-label="內容" required maxLength={4000} rows={4} placeholder="內容" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className={inputCls} />
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1 text-xs">
                <input type="checkbox" checked={draft.pinned} onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })} />
                置頂
              </label>
              <button type="submit" className={`${btnPrimary} ml-auto text-sm`} disabled={busy}>
                發布
              </button>
              <button type="button" className={`${btnGhost} text-sm`} onClick={() => setDraft(null)}>
                取消
              </button>
            </div>
          </form>
        )}
        {error && <p className="text-sm text-(--price-up)">⚠️ {error}</p>}
      </div>
      {!items && !error && <p className="text-sm text-(--text-muted)">載入中…</p>}
      {shown?.length === 0 && <p className="text-sm text-(--text-muted)">{kind || onlyOpen ? "沒有符合條件的布告。" : "還沒有布告，按「＋ 新增」發第一則。"}</p>}
      {shown?.map((p) => (
        <PostCard key={p.id} post={p} busy={busy} act={act} />
      ))}
    </section>
  );
}

function PostCard({ post: p, busy, act }: { post: BoardPost; busy: boolean; act: (body: Record<string, unknown>, method: "POST" | "PATCH") => Promise<boolean> }) {
  const [reply, setReply] = useState("");
  const patch = (action: string) => act({ id: p.id, action, ...(action === "read" ? { seenAt: p.lastAt } : {}) }, "PATCH");
  return (
    <article className={`${cardCls} space-y-2 text-sm ${p.unread ? "!border-(--accent)" : ""}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-(--text-muted)">
        {p.pinned && <span title="置頂">📌</span>}
        <span className="rounded bg-(--page-plane) px-1.5 text-(--text-secondary)">{p.kind}</span>
        <span>
          {ROLE_ICON[p.role]} {p.name}
        </span>
        <span className="tabular-nums">{p.atTaipei.slice(0, 16)}</span>
        {p.unread && <span className="font-semibold text-(--accent)">未讀</span>}
        {p.closed && <span>已結案</span>}
        <span className="ml-auto">{p.readBy.length > 0 ? `已讀：${p.readBy.join("、")}` : "還沒有人讀"}</span>
      </div>
      <h3 className="font-semibold break-words">{p.title}</h3>
      <p className="whitespace-pre-wrap break-words">{p.body}</p>
      {p.replies.length > 0 && (
        <ul className="space-y-2 border-l-2 border-(--gridline) pl-3">
          {p.replies.map((r) => (
            <li key={r.id}>
              <p className="text-xs text-(--text-muted)">
                {ROLE_ICON[r.role]} {r.name}　{r.atTaipei.slice(0, 16)}
              </p>
              <p className="whitespace-pre-wrap break-words">{r.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (reply.trim() && (await act({ replyTo: p.id, body: reply }, "POST"))) setReply("");
        }}
      >
        <input aria-label={`回覆「${p.title}」`} placeholder="回覆…" maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} className={`${inputCls} min-w-0 flex-1`} />
        <button type="submit" className={`${btnGhost} text-xs`} disabled={busy || !reply.trim()}>
          送出
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        {p.unread && (
          <button type="button" className={`${btnGhost} text-xs`} disabled={busy} onClick={() => patch("read")}>
            標已讀
          </button>
        )}
        <button type="button" className={`${btnGhost} text-xs`} disabled={busy} onClick={() => patch(p.pinned ? "unpin" : "pin")}>
          {p.pinned ? "取消置頂" : "置頂"}
        </button>
        <button type="button" className={`${btnGhost} text-xs`} disabled={busy} onClick={() => patch(p.closed ? "reopen" : "close")}>
          {p.closed ? "重新打開" : "結案"}
        </button>
      </div>
    </article>
  );
}
