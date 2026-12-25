import { cookies } from "next/headers";
import { hasPerm } from "./permissions";
import { decodeSession, SESSION_COOKIE, type SessionPayload } from "./sessionCookie";

/**
 * 伺服器元件（頁面、首頁區塊）讀目前登入者。proxy 已先驗證過登入；cookie 裡的權限最多 5 分鐘前確認過。
 * 用途：沒有權限的區塊在伺服器端就不算、不送出（不只是畫面藏起來），例如首頁的全球市場、資金流向。
 */
export async function pageSession(): Promise<SessionPayload | null> {
  return decodeSession((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function pageHasPerm(need: readonly number[]): Promise<boolean> {
  const s = await pageSession();
  return !!s && hasPerm(s.perms, need);
}
