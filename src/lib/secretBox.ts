import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { authSecret } from "@/lib/auth/sessionCookie";

/**
 * 用伺服器密鑰（AUTH_SECRET）加密要存進資料庫、之後還要讀回原文的秘密（唯一一份實作）。
 * purpose 讓不同用途用不同的衍生鑰匙（例如 API 金鑰全文、管理頁輸入的 AI 金鑰），互相解不開。
 * 格式 `v1.<iv>.<tag>.<密文>`（base64url，AES-256-GCM）。換 AUTH_SECRET 後舊資料解不開（回 null）。
 */
const VERSION = "v1";
const keyFor = (purpose: string) => createHash("sha256").update(purpose + authSecret()).digest();

export function sealSecret(purpose: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [VERSION, iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** 解密；格式不對、密鑰換過或被竄改都回 null */
export function openSecret(purpose: string, sealed: string): string | null {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== VERSION || !iv || !tag || !data) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", keyFor(purpose), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
