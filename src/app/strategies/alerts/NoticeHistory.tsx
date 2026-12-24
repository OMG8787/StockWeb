"use client";

import { useState } from "react";
import type { NoticeRecord } from "@/lib/strategy/noticeStore";

/** 全部通知紀錄（伺服器保存，跨裝置）：每則寫明帳號、來源、規則、時間。按下才讀，不佔平常的流量。 */
export default function NoticeHistory() {
  const [data, setData] = useState<{ account: string; notices: NoticeRecord[] } | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");

  async function load() {
    setState("loading");
    try {
      const r = await fetch("/api/strategy/alerts/notices?limit=200", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json());
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="space-y-2 border-t border-(--gridline) pt-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">全部通知紀錄{data ? `（帳號 ${data.account}，${data.notices.length} 則）` : ""}</h3>
        <button type="button" className="rounded border border-(--border) px-2 py-0.5 text-xs" disabled={state === "loading"} onClick={() => void load()}>
          {state === "loading" ? "讀取中…" : data ? "重新整理" : "查看"}
        </button>
      </div>
      {state === "failed" && <p className="text-xs text-(--price-up)">讀取失敗，請稍後再按一次。</p>}
      {data && data.notices.length === 0 && <p className="text-xs text-(--text-muted)">還沒有紀錄。2026-12-25 起跳出的通知才會記在這裡。</p>}
      {data && data.notices.length > 0 && (
        <ul className="max-h-80 space-y-1.5 overflow-y-auto">
          {data.notices.map((n) => (
            <li key={n.id} className="border-b border-(--gridline) pb-1.5 [overflow-wrap:anywhere] last:border-0">
              <span className="block font-medium">{n.title}</span>
              {n.body && <span className="block whitespace-pre-line text-xs text-(--text-secondary)">{n.body}</span>}
              <span className="block text-xs text-(--text-muted)">
                {n.at.slice(5, 16)}・來源：{n.source}
                {n.rule ? `（${n.rule}）` : ""}・{n.device}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
