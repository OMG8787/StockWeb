"use client";

import { useEffect, useState } from "react";
import { btnGhost, cardCls, inputCls } from "@/components/auth/ui";
import type { CommLogEntry } from "@/lib/archive/commLog";

const taipeiToday = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);

/**
 * /admin「🗂 溝通紀錄」：AI 代理（Muse）與開發者（Claude）之間的往來（只給系統管理員；不對代理公開）。
 * 資料：GET /api/ops/comm-log（lib/archive/commLog.ts）。
 */
export default function CommLogPanel() {
  const [day, setDay] = useState(taipeiToday);
  const [days, setDays] = useState(1);
  const [actor, setActor] = useState("");
  const [items, setItems] = useState<CommLogEntry[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<number | null>(null);

  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    const q = new URLSearchParams({ day, days: String(days), limit: "500", ...(actor ? { actor } : {}) });
    fetch(`/api/ops/comm-log?${q}`, { cache: "no-store" })
      .then(async (res) => {
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
        if (alive) {
          setError("");
          setItems(j.items);
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [day, days, actor, reload]);

  const time = (iso: string) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(iso));

  return (
    <section className={`${cardCls} space-y-3`}>
      <h2 className="font-semibold">🗂 溝通紀錄（AI 代理 ↔ 開發者）</h2>
      <p className="text-xs text-(--text-muted)">AI 代理用 API 金鑰的回報、留言、確認／退回、寫入新聞與研究、問 AI，以及開發者的回覆。只有系統管理員看得到，不對代理公開；只增不刪。</p>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={`${inputCls} w-auto`} />
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${inputCls} w-auto`}>
          {[1, 3, 7, 14].map((n) => (
            <option key={n} value={n}>往前 {n} 天</option>
          ))}
        </select>
        <select value={actor} onChange={(e) => setActor(e.target.value)} className={`${inputCls} w-auto`}>
          <option value="">全部</option>
          <option value="agent">🤖 AI 代理</option>
          <option value="claude">🛠 開發者</option>
        </select>
        <button type="button" className={btnGhost} onClick={() => setReload((n) => n + 1)}>重新整理</button>
      </div>
      {error && <p className="text-sm text-(--price-down)">{error}</p>}
      {items && items.length === 0 && <p className="text-sm text-(--text-muted)">這段期間沒有紀錄。</p>}
      {items && items.length > 0 && (
        <ul className="divide-y divide-(--gridline) text-sm">
          {items.map((e, i) => (
            <li key={`${e.at}-${i}`} className="py-2">
              <button type="button" className="flex w-full flex-wrap items-baseline gap-2 text-left" onClick={() => setOpen(open === i ? null : i)}>
                <span className="tabular-nums text-(--text-muted)">{time(e.at)}</span>
                <span>{e.actor === "agent" ? "🤖" : "🛠"} {e.name || e.account}</span>
                <code className="text-xs">{e.method} {e.path}{e.query}</code>
                <span className={e.status >= 400 ? "text-(--price-down)" : "text-(--text-muted)"}>{e.status}</span>
              </button>
              {open === i && (
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-(--surface-2) p-2 text-xs">{e.request || "（沒有內容）"}</pre>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded bg-(--surface-2) p-2 text-xs">{e.response || "（沒有內容）"}</pre>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
