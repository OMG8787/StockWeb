"use client";

import { useEffect, useState } from "react";
import { btnGhost, btnPrimary, cardCls, inputCls, sendJson } from "@/components/auth/ui";
import { AGENT_PROMPTS } from "@/lib/agentApi/prompts";

/**
 * 帳號設定頁「🔌 API 與 AI 串接」（2026-12-22 使用者要求，做法參考 FonegleWeb）：產生 API 金鑰（2026-12-25 起可在清單按「顯示」再看）、
 * 複製已經填好網址與金鑰的提示詞給 Muse 等 AI 代理、停用金鑰。管理員可以替其他帳號產生。
 */

interface KeyItem {
  id: string;
  userId: string;
  account: string;
  name: string;
  scope: "rw" | "read";
  last4: string;
  active: boolean;
  createdAt: string;
  createdBy: string;
  lastUsedAt: string;
  revokedAt: string;
  revealable: boolean;
}

interface UserOpt {
  userId: string;
  account: string;
  name: string;
  canUseApi: boolean;
}

const SCOPE_LABEL = { rw: "照帳號權限（可讀可寫）", read: "只能讀取" } as const;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function ApiKeysPanel({ myAccount }: { myAccount: string }) {
  const [items, setItems] = useState<KeyItem[] | null>(null);
  const [users, setUsers] = useState<UserOpt[] | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"rw" | "read">("rw");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState<{ key: string; item: KeyItem } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  /** 按「顯示」解開的金鑰全文（id → key），按「隱藏」移除 */
  const [shown, setShown] = useState<Record<string, string>>({});
  const baseUrl = typeof window === "undefined" ? "" : window.location.origin;

  // reload 每加 1 就重抓一次清單（產生、停用後）
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/api-keys", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error ?? `讀取失敗（${res.status}）`);
        setItems(data.items);
        setUsers(data.users);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);
  const load = () => setReload((n) => n + 1);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await sendJson<{ key: string; item: KeyItem }>("/api/auth/api-keys", { name, scope, ...(target ? { userId: target } : {}) });
      setNewKey(r);
      setName("");
      load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(k: KeyItem) {
    if (!confirm(`停用「${k.name}」（…${k.last4}）？停用後用這把金鑰的程式會立刻（最慢 1 分鐘）無法使用。`)) return;
    try {
      const res = await fetch(`/api/auth/api-keys?id=${encodeURIComponent(k.id)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "停用失敗");
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function reveal(k: KeyItem) {
    setError(null);
    try {
      const r = await sendJson<{ key: string }>("/api/auth/api-keys/reveal", { id: k.id });
      setShown((m) => ({ ...m, [k.id]: r.key }));
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const hide = (id: string) =>
    setShown((m) => {
      const next = { ...m };
      delete next[id];
      return next;
    });

  async function copy(label: string, text: string) {
    setCopied((await copyText(text)) ? label : "複製失敗，請手動選取");
    setTimeout(() => setCopied(null), 2500);
  }

  const keyForPrompt = newKey?.key ?? "（把你的 API 金鑰貼在這裡）";

  return (
    <section className={`${cardCls} space-y-4`}>
      <div>
        <h2 className="font-semibold">🔌 API 與 AI 串接</h2>
        <p className="mt-1 text-xs text-(--text-secondary)">
          產生 API 金鑰交給 AI 代理（例如 Muse）或排程程式，它就能自動登入、查資料、操作模擬倉與策略、回報問題、寫入新聞。金鑰的權限＝那個帳號在網站上的權限。
          <a href="/help/api" className="ml-1 text-(--accent) underline">API 使用說明</a>
        </p>
        <p className="mt-1 text-xs text-(--text-secondary)">
          <b>可以同時有很多把，新增不會讓舊的失效。</b>例如 AI 排程用一把、手機小工具再開一把（只看資料就選「只能讀取」），各自停用、互不影響。
          之後忘記了，可以在下面「金鑰清單」按「顯示」再看一次（只有本人或管理員登入後能看；金鑰本身不能拿來查金鑰）。2026-12-25 以前產生的舊金鑰只存比對碼，無法顯示，需要的話再開一把新的。
        </p>
        <p className="mt-1 text-xs text-(--text-muted)">⚠️ 金鑰等於帳號權限，請當作密碼保管；不用了就按「停用」。管理員重設密碼或刪除帳號時，該帳號的金鑰會全部刪除。</p>
      </div>

      <form onSubmit={create} className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 basis-40 flex-col gap-1 text-xs">
          名稱（用途）
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="例如：手機小工具" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          範圍
          <select value={scope} onChange={(e) => setScope(e.target.value as "rw" | "read")} className={inputCls}>
            <option value="rw">{SCOPE_LABEL.rw}</option>
            <option value="read">{SCOPE_LABEL.read}</option>
          </select>
        </label>
        {users && (
          <label className="flex flex-col gap-1 text-xs">
            給哪個帳號（管理員）
            <select value={target} onChange={(e) => setTarget(e.target.value)} className={inputCls}>
              <option value="">自己</option>
              {users
                .filter((u) => u.account.toLowerCase() !== myAccount.toLowerCase())
                .map((u) => (
                  <option key={u.userId} value={u.userId} disabled={!u.canUseApi}>
                    {u.name}（{u.account}）{u.canUseApi ? "" : "－沒有 API 串接權限"}
                  </option>
                ))}
            </select>
          </label>
        )}
        <button type="submit" className={btnPrimary} disabled={busy}>
          {busy ? "產生中…" : "＋ 產生新金鑰"}
        </button>
      </form>
      {users && <p className="text-xs text-(--text-muted)">要給 Muse 用：先到管理頁替 Muse 建立帳號並勾「API 串接」與需要的功能權限，再在這裡選它產生金鑰。</p>}
      {error && <p className="text-sm text-(--price-up)">{error}</p>}

      {newKey && (
        <div className="space-y-2 rounded-md border border-(--accent) bg-(--accent-soft) p-3 text-sm">
          <p className="font-medium">✅ 已產生「{newKey.item.name}」給 {newKey.item.account}——請複製保存（之後也可以在下面「金鑰清單」按「顯示」再看）：</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-(--surface-2) px-2 py-1 font-mono text-xs">{newKey.key}</code>
            <button type="button" className={btnGhost} onClick={() => copy("金鑰", newKey.key)}>
              複製金鑰
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">📋 複製給 AI 代理的提示詞{newKey ? "（已填好網址與剛產生的金鑰）" : "（產生金鑰後會自動填入）"}</h3>
        {AGENT_PROMPTS.map((p) => (
          <details key={p.id} className="rounded-md border border-(--gridline) p-2">
            <summary className="cursor-pointer text-sm">
              {p.title}
              <span className="ml-1 text-xs text-(--text-muted)">— {p.when}</span>
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-(--page-plane) p-2 text-xs">{p.build(baseUrl, keyForPrompt)}</pre>
            <button type="button" className={`${btnGhost} mt-2`} onClick={() => copy(p.title, p.build(baseUrl, keyForPrompt))}>
              複製這段提示詞
            </button>
          </details>
        ))}
        {copied && <p className="text-xs text-(--price-down)">{copied === "複製失敗，請手動選取" ? copied : `已複製：${copied}`}</p>}
      </div>

      <div>
        <h3 className="text-sm font-semibold">金鑰清單</h3>
        {!items ? (
          <p className="text-xs text-(--text-muted)">讀取中…</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-(--text-muted)">還沒有金鑰。</p>
        ) : (
          <ul className="mt-1 divide-y divide-(--gridline) text-xs">
            {items.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{k.name}</span>
                <span className="font-mono text-(--text-muted)">…{k.last4}</span>
                <span className="rounded bg-(--page-plane) px-1.5">{SCOPE_LABEL[k.scope]}</span>
                {users && <span className="text-(--text-secondary)">{k.account}</span>}
                <span className="text-(--text-muted)">建立 {k.createdAt.slice(0, 16)}（{k.createdBy}）</span>
                <span className="text-(--text-muted)">最後使用 {k.lastUsedAt ? k.lastUsedAt.slice(0, 16) : "—"}</span>
                {k.active ? (
                  <span className="ml-auto flex items-center gap-2">
                    {k.revealable ? (
                      <button type="button" className={`${btnGhost} !py-0.5 text-xs`} onClick={() => (shown[k.id] ? hide(k.id) : reveal(k))}>
                        {shown[k.id] ? "隱藏" : "顯示"}
                      </button>
                    ) : (
                      <span className="text-(--text-muted)" title="2026-12-25 以前產生的金鑰只存雜湊，無法顯示；要看全文請產生一把新的">舊金鑰無法顯示</span>
                    )}
                    <button type="button" className={`${btnGhost} !py-0.5 text-xs`} onClick={() => revoke(k)}>
                      停用
                    </button>
                  </span>
                ) : (
                  <span className="ml-auto text-(--text-muted)">已停用 {k.revokedAt.slice(0, 16)}</span>
                )}
                {shown[k.id] && (
                  <span className="flex w-full items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded bg-(--surface-2) px-2 py-1 font-mono">{shown[k.id]}</code>
                    <button type="button" className={`${btnGhost} !py-0.5 text-xs`} onClick={() => copy("金鑰", shown[k.id])}>
                      複製
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
