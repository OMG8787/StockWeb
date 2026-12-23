/**
 * AI 代理 API 的跨網域（CORS）規則——唯一來源（proxy.ts 使用）。
 * 2026-12-23 使用者要讓 Muse 在自己的應用裡建立「可以點擊的小工具」直接呼叫本站 API：
 * 小工具若是在別的網域的瀏覽器裡執行，沒有 CORS 標頭會被瀏覽器擋下。
 *
 * 安全設計：只對 /api/* 開、只回給帶 API 金鑰（swk_）的請求與預檢；**不送**
 * Access-Control-Allow-Credentials，瀏覽器跨網域不會帶登入 cookie，所以別的網站無法冒用
 * 使用者的登入狀態——只有持有金鑰的請求打得通（金鑰本身就是授權）。
 */
export const API_CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Api-Key",
  "Access-Control-Max-Age": "86400",
};

/** 瀏覽器跨網域預檢（OPTIONS /api/*）：不帶金鑰，一律回允許，真正的檢查在實際請求。 */
export function isApiPreflight(method: string, pathname: string): boolean {
  return method === "OPTIONS" && pathname.startsWith("/api/");
}

/** 把 CORS 標頭加到回應上（回傳同一個物件方便串接）。 */
export function withApiCors<T extends { headers: Headers }>(res: T): T {
  for (const [k, v] of Object.entries(API_CORS_HEADERS)) res.headers.set(k, v);
  return res;
}

/** 請求有沒有帶金鑰標頭（Authorization 或 X-Api-Key，不論格式對不對）。 */
export function hasApiKeyHeader(headers: Headers): boolean {
  return !!(headers.get("authorization") || headers.get("x-api-key"));
}
