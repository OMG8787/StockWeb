import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { AuthError, getUserById, taipeiNow, userUsable } from "./accounts";
import { PERM, hasPerm, isAdmin, type PermCode } from "./permissions";
import { authSecret, type SessionPayload } from "./sessionCookie";
import { getStore, type Row } from "./store";

/**
 * API 金鑰（2026-12-22 使用者要求，讓 Muse 等 AI 代理自動登入、操作、回報；做法參考 FonegleWeb）。
 *
 * - 金鑰 `swk_` 開頭；資料庫存雜湊（驗證用）、最後 4 碼，以及用伺服器密鑰（AUTH_SECRET）AES-256-GCM 加密的全文（KeyEnc）。
 *   2026-12-25 使用者要求「金鑰要可以點開來看，不然要看只能停用後重新申請」：本人或管理員登入網站後可以按「顯示」解密查看
 *   （revealApiKey；路徑在 /api/auth/ 底下，金鑰本身不能呼叫）。這天以前產生的金鑰只有雜湊、沒有 KeyEnc，無法顯示。
 * - 呼叫時帶 `Authorization: Bearer swk_…`（或 `X-Api-Key: swk_…`），proxy 驗證後把它換成這個帳號的
 *   登入身分，所有既有 API 不用改就能用——權限＝帳號「當下」的網站權限（帳號停用、權限被拿掉，金鑰跟著失效）。
 * - 只有「API 串接」權限（37）或管理員的帳號能用金鑰；範圍 read＝只能讀（GET），rw＝照帳號權限可讀可寫。
 * - 永遠不能用金鑰做的事（接管帳號的路）：管理頁、改密碼／名稱、登出、管理金鑰——見 KEY_BLOCKED_PREFIXES。
 * - 管理員重設密碼、刪除帳號時，該帳號的金鑰全部刪除（accounts.ts）。
 */

