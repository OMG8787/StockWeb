"use client";

import { useCallback, useEffect, useState } from "react";
import { PERM, PERMISSION_LIST, PERM_GROUPS, ROLE_TEMPLATES, STRATEGIES, type PermCode } from "@/lib/auth/permissions";
import { useProfile } from "@/lib/auth/useProfile";
import { btnGhost, btnPrimary, cardCls, inputCls, sendJson } from "@/components/auth/ui";
import FeedbackPanel from "./FeedbackPanel";
import AiOrderPanel from "./AiOrderPanel";
import CommLogPanel from "./CommLogPanel";
import BoardPanel from "./BoardPanel";

interface UserView {
  userId: string;
  account: string;
  name: string;
  perms: PermCode[];
  strategy: string;
  isActive: boolean;
  approval: "已核准" | "待審核" | "已拒絕";
  contact: string;
  resetRequestedAt: string;
  resetContact: string;
  mustChangePassword: boolean;
  note: string;
  createdAt: string;
  lastLoginAt: string;
  sessionCount: number;
  online: boolean;
  lastActiveAt: string;
}

interface SessionView {
  sessionId: string;
  userId: string;
  account: string;
  name: string;
  device: string;
  loginAt: string;
  lastActiveAt: string;
  online: boolean;
  isMe: boolean;
}

interface LogView {
  id: string;
  loginAt: string;
  account: string;
  name: string;
  result: string;
  device: string;
  ip: string;
  lastActiveAt: string;
  endAt: string;
  endReason: string;
}

interface Overview {
  users: UserView[];
  sessions: SessionView[];
  loginLog: LogView[];
  onlineMinutes: number;
}

type Tab = "users" | "sessions" | "log" | "feedback" | "ai-order" | "comm" | "board";
const REFRESH_MS = 60_000;

const th = "px-2 py-2 text-left text-xs font-medium text-(--text-muted) whitespace-nowrap";
const td = "px-2 py-2 align-top text-sm";

function OnlineDot({ online }: { online: boolean }) {
  return (
    <span
      className={`inline-block h-2.5 w-2.5 rounded-full ${online ? "bg-(--price-down)" : "bg-(--baseline)"}`}
      title={online ? "線上" : "離線"}
    />
  );
}

