"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { btnGhost, btnPrimary, cardCls, inputCls, sendJson } from "@/components/auth/ui";
import type { AccountLink } from "@/lib/auth/accountLinks";

/** 帳號設定頁「🔗 連結帳號」：申請、確認、解除、開關代操作；管理員可直接綁定兩個帳號。 */
export default function AccountLinksPanel({ myAccount, admin }: { myAccount: string; admin: boolean }) {
  const [items, setItems] = useState<AccountLink[] | null>(null);
  const [account, setAccount] = useState("");
  const [pair, setPair] = useState({ a: myAccount, b: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let gone = false;
    fetch("/api/auth/links", { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, body: await r.json() }))
      .then(({ ok, body }) => {
        if (gone) return;
        if (ok) setItems(body.items);
        else setMsg({ ok: false, text: body.error ?? "連結清單讀取失敗" });
      })
      .catch(() => !gone && setMsg({ ok: false, text: "連結清單讀取失敗，請重新整理" }));
    return () => {
      gone = true;
    };
  }, []);

  async function act(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setMsg(null);
    try {
      setItems((await sendJson<{ items: AccountLink[] }>("/api/auth/links", body)).items);
      setMsg({ ok: true, text: done });
      return true;
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${cardCls} space-y-4`}>
      <div>
        <h2 className="font-semibold">🔗 連結帳號</h2>
        <p className="mt-1 text-xs text-(--text-secondary)">
          連結後，兩個帳號可以互看模擬倉、交易紀錄、策略與回報，並在{" "}
          <Link href="/sim/accounts" className="text-(--accent) underline">
            合併比較
          </Link>{" "}
          放在一起看。只能查看，不能代替對方操作，除非對方自己打開。庫存、關注清單、密碼與金鑰不會分享。
        </p>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-(--price-down)" : "text-(--price-up)"}`} role={msg.ok ? undefined : "alert"}>{msg.text}</p>}
      {items && items.length > 0 && (
        <ul className="divide-y divide-(--gridline) border-y border-(--gridline) text-sm">
          {items.map((l) => (
            <li key={l.id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{l.other.account}</span>
                <span className="text-xs text-(--text-muted)">
                  {l.status === "已連結" ? "已連結" : l.direction === "sent" ? "等對方確認" : "想跟你連結"}
                </span>
                <span className="ml-auto flex gap-2">
                  {l.status === "待確認" && l.direction === "received" && (
                    <>
                      <button type="button" disabled={busy} className={btnPrimary} onClick={() => act({ action: "accept", id: l.id }, `已跟 ${l.other.account} 連結`)}>
                        同意
                      </button>
                      <button type="button" disabled={busy} className={btnGhost} onClick={() => act({ action: "reject", id: l.id }, "已拒絕")}>
                        拒絕
                      </button>
                    </>
                  )}
                  {(l.status === "已連結" || l.direction === "sent") && (
                    <button
                      type="button"
                      disabled={busy}
                      className={btnGhost}
                      onClick={() => confirm(`解除跟 ${l.other.account} 的連結？雙方就看不到彼此的資料，兩邊的資料都不會刪除。`) && act({ action: "remove", id: l.id }, l.status === "已連結" ? "已解除連結" : "已取消申請")}
                    >
                      {l.status === "已連結" ? "解除" : "取消申請"}
                    </button>
                  )}
                </span>
              </div>
              {l.status === "已連結" && (
                <>
                  <label className="flex items-start gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={l.iAllow}
                      disabled={busy}
                      onChange={(e) =>
                        (!e.target.checked || confirm(`允許 ${l.other.account} 操作你的模擬倉？對方可以下單、執行策略、修改模擬倉設定，但不能新建或刪除。`)) &&
                        act({ action: "allow", id: l.id, allow: e.target.checked }, e.target.checked ? "已開放代操作" : "已關閉代操作")
                      }
                    />
                    <span>允許 {l.other.account} 操作我的模擬倉（下單、執行、改設定；不能新建或刪除）</span>
                  </label>
                  <p className="text-xs text-(--text-muted)">{l.theyAllow ? `${l.other.account} 已開放你操作對方的模擬倉` : `${l.other.account} 只開放你查看`}</p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await act({ action: "request", account }, `已送出申請。請用 ${account} 登入，到帳號設定按「同意」`)) setAccount("");
        }}
      >
        <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1 text-xs">
          要連結的帳號
          <input value={account} onChange={(e) => setAccount(e.target.value)} className={inputCls} autoComplete="off" />
        </label>
        <button type="submit" disabled={busy || !account.trim()} className={btnPrimary}>
          送出申請
        </button>
      </form>
      {admin && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act({ action: "admin", accountA: pair.a, accountB: pair.b }, `已綁定 ${pair.a} 與 ${pair.b}`)) setPair({ a: myAccount, b: "" });
          }}
        >
          <p className="basis-full text-xs text-(--text-secondary)">管理員可以直接綁定兩個帳號，不用對方確認；一樣只能查看。</p>
          {(["a", "b"] as const).map((k) => (
            <label key={k} className="flex min-w-0 flex-1 basis-36 flex-col gap-1 text-xs">
              {k === "a" ? "第一個帳號" : "第二個帳號"}
              <input value={pair[k]} onChange={(e) => setPair({ ...pair, [k]: e.target.value })} className={inputCls} autoComplete="off" />
            </label>
          ))}
          <button type="submit" disabled={busy || !pair.a.trim() || !pair.b.trim()} className={btnGhost}>
            直接綁定
          </button>
        </form>
      )}
    </section>
  );
}
