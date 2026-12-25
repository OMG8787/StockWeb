"use client";

import { useEffect, useState } from "react";
import { btnGhost, btnPrimary, cardCls, inputCls, sendJson } from "@/components/auth/ui";
import type { AdminKeyView } from "@/lib/ai/adminProviderKeys";

const API = "/api/admin/ai-keys";
const PROVIDERS = [
  { id: "gemini", label: "Gemini" },
  { id: "nvidia", label: "NVIDIA" },
  { id: "groq", label: "Groq" },
] as const;

/**
 * 管理頁直接新增 AI 金鑰（需求 9）。金鑰全文只在送出時經過一次，之後畫面只顯示末 4 碼。
 * 新增後到下面「🔢 AI 使用順序」按 🧪 測試，確認能用。
 */
export default function AiKeysPanel({ onChanged }: { onChanged?: () => void }) {
  const [items, setItems] = useState<AdminKeyView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<(typeof PROVIDERS)[number]["id"]>("gemini");
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  // reload 每加 1 就重抓清單（新增、刪除、移動後）
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch(API, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "讀取失敗");
        if (!cancelled) setItems(data.items);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setReload((n) => n + 1);
      onChanged?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cardCls}>
      <h2 className="text-base font-semibold">🔑 AI 金鑰（管理頁新增）</h2>
      <p className="mt-1 text-xs text-(--text-secondary)">
        只開放免費方案的 Gemini、NVIDIA、Groq（Claude 是付費的，不開放）。金鑰加密存放，畫面只顯示末 4 碼；同一家會排在伺服器環境變數的金鑰後面，額度用完自動換下一把。新增後請在下方「AI 使用順序」按 🧪 測試。
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await sendJson(API, { action: "add", provider, key, label });
            setKey("");
            setLabel("");
          });
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-xs text-(--text-muted)">供應商</span>
          <select className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs text-(--text-muted)">金鑰</span>
          <input className={inputCls} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="貼上金鑰" required />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-(--text-muted)">備註（選填）</span>
          <input className={inputCls} value={label} maxLength={30} onChange={(e) => setLabel(e.target.value)} placeholder="例如：第二個帳號" />
        </label>
        <button type="submit" className={btnPrimary} disabled={busy || !key.trim()}>＋ 新增</button>
      </form>
      {error && <p className="mt-2 text-xs text-(--price-up)">{error}</p>}
      {!items ? (
        <p className="mt-2 text-xs text-(--text-muted)">讀取中…</p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-xs text-(--text-muted)">還沒有在管理頁新增的金鑰（目前只用伺服器環境變數裡的）。</p>
      ) : (
        <ul className="mt-2 divide-y divide-(--gridline) text-xs">
          {items.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{PROVIDERS.find((p) => p.id === k.provider)?.label}</span>
              <span className="font-mono text-(--text-muted)">…{k.last4}</span>
              {k.label && <span>{k.label}</span>}
              <span className="text-(--text-muted)">{k.addedAt.slice(0, 16).replace("T", " ")}（{k.addedBy}）</span>
              {k.broken && <span className="text-(--price-up)">解不開（伺服器密鑰換過），請刪除重新輸入</span>}
              <span className="ml-auto flex gap-1">
                <button type="button" className={`${btnGhost} !py-0.5 text-xs`} disabled={busy} onClick={() => run(() => sendJson(API, { action: "move", id: k.id, dir: -1 }))} aria-label="往前">↑</button>
                <button type="button" className={`${btnGhost} !py-0.5 text-xs`} disabled={busy} onClick={() => run(() => sendJson(API, { action: "move", id: k.id, dir: 1 }))} aria-label="往後">↓</button>
                <button
                  type="button"
                  className={`${btnGhost} !py-0.5 text-xs`}
                  disabled={busy}
                  onClick={() => {
                    if (!confirm(`刪除 ${k.provider} …${k.last4}？`)) return;
                    void run(async () => {
                      const res = await fetch(`${API}?id=${encodeURIComponent(k.id)}`, { method: "DELETE" });
                      if (!res.ok) throw new Error((await res.json()).error ?? "刪除失敗");
                    });
                  }}
                >
                  刪除
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
