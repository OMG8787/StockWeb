import type { ProviderId } from "./providerHealth";
import { adminProviderKeysFor } from "./adminProviderKeys";

/**
 * 各家 AI 供應商的金鑰清單（唯一來源）：同一家可以放多把，第 1 把額度用完／失效就換第 2 把。
 * 照 claude-dev-system 金鑰規則（web-sources.md 2d）：環境變數可以寫成
 *   - `GEMINI_API_KEYS=k1,k2,…`（逗號或換行分隔），或
 *   - `GEMINI_API_KEY_1`、`GEMINI_API_KEY_2`…（最多 9 把），或
 *   - 原本的單一 `GEMINI_API_KEY`（排在上面兩種之後；重複的自動去掉）。
 * NVIDIA／Groq 同理（NVIDIA_API_KEYS…、GROQ_API_KEYS…）。
 * Claude（anthropic）是唯一付費的，只認單一 ANTHROPIC_API_KEY，而且要 ALLOW_PAID_AI=true 才算有設定（零花費原則）。
 * 系統管理員在 /admin「🤖 AI 排序」新增的金鑰（adminProviderKeys.ts）排在環境變數的金鑰後面；
 * 呼叫前入口要先 await ensureAdminProviderKeys()（provider.ts、aiOrder.ts、aiOrderAdmin.ts 已處理）。
 * 金鑰本身絕不回傳網頁，畫面只顯示「金鑰1、金鑰2」。
 */

const ENV_PREFIX: Record<ProviderId, string> = {
  gemini: "GEMINI_API_KEY",
  nvidia: "NVIDIA_API_KEY",
  groq: "GROQ_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

export const MAX_KEYS_PER_PROVIDER = 9;

export function providerKeys(id: ProviderId, env: Record<string, string | undefined> = process.env): string[] {
  const prefix = ENV_PREFIX[id];
  if (id === "anthropic") {
    return env.ANTHROPIC_API_KEY && env.ALLOW_PAID_AI === "true" ? [env.ANTHROPIC_API_KEY] : [];
  }
  const out: string[] = [];
  const push = (k: string | undefined) => {
    const v = (k ?? "").trim();
    if (v && !out.includes(v) && out.length < MAX_KEYS_PER_PROVIDER) out.push(v);
  };
  for (const k of (env[`${prefix}S`] ?? "").split(/[,\n]/)) push(k);
  for (let i = 1; i <= MAX_KEYS_PER_PROVIDER; i++) push(env[`${prefix}_${i}`]);
  push(env[prefix]);
  // 只在讀正式環境變數時併入管理頁的金鑰（測試傳自訂 env 時不混入）
  if (env === process.env) for (const k of adminProviderKeysFor(id)) push(k);
  return out;
}