export const API_KEY_PREFIX = "swk_";
export const API_KEY_SCOPES = ["rw", "read"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
export const API_KEY_SCOPE_LABEL: Record<ApiKeyScope, string> = { rw: "照帳號權限（可讀可寫）", read: "只能讀取" };
export const MAX_ACTIVE_KEYS_PER_USER = 10;
/** 驗證結果在 KV 暫存多久（停用金鑰最慢這麼久後生效） */
export const API_KEY_CACHE_SEC = 60;
/** 每個帳號（所有金鑰合計）每分鐘最多幾次 */
export const API_RATE_PER_MIN = 120;

/** 用金鑰永遠不能呼叫的路徑（要本人登入網站操作） */
export const KEY_BLOCKED_PREFIXES = ["/admin", "/api/admin", "/api/auth/", "/api/ops"];

export function isApiKeyBlocked(pathname: string): boolean {
  return KEY_BLOCKED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"));
}

/** 能不能用 API 金鑰（產生、使用）：要有「API 串接」權限或管理員。 */
export function canUseApi(perms: readonly number[]): boolean {
  return hasPerm(perms, [PERM.API]) || isAdmin(perms);
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update("sw-apikey:" + key).digest("hex");
}

const ENC_VERSION = "v1";
const encKey = () => createHash("sha256").update("sw-apikey-enc:" + authSecret()).digest();

/** 金鑰全文加密成 `v1.<iv>.<tag>.<密文>`（base64url） */
export function encryptApiKey(key: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", encKey(), iv);
  const data = Buffer.concat([c.update(key, "utf8"), c.final()]);
  return [ENC_VERSION, iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** 解密；格式不對、伺服器密鑰換過或被竄改都回 null */
export function decryptApiKey(enc: string): string | null {
  const [v, iv, tag, data] = enc.split(".");
  if (v !== ENC_VERSION || !iv || !tag || !data) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", encKey(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function newApiKey(): string {
  return API_KEY_PREFIX + randomBytes(30).toString("base64url");
}

/** 從請求標頭取出 API 金鑰（不是 swk_ 開頭就當作沒有，讓本機腳本的服務金鑰照舊運作）。 */
export function apiKeyFromHeaders(headers: Headers): string | null {
  const auth = headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  const raw = m?.[1] ?? headers.get("x-api-key") ?? "";
  return raw.startsWith(API_KEY_PREFIX) && raw.length >= 30 && raw.length <= 100 ? raw : null;
}

export interface ApiKeyView {
  id: string;
  userId: string;
  account: string;
  name: string;
  scope: ApiKeyScope;
  last4: string;
  active: boolean;
  createdAt: string;
  createdBy: string;
  lastUsedAt: string;
  revokedAt: string;
  /** 能不能按「顯示」看全文（有加密全文且仍在使用中） */
  revealable: boolean;
}

const scopeOf = (v: string | undefined): ApiKeyScope => (v === "read" ? "read" : "rw");

function toView(r: Row): ApiKeyView {
  return {
    id: r.ID,
    userId: r.UserId ?? "",
    account: r.Account ?? "",
    name: r.Name ?? "",
    scope: scopeOf(r.Scope),
    last4: r.Last4 ?? "",
    active: (r.Status ?? "") === "active",
    createdAt: r.CreatedAt ?? "",
    createdBy: r.CreatedBy ?? "",
    lastUsedAt: r.LastUsedAt ?? "",
    revokedAt: r.RevokedAt ?? "",
    revealable: (r.Status ?? "") === "active" && !!r.KeyEnc,
  };
}

async function readKeys(): Promise<Row[]> {
  const [rows] = (await getStore().batch([{ op: "read", table: "ApiKeys" }])) as Row[][];
  return rows;
}

/** 自己的金鑰；管理員看全部。新到舊。 */
export async function listApiKeys(actor: SessionPayload): Promise<ApiKeyView[]> {
  const all = (await readKeys()).map(toView).reverse();
  return isAdmin(actor.perms) ? all : all.filter((k) => k.userId === actor.uid);
}

/**
 * 產生金鑰。target＝幫誰產生（只有管理員能幫別的帳號產生，例如替 Muse 的帳號產生後把提示詞交給它）。
 * 回傳 key 全文；之後本人或管理員可用 revealApiKey 再看。
 */
export async function createApiKey(
  actor: SessionPayload,
  input: { name?: unknown; scope?: unknown; userId?: unknown },
): Promise<{ key: string; item: ApiKeyView }> {
  const targetId = typeof input.userId === "string" && input.userId ? input.userId : actor.uid;
  if (targetId !== actor.uid && !isAdmin(actor.perms)) throw new AuthError("只有管理員能替其他帳號產生金鑰", 403);
  const target = await getUserById(targetId);
  if (!target || !userUsable(target)) throw new AuthError("查無這個帳號，或帳號已停用／未核准", 404);
  if (!canUseApi(target.perms)) throw new AuthError(`「${target.name}」沒有「API 串接」權限，請先到管理頁幫這個帳號勾選`, 403);
  const name = String(input.name ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 40) || "API 金鑰";
  const scope = scopeOf(String(input.scope ?? ""));
  const rows = await readKeys();
  const active = rows.filter((r) => r.UserId === targetId && r.Status === "active").length;
  if (active >= MAX_ACTIVE_KEYS_PER_USER) throw new AuthError(`每個帳號最多 ${MAX_ACTIVE_KEYS_PER_USER} 把使用中的金鑰，請先停用不用的`, 409);
  const key = newApiKey();
  const row: Row = {
    ID: "K" + randomUUID().replace(/-/g, "").slice(0, 16),
    UserId: target.userId,
    Account: target.account,
    Name: name,
    Scope: scope,
    KeyHash: hashApiKey(key),
    KeyEnc: encryptApiKey(key),
    Last4: key.slice(-4),
    Status: "active",
    CreatedAt: taipeiNow(),
    CreatedBy: actor.name,
    LastUsedAt: "",
    RevokedAt: "",
  };
  await getStore().batch([{ op: "append", table: "ApiKeys", row }]);
  return { key, item: toView(row) };
}

/** 顯示金鑰全文：本人或管理員、只限使用中且有加密全文的金鑰。 */
export async function revealApiKey(actor: SessionPayload, id: string): Promise<{ key: string; item: ApiKeyView }> {
  const row = (await readKeys()).find((r) => r.ID === id);
  if (!row) throw new AuthError("查無這把金鑰", 404);
  if (row.UserId !== actor.uid && !isAdmin(actor.perms)) throw new AuthError("只能查看自己的金鑰", 403);
  if (row.Status !== "active") throw new AuthError("這把金鑰已停用，不能再查看", 409);
  if (!row.KeyEnc) throw new AuthError("這把是 2026-12-25 以前產生的金鑰，當時只存雜湊、無法顯示；要看全文請產生一把新的", 409);
  const key = decryptApiKey(row.KeyEnc);
  if (!key || hashApiKey(key) !== row.KeyHash) throw new AuthError("解不開這把金鑰（伺服器密鑰可能換過），請產生一把新的", 409);
  return { key, item: toView(row) };
}

/** 停用金鑰：本人或管理員。 */
export async function revokeApiKey(actor: SessionPayload, id: string): Promise<ApiKeyView> {
  const row = (await readKeys()).find((r) => r.ID === id);
  if (!row) throw new AuthError("查無這把金鑰", 404);
  if (row.UserId !== actor.uid && !isAdmin(actor.perms)) throw new AuthError("只能停用自己的金鑰", 403);
  const patch: Row = { Status: "revoked", RevokedAt: taipeiNow() };
  await getStore().batch([{ op: "update", table: "ApiKeys", key: id, patch }]);
  return toView({ ...row, ...patch });
}

/** 驗證後的身分（proxy 用） */
export interface ApiKeyIdentity {
  keyId: string;
  scope: ApiKeyScope;
  last4: string;
  session: SessionPayload;
}

/** 最小 KV 介面（proxy 傳 Redis 進來；沒有 KV 時每次都查資料庫） */
export interface ApiKeyKv {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts: { ex: number; nx?: boolean }): Promise<unknown>;
  incr?(key: string): Promise<number>;
  expire?(key: string, seconds: number): Promise<unknown>;
}

const cacheKey = (hash: string) => `auth:apikey:v1:${hash}`;

/**
 * 金鑰 → 帳號身分；無效、停用、帳號停用或沒有 API 權限都回 null。
 * 權限每次（暫存過期後）都讀帳號當下的資料，不信任產生金鑰當時的權限。
 */
export async function resolveApiKey(key: string, kv: ApiKeyKv | null, now = Date.now()): Promise<ApiKeyIdentity | null> {
  const hash = hashApiKey(key);
  if (kv) {
    const hit = await kv.get<{ v: ApiKeyIdentity | null }>(cacheKey(hash)).catch(() => null);
    if (hit) return hit.v ? { ...hit.v, session: { ...hit.v.session, chk: now } } : null;
  }
  const row = (await readKeys()).find((r) => r.KeyHash === hash);
  let identity: ApiKeyIdentity | null = null;
  if (row && row.Status === "active") {
    const user = await getUserById(row.UserId ?? "");
    if (user && userUsable(user) && canUseApi(user.perms)) {
      identity = {
        keyId: row.ID,
        scope: scopeOf(row.Scope),
        last4: row.Last4 ?? "",
        session: {
          t: "",
          sid: "apikey:" + row.ID,
          uid: user.userId,
          acc: user.account,
          name: user.name,
          perms: user.perms as PermCode[],
          strategy: user.strategy,
          mcp: false,
          chk: now,
        },
      };
    }
  }
  if (kv) await kv.set(cacheKey(hash), { v: identity }, { ex: API_KEY_CACHE_SEC }).catch(() => {});
  return identity;
}

/** 每個帳號每分鐘的呼叫次數；超過上限回 false。沒有 KV（或 KV 不支援 incr）就不限制。 */
export async function withinRateLimit(kv: ApiKeyKv | null, userId: string, now = Date.now()): Promise<boolean> {
  if (!kv?.incr) return true;
  const key = `auth:apikey:rl:${userId}:${Math.floor(now / 60_000)}`;
  try {
    const n = await kv.incr(key);
    if (n === 1) await kv.expire?.(key, 120);
    return n <= API_RATE_PER_MIN;
  } catch {
    return true;
  }
}

/** 記「最後使用時間」：同一把金鑰 10 分鐘內只寫一次（避免每次呼叫都寫資料庫）。 */
export async function touchApiKey(kv: ApiKeyKv | null, keyId: string): Promise<void> {
  if (kv) {
    const first = await kv.set(`auth:apikey:touch:${keyId}`, 1, { ex: 600, nx: true }).catch(() => null);
    if (!first) return;
  }
  await getStore().batch([{ op: "update", table: "ApiKeys", key: keyId, patch: { LastUsedAt: taipeiNow() } }]);
}
