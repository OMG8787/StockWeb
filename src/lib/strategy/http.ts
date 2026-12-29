import { NextResponse, type NextRequest } from "next/server";
import { resolveLinkedOwner } from "@/lib/auth/accountLinks";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import { StrategyError, type Owner } from "./store";
import { SimBusyError } from "./simLock";

/** 策略相關 API 共用：取登入者（proxy 已擋權限）、統一錯誤回應。 */
export function ownerOf(req: NextRequest): Owner | null {
  const s = sessionFrom(req);
  return s ? { userId: s.uid, account: s.acc } : null;
}

/** 可以用 ?account= 看已連結帳號的 API；其他的（提醒設定、智能清單…）只能看自己的 */
const LINKED_READ = ["/api/strategy/sims", "/api/strategy/strategies", "/api/strategy/indicators"];
/** 對方開放代操作時可以寫入的 API：只有模擬倉，而且不能刪除 */
const LINKED_WRITE = "/api/strategy/sims";
const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** ?account=對方帳號 → 換成對方的身分（要先連結；寫入還要對方開放代操作） */
async function actingOwner(req: NextRequest, me: Owner): Promise<Owner> {
  const account = req.nextUrl.searchParams.get("account")?.trim();
  if (!account || account.toLowerCase() === me.account.toLowerCase()) return me;
  const path = req.nextUrl.pathname;
  if (!LINKED_READ.some((p) => under(path, p))) throw new StrategyError("這支 API 不支援 account 參數，只能看自己的資料");
  const write = req.method !== "GET";
  if (write && (req.method === "DELETE" || !under(path, LINKED_WRITE))) throw new StrategyError("代操作只能用在模擬倉的設定、執行與下單，不能刪除，也不能改對方的策略", 403);
  return resolveLinkedOwner(me.userId, account, write);
}

/** fn 的 linked＝這次是在操作已連結的對方帳號 */
export async function handle(req: NextRequest, fn: (owner: Owner, linked: boolean) => Promise<unknown>): Promise<NextResponse> {
  const owner = ownerOf(req);
  if (!owner) return NextResponse.json({ error: "未登入" }, { status: 401 });
  try {
    const acting = await actingOwner(req, owner);
    return NextResponse.json(await fn(acting, acting.userId !== owner.userId));
  } catch (err) {
    if (err instanceof StrategyError || err instanceof SimBusyError) return NextResponse.json({ error: err.message }, { status: err.status });
    return authErrorResponse(err);
  }
}

export async function body<T = Record<string, unknown>>(req: NextRequest): Promise<T> {
  return ((await req.json().catch(() => null)) ?? {}) as T;
}
