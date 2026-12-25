import { redis } from "@/lib/data/kv";
import type { MiniKv } from "./sessionRefresh";

/**
 * 「帳號剛被管理員改過」的標記（2026-12-25 使用者：「我已經關閉了為何還是有看的到」）。
 * 登入 cookie 裡的權限原本每 5 分鐘才回資料庫確認一次，管理員取消權限後最多 5 分鐘導覽列與頁面還照舊；
 * 現在改權限、停用、刪除、重設密碼、強制登出時寫這個標記，proxy 看到標記比 cookie 的確認時間新，就立刻回資料庫重新確認。
 * proxy 每個實例把標記暫存 15 秒，不會每個請求都打 Redis。
 */
const key = (uid: string) => `auth:changed:${uid}`;
/** 標記保留時間：超過 5 分鐘後一般的定期確認本來就會套用，留 10 分鐘足夠 */
const MARK_TTL_SEC = 10 * 60;
const LOCAL_TTL_MS = 15_000;
const local = new Map<string, { at: number; value: number }>();

export async function markAccountChanged(uid: string, now = Date.now()): Promise<void> {
  local.delete(uid);
  await redis?.set(key(uid), now, { ex: MARK_TTL_SEC }).catch(() => {});
}

/** 這個帳號在 since 之後有沒有被改過（proxy 用；查不到就當沒改） */
export async function accountChangedSince(kv: MiniKv, uid: string, since: number, now = Date.now()): Promise<boolean> {
  const hit = local.get(uid);
  let value = hit && now - hit.at < LOCAL_TTL_MS ? hit.value : null;
  if (value == null) {
    value = Number((await kv.get<number>(key(uid)).catch(() => null)) ?? 0);
    local.set(uid, { at: now, value });
  }
  return value > since;
}
