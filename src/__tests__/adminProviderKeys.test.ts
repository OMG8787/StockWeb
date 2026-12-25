import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validateAdminKeyInput } from "@/lib/ai/adminProviderKeys";
import { openSecret, sealSecret } from "@/lib/secretBox";
import { decryptApiKey } from "@/lib/auth/apiKeys";
import { authSecret } from "@/lib/auth/sessionCookie";

describe("管理頁 AI 金鑰（需求 9）", () => {
  it("只收 Gemini／NVIDIA／Groq，Claude（付費）不收；格式檢查", () => {
    expect(validateAdminKeyInput("gemini", "  AIzaSyA1234567890abcdefghij  ").key).toBe("AIzaSyA1234567890abcdefghij");
    expect(() => validateAdminKeyInput("anthropic", "sk-ant-1234567890abcdefghij")).toThrow("付費");
    expect(() => validateAdminKeyInput("groq", "short")).toThrow("格式");
    expect(() => validateAdminKeyInput("groq", "gsk_1234567890 abcdefghijkl")).toThrow("格式");
  });
  it("加密：不同用途互相解不開、竄改解不開", () => {
    const s = sealSecret("sw-ai-provider-key:", "secret-key-123456789012");
    expect(openSecret("sw-ai-provider-key:", s)).toBe("secret-key-123456789012");
    expect(openSecret("sw-apikey-enc:", s)).toBeNull();
    expect(openSecret("sw-ai-provider-key:", s.slice(0, -2) + "zz")).toBeNull();
  });
  it("抽成共用函式後，12/25 上線時寫入的 API 金鑰密文照樣解得開（舊寫法逐字重現）", () => {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", createHash("sha256").update("sw-apikey-enc:" + authSecret()).digest(), iv);
    const data = Buffer.concat([c.update("swk_old_key_value_1234567890", "utf8"), c.final()]);
    const old = ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
    expect(decryptApiKey(old)).toBe("swk_old_key_value_1234567890");
  });
});