export default function AdminClient() {
  const me = useProfile();
  const [tab, setTab] = useState<Tab>("users");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/users", { cache: "no-store" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "載入失敗");
      setData(d);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    // 第一次載入放進 timer callback（不在 effect 本體同步 setState）
    const first = setTimeout(load, 0);
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  async function run(action: () => Promise<string | void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const msg = await action();
      if (msg) setNotice(msg);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const isSuper = me?.perms.includes(PERM.SUPER_ADMIN) ?? false;
  const onlineCount = data?.users.filter((u) => u.online).length ?? 0;
  const pendingCount = data?.users.filter((u) => u.approval === "待審核").length ?? 0;
  const resetCount = data?.users.filter((u) => u.resetRequestedAt).length ?? 0;
  // 待審核、申請重設密碼的排最前面
  const priority = (u: UserView) => (u.approval === "待審核" ? 0 : u.resetRequestedAt ? 1 : u.approval === "已拒絕" ? 3 : 2);
  const sortedUsers = data ? [...data.users].sort((a, b) => priority(a) - priority(b)) : [];

  return (
    // pb-24：避免右下角 AI 問答按鈕蓋住表格最後一列的操作按鈕
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">帳號與權限</h1>
        {data && (
          <span className="text-sm text-(--text-muted)">
            {data.users.length} 個帳號・{onlineCount} 人線上（{data.onlineMinutes} 分鐘內有活動）
          </span>
        )}
        {pendingCount > 0 && <span className="rounded-full bg-(--price-up) px-2 py-0.5 text-xs text-white">🆕 {pendingCount} 個帳號待審核</span>}
        {resetCount > 0 && <span className="rounded-full bg-(--price-up) px-2 py-0.5 text-xs text-white">🔑 {resetCount} 個重設密碼申請</span>}
        <button type="button" className={`${btnGhost} ml-auto`} onClick={() => run(async () => {})} disabled={busy}>
          🔄 重新整理
        </button>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-(--gridline)">
        {(
          [
            ["users", "👥 帳號與權限"],
            ["sessions", "🟢 登入狀態"],
            ["log", "🕒 登入紀錄"],
            ["feedback", "💬 使用者回饋"],
            ["board", "📌 布告欄"],
            ["ai-order", "🤖 AI 排序"],
            ["comm", "🗂 溝通紀錄"],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === id ? "border-(--accent) font-semibold" : "border-transparent text-(--text-secondary)"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className="rounded-md border border-(--price-up) px-3 py-2 text-sm text-(--price-up)">⚠️ {error}</p>}
      {notice && (
        <div className="flex items-start gap-3 rounded-md border border-(--accent) bg-(--accent-soft) px-3 py-2 text-sm">
          <p className="flex-1 whitespace-pre-line">{notice}</p>
          <button type="button" className="text-xs underline" onClick={() => setNotice("")}>
            關閉
          </button>
        </div>
      )}
      {!data && !error && <p className="text-sm text-(--text-muted)">載入中…</p>}

      {tab === "feedback" && <FeedbackPanel />}
      {tab === "board" && <BoardPanel />}
      {tab === "ai-order" && <AiOrderPanel />}
      {tab === "comm" && <CommLogPanel />}

      {data && tab === "users" && (
        <>
          <CreateUserForm isSuper={isSuper} busy={busy} run={run} />
          <p className="text-xs text-(--text-muted) md:hidden">權限表很寬，請左右滑動看所有權限與操作（建議用電腦管理權限）。</p>
          <div className="overflow-x-auto rounded-lg border border-(--gridline) bg-(--surface-1)">
            <table className="w-full min-w-[1500px]">
              <thead className="border-b border-(--gridline)">
                {/* 權限依功能分組（2026-12-25 拆成每個頁面一項，分組才好找） */}
                <tr>
                  <th className={th} />
                  {PERM_GROUPS.map((g) => (
                    <th key={g} colSpan={PERMISSION_LIST.filter((p) => p.group === g).length} className={`${th} border-x border-(--gridline) text-center`}>
                      {g}
                    </th>
                  ))}
                  <th className={th} colSpan={3} />
                </tr>
                <tr>
                  <th className={th}>帳號</th>
                  {PERMISSION_LIST.map((p) => (
                    <th key={p.code} className={`${th} text-center`} title={p.detail}>
                      {p.label}
                    </th>
                  ))}
                  <th className={th}>投資風格</th>
                  <th className={th}>狀態</th>
                  <th className={th}>操作</th>
                </tr>
              </thead>
              <tbody>
                {sortedUsers.map((u) => (
                  <UserRow key={`${u.userId}:${u.perms.join(",")}:${u.strategy}:${u.isActive}`} user={u} isSuper={isSuper} busy={busy} run={run} />
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-(--text-muted)">
            勾選後按「儲存」生效；對方下一次操作（最慢 5 分鐘內）就會套用新權限。停用帳號會立即結束該帳號所有登入。
          </p>
        </>
      )}

      {data && tab === "sessions" && (
        <>
        {/* 手機：一台裝置一張卡片（2026-12-31 使用者：每頁都要手機版）；md 以上照舊表格 */}
        <ul className="space-y-2 md:hidden">
          {data.sessions.length === 0 && <li className="text-sm text-(--text-muted)">目前沒有登入中的裝置</li>}
          {data.sessions.map((s) => (
            <li key={s.sessionId} className="rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <OnlineDot online={s.online} /> {s.name}
                  <span className="ml-1 text-xs text-(--text-muted)">{s.account}</span>
                  <div className="text-[12px] text-(--text-secondary) [overflow-wrap:anywhere]">{s.device}</div>
                  <div className="text-[12px] text-(--text-muted)">登入 {s.loginAt}・最後活動 {s.lastActiveAt}</div>
                </div>
                {s.isMe ? (
                  <span className="shrink-0 text-xs text-(--text-muted)">（目前這台）</span>
                ) : (
                  <button
                    type="button"
                    className={`${btnGhost} shrink-0 text-xs`}
                    disabled={busy}
                    onClick={() =>
                      confirm(`確定讓 ${s.name} 的「${s.device}」登出？`) &&
                      run(async () => {
                        await sendJson("/api/admin/kick", { sessionId: s.sessionId });
                        return `已讓 ${s.name} 的「${s.device}」登出`;
                      })
                    }
                  >
                    強制登出
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto rounded-lg border border-(--gridline) bg-(--surface-1) md:block">
          <table className="w-full min-w-[700px]">
            <thead className="border-b border-(--gridline)">
              <tr>
                <th className={th}>狀態</th>
                <th className={th}>使用者</th>
                <th className={th}>裝置</th>
                <th className={th}>登入時間</th>
                <th className={th}>最後活動</th>
                <th className={th}>操作</th>
              </tr>
            </thead>
            <tbody>
              {data.sessions.length === 0 && (
                <tr>
                  <td className={td} colSpan={6}>
                    目前沒有登入中的裝置
                  </td>
                </tr>
              )}
              {data.sessions.map((s) => (
                <tr key={s.sessionId} className="border-b border-(--gridline) last:border-0">
                  <td className={td}>
                    <OnlineDot online={s.online} /> {s.online ? "線上" : "閒置"}
                  </td>
                  <td className={td}>
                    {s.name}
                    <span className="ml-1 text-xs text-(--text-muted)">{s.account}</span>
                  </td>
                  <td className={td}>{s.device}</td>
                  <td className={td}>{s.loginAt}</td>
                  <td className={td}>{s.lastActiveAt}</td>
                  <td className={td}>
                    {s.isMe ? (
                      <span className="text-xs text-(--text-muted)">（目前這台）</span>
                    ) : (
                      <button
                        type="button"
                        className={btnGhost}
                        disabled={busy}
                        onClick={() =>
                          confirm(`確定讓 ${s.name} 的「${s.device}」登出？`) &&
                          run(async () => {
                            await sendJson("/api/admin/kick", { sessionId: s.sessionId });
                            return `已讓 ${s.name} 的「${s.device}」登出`;
                          })
                        }
                      >
                        強制登出
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}

      {data && tab === "log" && (
        <>
        <ul className="space-y-2 md:hidden">
          {data.loginLog.map((l) => (
            <li key={l.id} className="rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {l.name || "—"}
                  <span className="ml-1 text-xs text-(--text-muted)">{l.account}</span>
                </div>
                <span className={`shrink-0 text-xs ${l.result === "成功" ? "text-(--text-muted)" : "text-(--price-up)"}`}>{l.result}</span>
              </div>
              <div className="text-[12px] text-(--text-secondary) [overflow-wrap:anywhere]">
                {l.device}
                {l.ip && `・${l.ip}`}
              </div>
              <div className="text-[12px] text-(--text-muted)">
                登入 {l.loginAt}・最後活動 {l.lastActiveAt}
                {l.endAt ? `・結束 ${l.endAt}（${l.endReason}）` : l.result === "成功" ? "・登入中" : ""}
              </div>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto rounded-lg border border-(--gridline) bg-(--surface-1) md:block">
          <table className="w-full min-w-[800px]">
            <thead className="border-b border-(--gridline)">
              <tr>
                <th className={th}>登入時間</th>
                <th className={th}>使用者</th>
                <th className={th}>結果</th>
                <th className={th}>裝置／IP</th>
                <th className={th}>最後活動</th>
                <th className={th}>結束</th>
              </tr>
            </thead>
            <tbody>
              {data.loginLog.map((l) => (
                <tr key={l.id} className="border-b border-(--gridline) last:border-0">
                  <td className={td}>{l.loginAt}</td>
                  <td className={td}>
                    {l.name || "—"}
                    <span className="ml-1 text-xs text-(--text-muted)">{l.account}</span>
                  </td>
                  <td className={`${td} ${l.result === "成功" ? "" : "text-(--price-up)"}`}>{l.result}</td>
                  <td className={td}>
                    {l.device}
                    {l.ip && <span className="block text-xs text-(--text-muted)">{l.ip}</span>}
                  </td>
                  <td className={td}>{l.lastActiveAt}</td>
                  <td className={td}>
                    {l.endAt ? (
                      <>
                        {l.endAt}
                        <span className="block text-xs text-(--text-muted)">{l.endReason}</span>
                      </>
                    ) : l.result === "成功" ? (
                      <span className="text-xs text-(--text-muted)">登入中</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}

type Run = (action: () => Promise<string | void>) => Promise<void>;

/** 權限勾選；最高管理員欄只有最高管理員能勾。 */
function PermChecks({ perms, onChange, isSuper }: { perms: PermCode[]; onChange: (p: PermCode[]) => void; isSuper: boolean }) {
  return (
    <>
      {PERMISSION_LIST.map((p) => (
        <td key={p.code} className={`${td} text-center`}>
          <input
            type="checkbox"
            aria-label={p.label}
            checked={perms.includes(p.code)}
            disabled={p.code === PERM.SUPER_ADMIN && !isSuper}
            onChange={(e) => onChange(e.target.checked ? [...perms, p.code] : perms.filter((c) => c !== p.code))}
          />
        </td>
      ))}
    </>
  );
}

function UserRow({ user, isSuper, busy, run }: { user: UserView; isSuper: boolean; busy: boolean; run: Run }) {
  const pending = user.approval === "待審核";
  // 待審核的帳號預設勾「一般使用者」範本，管理員可以再調整後按核准
  const [perms, setPerms] = useState<PermCode[]>(pending && user.perms.length === 0 ? ROLE_TEMPLATES.find((r) => r.id === "basic")!.perms : user.perms);
  const [strategy, setStrategy] = useState(user.strategy);
  const dirty = perms.slice().sort().join() !== user.perms.slice().sort().join() || strategy !== user.strategy;
  const me = useProfile();
  // 能不能刪：不是自己、不是最高管理員；管理員帳號只有最高管理員能刪（後端也會檢查）
  const canDelete = me?.account !== user.account && !user.perms.includes(PERM.SUPER_ADMIN) && (isSuper || !user.perms.includes(PERM.ADMIN));
  const deleteBtn = canDelete && (
    <button
      type="button"
      className={btnGhost + " text-xs !text-(--price-up)"}
      disabled={busy}
      title="連同這個帳號的登入紀錄、策略、模擬倉等資料一起刪除，無法復原"
      onClick={() =>
        confirm(`確定刪除帳號「${user.name}（${user.account}）」？

會一併刪除他的登入紀錄、關注清單、參考指標、策略、模擬倉（含交易紀錄）和提醒設定，無法復原。
（只是不想讓他登入的話，請改用「停用」。）`) &&
        run(async () => {
          await sendJson("/api/admin/users", { userId: user.userId }, "DELETE");
          return `已刪除帳號 ${user.name}（${user.account}）及其資料`;
        })
      }
    >
      🗑 刪除帳號
    </button>
  );

  return (
    <tr className={`border-b border-(--gridline) last:border-0 ${user.isActive ? "" : "opacity-60"}`}>
      <td className={td}>
        <div className="flex items-center gap-2">
          <OnlineDot online={user.online} />
          <div>
            <div className="font-medium">{user.name}</div>
            <div className="text-xs text-(--text-muted)">
              {user.account}
              {user.sessionCount > 0 && `・${user.sessionCount} 台裝置`}
            </div>
            <div className="text-xs text-(--text-muted)">
              {user.online ? `線上（${user.lastActiveAt}）` : user.lastLoginAt ? `上次登入 ${user.lastLoginAt}` : "尚未登入"}
            </div>
            {user.contact && <div className="text-xs text-(--text-muted)">聯絡：{user.contact}</div>}
            {pending && <div className="mt-1 text-xs font-medium text-(--price-up)">🆕 申請帳號（{user.createdAt}）</div>}
            {user.approval === "已拒絕" && <div className="mt-1 text-xs text-(--text-muted)">已拒絕申請</div>}
            {user.resetRequestedAt && (
              <div className="mt-1 text-xs font-medium text-(--price-up)">
                🔑 申請重設密碼（{user.resetRequestedAt}）{user.resetContact && `，填的聯絡方式：${user.resetContact}`}
              </div>
            )}
          </div>
        </div>
      </td>
      <PermChecks perms={perms} onChange={setPerms} isSuper={isSuper} />
      <td className={td}>
        <select value={strategy} onChange={(e) => setStrategy(e.target.value)} className="rounded border border-(--gridline) bg-(--surface-2) px-1 py-1 text-xs">
          {STRATEGIES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </td>
      <td className={`${td} whitespace-nowrap text-xs`}>
        {user.isActive ? "啟用" : "停用"}
        {user.mustChangePassword && <span className="block text-(--text-muted)">待改臨時密碼</span>}
      </td>
      <td className={td}>
        {user.approval !== "已核准" ? (
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              className={btnPrimary + " !py-1 text-xs"}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await sendJson("/api/admin/review", { userId: user.userId, decision: "approve", perms, strategy });
                  return `已核准 ${user.name}，對方現在可以登入`;
                })
              }
            >
              核准（套用勾選的權限）
            </button>
            {pending && (
              <button
                type="button"
                className={btnGhost + " text-xs"}
                disabled={busy}
                onClick={() =>
                  confirm(`確定拒絕 ${user.name} 的帳號申請？`) &&
                  run(async () => {
                    await sendJson("/api/admin/review", { userId: user.userId, decision: "reject" });
                    return `已拒絕 ${user.name} 的申請`;
                  })
                }
              >
                拒絕
              </button>
            )}
            {deleteBtn}
          </div>
        ) : (
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            className={btnPrimary + " !py-1 text-xs"}
            disabled={!dirty || busy}
            onClick={() =>
              run(async () => {
                await sendJson("/api/admin/users", { userId: user.userId, perms, strategy }, "PATCH");
                return `已更新 ${user.name} 的權限與投資風格`;
              })
            }
          >
            儲存
          </button>
          <button
            type="button"
            className={btnGhost + " text-xs"}
            disabled={busy}
            onClick={() =>
              confirm(user.isActive ? `確定停用 ${user.name}？該帳號所有裝置會立即登出。` : `確定重新啟用 ${user.name}？`) &&
              run(async () => {
                await sendJson("/api/admin/users", { userId: user.userId, isActive: !user.isActive }, "PATCH");
                return `${user.name} 已${user.isActive ? "停用" : "啟用"}`;
              })
            }
          >
            {user.isActive ? "停用" : "啟用"}
          </button>
          <button
            type="button"
            className={btnGhost + " text-xs"}
            disabled={busy}
            onClick={() =>
              confirm(`確定重設 ${user.name} 的密碼？對方所有裝置會被登出，需用臨時密碼重新登入。`) &&
              run(async () => {
                const r = await sendJson<{ tempPassword: string }>("/api/admin/reset-password", { userId: user.userId });
                return `${user.name} 的臨時密碼：${r.tempPassword}\n（只顯示這一次，請直接告訴對方；對方登入後必須先改密碼）`;
              })
            }
          >
            {user.resetRequestedAt ? "🔑 重設密碼" : "重設密碼"}
          </button>
          {user.sessionCount > 0 && (
            <button
              type="button"
              className={btnGhost + " text-xs"}
              disabled={busy}
              onClick={() =>
                confirm(`確定讓 ${user.name} 的所有裝置登出？`) &&
                run(async () => {
                  const r = await sendJson<{ count: number }>("/api/admin/kick", { userId: user.userId });
                  return `已讓 ${user.name} 的 ${r.count} 台裝置登出`;
                })
              }
            >
              全部登出
            </button>
          )}
          {deleteBtn}
        </div>
        )}
      </td>
    </tr>
  );
}

function CreateUserForm({ isSuper, busy, run }: { isSuper: boolean; busy: boolean; run: Run }) {
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [strategy, setStrategy] = useState(STRATEGIES[0].id);
  const [perms, setPerms] = useState<PermCode[]>(ROLE_TEMPLATES.find((r) => r.id === "basic")!.perms);

  if (!open) {
    return (
      <button type="button" className={btnPrimary} onClick={() => setOpen(true)}>
        ＋ 新增帳號
      </button>
    );
  }

  return (
    <form
      className={`${cardCls} space-y-3`}
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const r = await sendJson<{ tempPassword: string }>("/api/admin/users", { account, name, note, strategy, perms });
          setOpen(false);
          setAccount("");
          setName("");
          setNote("");
          return `已建立帳號「${account}」，臨時密碼：${r.tempPassword}\n（只顯示這一次，請直接告訴對方；對方第一次登入必須先改密碼）`;
        });
      }}
    >
      <h2 className="font-semibold">新增帳號</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <input placeholder="登入帳號（英數字）" value={account} onChange={(e) => setAccount(e.target.value)} className={inputCls} />
        <input placeholder="顯示名稱" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
        <input placeholder="備註（選填）" value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-(--text-muted)">套用角色：</span>
        {ROLE_TEMPLATES.map((r) => (
          <button key={r.id} type="button" className={btnGhost + " text-xs"} onClick={() => setPerms(r.perms)}>
            {r.label}
          </button>
        ))}
      </div>
      <div className="space-y-1 text-sm">
        {PERM_GROUPS.map((g) => (
          <div key={g} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="w-24 shrink-0 text-xs font-semibold text-(--text-muted)">{g}</span>
            {PERMISSION_LIST.filter((p) => p.group === g).map((p) => (
              <label key={p.code} className="flex items-center gap-1" title={p.detail}>
                <input
                  type="checkbox"
                  checked={perms.includes(p.code)}
                  disabled={p.code === PERM.SUPER_ADMIN && !isSuper}
                  onChange={(e) => setPerms(e.target.checked ? [...perms, p.code] : perms.filter((c) => c !== p.code))}
                />
                {p.label}
              </label>
            ))}
          </div>
        ))}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <span className="text-(--text-muted)">投資風格：</span>
        <select value={strategy} onChange={(e) => setStrategy(e.target.value)} className="rounded border border-(--gridline) bg-(--surface-2) px-2 py-1">
          {STRATEGIES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-2">
        <button type="submit" className={btnPrimary} disabled={busy || !account}>
          建立帳號
        </button>
        <button type="button" className={btnGhost} onClick={() => setOpen(false)}>
          取消
        </button>
      </div>
      <p className="text-xs text-(--text-muted)">建立後會顯示一組臨時密碼，對方第一次登入必須先改成自己的密碼。</p>
    </form>
  );
}
