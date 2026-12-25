import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { hasPerm, routeAccess, UNLISTED_NEED } from "@/lib/auth/permissions";
import {
  SESSION_COOKIE,
  clearSessionCookies,
  decodeSession,
  writeSessionCookies,
} from "@/lib/auth/sessionCookie";
import { kvFromRedis, refreshSession } from "@/lib/auth/sessionRefresh";
import { apiKeyFromHeaders, isApiKeyBlocked, resolveApiKey, touchApiKey, withinRateLimit, type ApiKeyKv } from "@/lib/auth/apiKeys";
import { encodeSession } from "@/lib/auth/sessionCookie";
import { getSystemSettings } from "@/lib/systemSettings";
import { redis } from "@/lib/data/kv";
import { buildApiLogEntry, recordApiCall } from "@/lib/archive/apiLog";
import { API_CORS_HEADERS, hasApiKeyHeader, isApiPreflight, withApiCors } from "@/lib/auth/apiCors";

const authKv = kvFromRedis(redis);
const apiKv = redis as unknown as ApiKeyKv | null;

// 帳號制門禁（2026-10-07 起取代原本的共用密碼）：每個人用自己的帳號登入，
// 依帳號權限決定能用哪些功能。網址需要哪個權限只寫在 lib/auth/permissions.ts。
// 本站仍是只給特定人使用的私人工具（AI 會給出明確買賣建議，不能對公眾開放）。

function isApi(pathname: string) {
  return pathname.startsWith("/api/");
}

function toLogin(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (isApi(pathname)) return NextResponse.json({ error: "未登入或登入已失效" }, { status: 401 });
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  const next = pathname + search;
  url.search = next === "/" ? "" : `?next=${encodeURIComponent(next)}`;
  return NextResponse.redirect(url);
}

function toAccount(request: NextRequest, query: string, apiError: string, status: number): NextResponse {
  if (isApi(request.nextUrl.pathname)) return NextResponse.json({ error: apiError }, { status });
  const url = request.nextUrl.clone();
  url.pathname = "/account";
  url.search = query;
  return NextResponse.redirect(url);
}

/** 本機腳本（scripts/*.py、backtest、eval）用的服務金鑰：可讀一般功能，不能進管理頁。 */
function isServiceRequest(request: NextRequest): boolean {
  const key = process.env.SERVICE_API_KEY;
  if (!key || key.length < 24) return false;
  return request.headers.get("authorization") === `Bearer ${key}`;
}

const keyError = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * API 金鑰（swk_，見 lib/auth/apiKeys.ts）：驗證後把請求的 cookie 換成這個帳號的登入憑證，
 * 後面所有 API 照舊用 sessionFrom() 讀登入者，不用各自支援金鑰。
 */
