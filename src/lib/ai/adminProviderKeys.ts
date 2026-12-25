import { randomUUID } from "node:crypto";
import { redis } from "@/lib/data/kv";
import { openSecret, sealSecret } from "@/lib/secretBox";
import type { ProviderId } from "./providerHealth";

/**
 * 系統管理員在 /admin「🤖 AI 排序」直接新增的 AI 金鑰（需求 9；使用者 12/22：「API就先留空，讓系統管理員建立……之後再新增跟順序等」）。
 *
 * - 只收免費方案的 Gemini／NVIDIA／Groq；Claude 是付費的，只能用環境變數＋ALLOW_PAID_AI（零花費原則）。
 * - 存 Redis（`ai:provider-keys:v1`），金鑰用 AUTH_SECRET 加密（secretBox.ts），畫面只顯示末 4 碼。
 * - providerKeys.ts 把這些金鑰排在環境變數的金鑰後面；管理頁的順序＝新增順序，可上下移動。
 * - **前提**：providerKeys() 是同步函式，讀的是這裡的記憶體暫存；用 AI 的唯一入口（provider.ts callAiProviders、
 *   aiOrder.ts resolveAttempts、aiOrderAdmin）都會先 await ensureAdminProviderKeys()，60 秒重新讀一次。
 */
export const ADMIN_KEY_PROVIDERS = ["gemini", "nvidia", "groq"] as const satisfies readonly ProviderId[];
export type AdminKeyProvider = (typeof ADMIN_KEY_PROVIDERS)[number];

const STORE_KEY = "ai:provider-keys:v1";
const PURPOSE = "sw-ai-provider-key:";
const CACHE_MS = 60_000;

interface StoredKey {
  id: string;
  provider: AdminKeyProvider;
  enc: string;
  last4: string;
  label: string;
  addedAt: string;
  addedBy: string;
}

export interface AdminKeyView {
  id: string;
  provider: AdminKeyProvider;
  last4: string;
  label: string;
  addedAt: string;
  addedBy: string;
  /** 解不開（伺服器密鑰換過）：不會被使用，請刪掉重新輸入 */
  broken?: true;
}

let cache: { at: number; keys: Record<string, string[]> } | null = null;

async function readStored(): Promise<StoredKey[]> {
  if (!redis) return [];
  const v = await redis.get<StoredKey[]>(STORE_KEY);
  return Array.isArray(v) ? v : [];
}

async function writeStored(list: StoredKey[]): Promise<void> {
  if (!redis) throw new Error("沒有設定 Redis，無法儲存金鑰");
  await redis.set(STORE_KEY, list);
  cache = null;
}

/** 讀進記憶體暫存（60 秒）；讀不到就沿用舊的，不擋 AI 呼叫 */
export async function ensureAdminProviderKeys(now = Date.now()): Promise<void> {
  if (cache && now - cache.at < CACHE_MS) return;
  try {
    const keys: Record<string, string[]> = {};
    for (const k of await readStored()) {
      const plain = openSecret(PURPOSE, k.enc);
      if (plain) (keys[k.provider] ??= []).push(plain);
    }
    cache = { at: now, keys };
  } catch (err) {
    console.warn("[ai-keys] 讀取管理頁金鑰失敗，沿用暫存", err);
    cache = { at: now, keys: cache?.keys ?? {} };
  }
}

/** providerKeys.ts 用：這家在管理頁新增的金鑰（同步，讀暫存） */
export function adminProviderKeysFor(provider: ProviderId): string[] {
  return cache?.keys[provider] ?? [];
}

export async function listAdminProviderKeys(): Promise<AdminKeyView[]> {
  return (await readStored()).map(({ enc, ...rest }) => (openSecret(PURPOSE, enc) ? rest : { ...rest, broken: true as const }));
}

export function validateAdminKeyInput(provider: unknown, key: unknown): { provider: AdminKeyProvider; key: string } {
  if (!ADMIN_KEY_PROVIDERS.includes(provider as AdminKeyProvider)) throw new Error("只能新增 Gemini、NVIDIA、Groq 的金鑰（Claude 是付費的，不開放在管理頁新增）");
  const k = String(key ?? "").trim();
  if (k.length < 20 || k.length > 300 || /\s/.test(k)) throw new Error("金鑰格式不對（長度 20～300、不能有空白）");
  return { provider: provider as AdminKeyProvider, key: k };
}

export async function addAdminProviderKey(input: { provider: unknown; key: unknown; label?: unknown }, actorName: string, now = new Date()): Promise<AdminKeyView> {
  const { provider, key } = validateAdminKeyInput(input.provider, input.key);
  const list = await readStored();
  if (list.some((k) => k.provider === provider && openSecret(PURPOSE, k.enc) === key)) throw new Error("這把金鑰已經新增過了");
  if (list.filter((k) => k.provider === provider).length >= 8) throw new Error("每家最多 8 把（加上環境變數最多 9 把）");
  const row: StoredKey = {
    id: "AK" + randomUUID().replace(/-/g, "").slice(0, 12),
    provider,
    enc: sealSecret(PURPOSE, key),
    last4: key.slice(-4),
    label: String(input.label ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 30),
    addedAt: now.toISOString(),
    addedBy: actorName,
  };
  await writeStored([...list, row]);
  const { enc: _enc, ...view } = row;
  void _enc;
  return view;
}

export async function removeAdminProviderKey(id: string): Promise<void> {
  const list = await readStored();
  if (!list.some((k) => k.id === id)) throw new Error("查無這把金鑰");
  await writeStored(list.filter((k) => k.id !== id));
}

/** 同一家裡往前（-1）或往後（+1）移一格：決定輪替順序 */
export async function moveAdminProviderKey(id: string, dir: -1 | 1): Promise<void> {
  const list = await readStored();
  const i = list.findIndex((k) => k.id === id);
  if (i < 0) throw new Error("查無這把金鑰");
  const same = list.map((k, idx) => ({ k, idx })).filter((x) => x.k.provider === list[i].provider);
  const pos = same.findIndex((x) => x.idx === i);
  const target = same[pos + dir];
  if (!target) return;
  [list[i], list[target.idx]] = [list[target.idx], list[i]];
  await writeStored(list);
}

/** 測試用：清掉記憶體暫存 */
export function resetAdminProviderKeyCache(): void {
  cache = null;
}
