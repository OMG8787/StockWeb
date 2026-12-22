import { redis } from "@/lib/data/kv";

/**
 * 全站系統開關（2026-12-22 使用者：「此功能我希望可以在設定頁面中開關（唯獨系統管理員可以）」）。
 * 唯一來源：proxy（擋 API 金鑰）、/api/agent（告訴 AI 代理目前狀態）、自動修改流程都讀這裡。
 * 存在 Redis（沒有 Redis 的本機開發＝預設值、不能存）。
 */

export { DEFAULT_SYSTEM_SETTINGS, SYSTEM_SETTING_LABELS, type SystemSettings } from "./systemSettingsShared";
import { DEFAULT_SYSTEM_SETTINGS, type SystemSettings } from "./systemSettingsShared";

const KEY = "sys:settings:v1";
/** 各伺服器實例的記憶體暫存（切換開關最慢這麼久後全站生效） */
export const SYSTEM_SETTINGS_CACHE_MS = 30_000;
let cache: { v: SystemSettings; at: number } | null = null;

export async function getSystemSettings(now = Date.now()): Promise<SystemSettings> {
  if (cache && now - cache.at < SYSTEM_SETTINGS_CACHE_MS) return cache.v;
  let v = DEFAULT_SYSTEM_SETTINGS;
  try {
    const raw = redis ? await redis.get<Partial<SystemSettings>>(KEY) : null;
    if (raw && typeof raw === "object") v = { ...DEFAULT_SYSTEM_SETTINGS, ...raw };
  } catch (err) {
    // 讀不到就用上一次的值（沒有就預設），不要因為 Redis 暫時異常把 API 整個關掉
    console.warn("[systemSettings] 讀取失敗", err);
    if (cache) return cache.v;
  }
  cache = { v, at: now };
  return v;
}

export async function saveSystemSettings(
  patch: Partial<Pick<SystemSettings, "apiKeysEnabled" | "autoFixEnabled" | "museNewsInAi">>,
  actorName: string,
  updatedAt: string,
): Promise<SystemSettings> {
  if (!redis) throw new Error("沒有設定 Redis，系統開關無法儲存");
  const cur = await getSystemSettings(0);
  const next: SystemSettings = {
    apiKeysEnabled: typeof patch.apiKeysEnabled === "boolean" ? patch.apiKeysEnabled : cur.apiKeysEnabled,
    autoFixEnabled: typeof patch.autoFixEnabled === "boolean" ? patch.autoFixEnabled : cur.autoFixEnabled,
    museNewsInAi: typeof patch.museNewsInAi === "boolean" ? patch.museNewsInAi : cur.museNewsInAi,
    updatedAt,
    updatedBy: actorName,
  };
  await redis.set(KEY, next);
  cache = { v: next, at: Date.now() };
  return next;
}

/** 測試用 */
export function resetSystemSettingsCache(): void {
  cache = null;
}
