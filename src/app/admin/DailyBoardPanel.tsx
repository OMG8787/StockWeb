"use client";

import { useCallback, useEffect, useState } from "react";
import { btnGhost, btnPrimary, cardCls } from "@/components/auth/ui";

/** /admin 布告欄最上面：每日布告欄清單（跟 GET /api/agent/daily-board?format=text 同一份文字） */
export default function DailyBoardPanel() {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setCopied(false);
    try {
      const res = await fetch("/api/agent/daily-board?format=text", { cache: "no-store" });
      const body = await res.text();
      if (!res.ok) throw new Error("載入失敗");
      setText(body);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className={`${cardCls} space-y-2`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">📋 每日布告欄清單</h2>
        <button type="button" className={`${btnGhost} ml-auto text-sm`} disabled={busy} onClick={load}>
          {busy ? "載入中…" : "重新整理"}
        </button>
        <button
          type="button"
          className={`${btnPrimary} text-sm`}
          disabled={!text}
          onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setError("無法複製，請手動選取"))}
        >
          {copied ? "已複製" : "一鍵複製"}
        </button>
      </div>
      {error && <p className="text-sm text-(--price-up)">{error}</p>}
      {text && <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs">{text}</pre>}
    </div>
  );
}
