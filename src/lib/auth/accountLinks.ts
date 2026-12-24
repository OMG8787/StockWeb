import { AuthError, getUserByAccount, getUserById, taipeiNow, userUsable, type User } from "./accounts";
import { isAdmin, PERM } from "./permissions";
import type { SessionPayload } from "./sessionCookie";
import { getStore, type Row } from "./store";

/**
 * 帳號連結（2026-12-24 使用者：自己的帳號要能看到給 AI 助手用的帳號，兩邊模擬倉放在同一頁比較）。
 * - 要對方確認，或由管理員直接綁定；任何一方都能解除，解除不刪任何資料。
 * - 連結後雙方可以互看模擬倉、交易、策略、回報，預設唯讀；要讓對方代操作模擬倉，由帳號主人自己打開。
 * - 庫存、關注清單、密碼、金鑰、聯絡方式不分享。
 * 看對方資料的入口只有 resolveLinkedOwner()；管理連結的 API 在 /api/auth/ 底下，API 金鑰不能呼叫。
 */
export const LINK_STATUS = { PENDING: "待確認", LINKED: "已連結" } as const;
export type LinkStatus = (typeof LINK_STATUS)[keyof typeof LINK_STATUS];
export const MAX_LINKS = 5;

export interface AccountLink {
  id: string;
  status: LinkStatus;
  /** 待確認時：sent＝我送出、等對方；received＝對方送出、等我 */
  direction: "sent" | "received";
  other: { userId: string; account: string };
  /** 我允許對方代操作我的模擬倉 */
  iAllow: boolean;
  /** 對方允許我代操作他的模擬倉 */
  theyAllow: boolean;
  createdBy: string;
  createdAt: string;
}

const idOf = (a: string, b: string) => `AL_${[a, b].sort().join("_")}`;
const yes = (v: string | undefined) => v === "TRUE";

async function rowsOf(uid: string): Promise<Row[]> {
  const [a, b] = (await getStore().batch([
    { op: "readKeys", table: "AccountLinks", col: "UserA", values: [uid] },
    { op: "readKeys", table: "AccountLinks", col: "UserB", values: [uid] },
  ])) as Row[][];
  return [...a, ...b];
}

function viewFor(uid: string, r: Row): AccountLink {
  const mine = r.UserA === uid;
  return {
    id: r.ID,
    status: r.Status === LINK_STATUS.LINKED ? LINK_STATUS.LINKED : LINK_STATUS.PENDING,
    direction: mine ? "sent" : "received",
    other: mine ? { userId: r.UserB, account: r.AccountB } : { userId: r.UserA, account: r.AccountA },
    iAllow: yes(mine ? r.AllowA : r.AllowB),
    theyAllow: yes(mine ? r.AllowB : r.AllowA),
    createdBy: r.CreatedBy ?? "",
    createdAt: r.CreatedAt ?? "",
  };
}