async function handleApiKey(request: NextRequest, event: NextFetchEvent, key: string, need: number[]): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (!(await getSystemSettings()).apiKeysEnabled) {
    return keyError("🔐 系統管理員已暫停 AI 代理 API（帳號設定頁的系統開關），請稍後再試或聯絡管理員", 403);
  }
  let id;
  try {
    id = await resolveApiKey(key, apiKv);
  } catch (err) {
    console.error("[proxy] API 金鑰驗證失敗", err);
    return keyError("帳號資料庫暫時連不上，請稍後再試", 503);
  }
  if (!id) return keyError("API 金鑰無效、已停用，或帳號沒有「API 串接」權限", 401);
  if (isApiKeyBlocked(pathname)) return keyError("🔐 這個操作不能用 API 金鑰（管理頁、改密碼、登出、管理金鑰），請本人登入網站操作", 403);
  if (id.scope === "read" && request.method !== "GET" && request.method !== "HEAD") {
    return keyError("🔐 這把金鑰只能讀取（GET），不能新增或修改", 403);
  }
  if (!hasPerm(id.session.perms, need)) return keyError("🔐 這個帳號沒有使用此功能的權限", 403);
  if (!(await withinRateLimit(apiKv, id.session.uid))) return keyError("API 呼叫太頻繁了（每個帳號每分鐘 120 次），請等一分鐘再試", 429);
  event.waitUntil(touchApiKey(apiKv, id.keyId).catch(() => {}));
  // API 使用紀錄（只增不刪）：背景寫進 Redis，每日歸檔進紀錄庫（lib/archive）；不讓請求等
  event.waitUntil(
    recordApiCall(
      buildApiLogEntry({
        keyLast4: id.last4,
        account: id.session.acc,
        userId: id.session.uid,
        method: request.method,
        path: pathname,
        search: request.nextUrl.search,
        ip: (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim(),
        ua: request.headers.get("user-agent") ?? "",
      }),
    ),
  );
  const headers = new Headers(request.headers);
  headers.set("cookie", `${SESSION_COOKIE}=${encodeSession(id.session)}`);
  headers.delete("authorization");
  headers.delete("x-api-key");
  // 給 /api/agent 顯示「這把金鑰的範圍」用（只是說明，真正的擋法在上面）
  headers.set("x-sw-api-scope", id.scope);
  return NextResponse.next({ request: { headers } });
}

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl;
  // AI 代理小工具在別的網域的瀏覽器裡呼叫 API：預檢一律允許（見 lib/auth/apiCors.ts）
  if (isApiPreflight(request.method, pathname)) return new NextResponse(null, { status: 204, headers: API_CORS_HEADERS });
  const access = routeAccess(pathname);
  if (access.kind === "public") {
    // 已登入（這台裝置記住了）的人打開登入頁，直接回首頁
    if (pathname === "/login" && decodeSession(request.cookies.get(SESSION_COOKIE)?.value)) {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      url.search = "";
      return NextResponse.redirect(url);
    }
    return NextResponse.next();
  }

  if (isServiceRequest(request) && !pathname.startsWith("/admin") && !pathname.startsWith("/api/admin")) {
    return NextResponse.next();
  }

  const apiKey = apiKeyFromHeaders(request.headers);
  if (apiKey) {
    const res = await handleApiKey(request, event, apiKey, access.need);
    return isApi(pathname) ? withApiCors(res) : res;
  }
  // 帶了金鑰標頭但格式不對（不是 swk_、長度不對）：直接說原因並帶 CORS，免得小工具只看到「跨網域錯誤」
  if (isApi(pathname) && hasApiKeyHeader(request.headers)) {
    return withApiCors(keyError("API 金鑰格式不正確：請用帳號設定頁產生的 swk_ 開頭金鑰，標頭寫 Authorization: Bearer <金鑰>", 401));
  }

  let session = decodeSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return toLogin(request);

  // 每 5 分鐘回試算表確認一次登入（有 Redis 時在背景進行，不拖慢換頁；見 sessionRefresh.ts）
  const outcome = await refreshSession(session, authKv, (p) => event.waitUntil(p));
  if (outcome.kind === "revoked") {
    const res = toLogin(request);
    clearSessionCookies(res);
    return res;
  }
  const refreshed = outcome.kind === "refresh";
  if (outcome.kind === "refresh") session = outcome.session;

  let res: NextResponse;
  if (session.mcp && pathname !== "/account" && !pathname.startsWith("/api/auth/")) {
    res = toAccount(request, "?force=1", "請先變更臨時密碼", 403);
  } else if (!hasPerm(session.perms, access.need) && access.need === UNLISTED_NEED) {
    // 沒登記的路徑＝不存在的網址（permissionRoutes.test 保證真的頁面／API 都有登記）：照一般網站回 404，不說「沒有權限」
    res = isApi(pathname)
      ? NextResponse.json({ error: "找不到這個 API" }, { status: 404 })
      : NextResponse.rewrite(new URL("/__not-found", request.url), { status: 404 });
  } else if (!hasPerm(session.perms, access.need)) {
    res = toAccount(request, `?denied=${encodeURIComponent(pathname)}`, "這個帳號沒有使用此功能的權限", 403);
  } else {
    res = NextResponse.next();
  }
  if (refreshed) writeSessionCookies(res, session);
  return res;
}

export const config = {
  // api/cron/* 由 Vercel Cron 與 GitHub Actions 呼叫（沒有登入），各自檢查 CRON_SECRET。
  matcher: ["/((?!api/cron|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.svg$).*)"],
};