export async function listLinks(uid: string): Promise<AccountLink[]> {
  return (await rowsOf(uid)).map((r) => viewFor(uid, r)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function myRow(uid: string, id: string): Promise<Row> {
  const r = (await rowsOf(uid)).find((x) => x.ID === id);
  if (!r) throw new AuthError("找不到這個帳號連結", 404);
  return r;
}

async function usableAccount(account: string): Promise<User> {
  const u = await getUserByAccount(account);
  if (!u || !userUsable(u)) throw new AuthError("查無這個帳號，或帳號目前停用", 404);
  return u;
}

async function checkRoom(uid: string, who: string) {
  if ((await rowsOf(uid)).length >= MAX_LINKS) throw new AuthError(`${who}的帳號連結已達上限 ${MAX_LINKS} 個`);
}

const newRow = (a: { userId: string; account: string }, b: { userId: string; account: string }, status: LinkStatus, createdBy: string): Row => ({
  ID: idOf(a.userId, b.userId), UserA: a.userId, UserB: b.userId, AccountA: a.account, AccountB: b.account,
  Status: status, AllowA: "", AllowB: "", CreatedBy: createdBy, CreatedAt: taipeiNow(), UpdatedAt: taipeiNow(),
});

/** 送出連結申請；對方先前已經申請過就等於確認 */
export async function requestLink(s: SessionPayload, account: string): Promise<AccountLink> {
  const other = await usableAccount(account);
  if (other.userId === s.uid) throw new AuthError("不能連結自己的帳號");
  const existing = (await rowsOf(s.uid)).find((r) => r.ID === idOf(s.uid, other.userId));
  if (existing) {
    if (existing.Status === LINK_STATUS.LINKED) throw new AuthError(`已經跟 ${other.account} 連結了`);
    if (existing.UserA === s.uid) throw new AuthError(`已經送出申請，等 ${other.account} 確認`);
    return respondLink(s, existing.ID, true);
  }
  await checkRoom(s.uid, "你");
  await checkRoom(other.userId, "對方");
  const row = newRow({ userId: s.uid, account: s.acc }, other, LINK_STATUS.PENDING, s.acc);
  await getStore().batch([{ op: "upsert", table: "AccountLinks", rows: [row] }]);
  return viewFor(s.uid, row);
}

/** 對方確認或拒絕；拒絕就刪掉這筆申請 */
export async function respondLink(s: SessionPayload, id: string, accept: boolean): Promise<AccountLink> {
  const row = await myRow(s.uid, id);
  if (row.Status === LINK_STATUS.LINKED) throw new AuthError("這個連結已經確認過了");
  if (row.UserB !== s.uid) throw new AuthError("要由對方確認", 403);
  if (!accept) {
    await getStore().batch([{ op: "delete", table: "AccountLinks", key: id }]);
    return viewFor(s.uid, row);
  }
  const patch = { Status: LINK_STATUS.LINKED, UpdatedAt: taipeiNow() };
  await getStore().batch([{ op: "update", table: "AccountLinks", key: id, patch }]);
  return viewFor(s.uid, { ...row, ...patch });
}

/** 解除連結（任何一方）；只刪連結，不動任何人的資料 */
export async function removeLink(s: SessionPayload, id: string): Promise<void> {
  await myRow(s.uid, id);
  await getStore().batch([{ op: "delete", table: "AccountLinks", key: id }]);
}

/** 開關「允許對方代操作我的模擬倉」；只能改自己這一邊 */
export async function setAllowOperate(s: SessionPayload, id: string, allow: boolean): Promise<AccountLink> {
  const row = await myRow(s.uid, id);
  if (row.Status !== LINK_STATUS.LINKED) throw new AuthError("連結還沒確認");
  const patch = { [row.UserA === s.uid ? "AllowA" : "AllowB"]: allow ? "TRUE" : "", UpdatedAt: taipeiNow() };
  await getStore().batch([{ op: "update", table: "AccountLinks", key: id, patch }]);
  return viewFor(s.uid, { ...row, ...patch } as Row);
}

/** 管理員直接綁定兩個帳號（不用對方確認）；一樣是唯讀，代操作仍要帳號主人自己開 */
export async function adminLink(s: SessionPayload, accountA: string, accountB: string): Promise<void> {
  const actor = await getUserById(s.uid);
  if (!actor || !userUsable(actor) || !isAdmin(actor.perms)) throw new AuthError("只有管理員能直接綁定帳號", 403);
  const [a, b] = await Promise.all([usableAccount(accountA), usableAccount(accountB)]);
  if (a.userId === b.userId) throw new AuthError("不能連結同一個帳號");
  const superInvolved = [a, b].some((u) => u.userId !== actor.userId && u.perms.includes(PERM.SUPER_ADMIN));
  if (superInvolved && !actor.perms.includes(PERM.SUPER_ADMIN)) throw new AuthError("不能替最高管理員綁定帳號，請對方自己確認", 403);
  const existing = (await rowsOf(a.userId)).find((r) => r.ID === idOf(a.userId, b.userId));
  if (existing?.Status === LINK_STATUS.LINKED) throw new AuthError(`${a.account} 跟 ${b.account} 已經連結了`);
  if (!existing) {
    await checkRoom(a.userId, a.account);
    await checkRoom(b.userId, b.account);
  }
  const row = existing ? { ...existing, Status: LINK_STATUS.LINKED, CreatedBy: `${actor.account}（管理員綁定）`, UpdatedAt: taipeiNow() } : newRow(a, b, LINK_STATUS.LINKED, `${actor.account}（管理員綁定）`);
  await getStore().batch([{ op: "upsert", table: "AccountLinks", rows: [row] }]);
}

/** 已連結而且還能用的帳號（含顯示名稱） */
export async function linkedAccounts(uid: string): Promise<Array<{ userId: string; account: string; name: string; canOperate: boolean }>> {
  const links = (await listLinks(uid)).filter((l) => l.status === LINK_STATUS.LINKED);
  const users = await Promise.all(links.map((l) => getUserById(l.other.userId)));
  return links.flatMap((l, i) => {
    const u = users[i];
    return u && userUsable(u) ? [{ userId: u.userId, account: u.account, name: u.name, canOperate: l.theyAllow }] : [];
  });
}

/** 看（或代操作）對方帳號時的唯一入口：沒連結、沒授權就擋 */
export async function resolveLinkedOwner(uid: string, account: string, write: boolean): Promise<{ userId: string; account: string }> {
  const t = (await linkedAccounts(uid)).find((x) => x.account.toLowerCase() === account.trim().toLowerCase());
  if (!t) throw new AuthError(`沒有跟「${account.slice(0, 60)}」連結，看不到這個帳號的資料`, 403);
  if (write && !t.canOperate) throw new AuthError(`${t.account} 沒有開放代操作，只能查看`, 403);
  return { userId: t.userId, account: t.account };
}
