import { ensureAdminProviderKeys } from "./adminProviderKeys";
import { redis } from "@/lib/data/kv";
import { providerKeys } from "./providerKeys";
import { readProviderStats, type ProviderStatRow } from "./modelStats";
import type { ProviderId } from "./providerHealth";

/**
 * 🤖 AI 使用順序（唯一來源；做法照 FonegleWeb「🔢 AI 使用順序」，2026-12-22 使用者要求）：
 * - 每一項＝「哪一家＋（可選）哪個模型＋（可選）只用第幾把金鑰」，可以跨服務自由排；
 *   沒指定金鑰＝全部金鑰依序（第 1 把失敗換第 2 把；換到下一項又從第 1 把開始）。
 * - 照順序一項一項試，失敗就換下一項（provider.ts callAiProviders）。
 * - 撞到「每日額度用完」（429＋per day）的「家＋模型＋金鑰」記到重置時間，期間直接跳過：
 *   Gemini＝美西午夜、其他家＝台灣午夜。每分鐘太頻繁的 429 不算（交給 providerHealth 的短熔斷）。
 *   全部都用完時照原順序再試，錯誤訊息才說得出原因。
 * - 預設「自動排序」：依實測表現（成功率、回答後檢查通過率、延遲；modelStats.readProviderStats）排序；
 *   沒有足夠樣本時跟原本的固定順序（gemini → nvidia → groq → anthropic，或環境變數 AI_PROVIDER_ORDER）逐項相同。
 * - Claude（anthropic）付費：永遠排在最後，且沒有 ALLOW_PAID_AI=true 就根本不算有金鑰（零花費原則）。
 * 設定存 Redis `ai:order:v1`，管理頁 /admin「🤖 AI 排序」（只有系統管理員）可改。
 */

export const PROVIDER_IDS: ProviderId[] = ["gemini", "nvidia", "groq", "anthropic"];
export const PROVIDER_LABELS: Record<ProviderId, string> = { gemini: "Gemini", nvidia: "NVIDIA", groq: "Groq", anthropic: "Claude（付費）" };
export const DEFAULT_PROVIDER_ORDER: ProviderId[] = ["gemini", "nvidia", "groq", "anthropic"];

export interface AiOrderEntry {
  provider: ProviderId;
  /** 指定模型 id；空＝該家預設（Gemini 由 gemini.ts 依等級自動挑）。 */
  model?: string;
  /** 只用第幾把金鑰（1 起算）；空＝全部金鑰依序。 */
  key?: number;
}

export interface AiOrderConfig {
  mode: "auto" | "custom";
  entries: AiOrderEntry[];
  updatedAt?: string;
  updatedBy?: string;
}

/** 實際嘗試的一步：哪一家、哪個模型、第幾把金鑰（0 起算）。 */
export interface AiAttempt {
  provider: ProviderId;
  model?: string;
  keyIndex: number;
}

export const AI_ORDER_KEY = "ai:order:v1";
const ORDER_CACHE_MS = 60_000;
const MAX_ENTRIES = 20;
const MODEL_ID_PATTERN = /^[\w./:-]{1,80}$/;

// ── 自動排序參數 ──
/** 統計看最近幾天。 */
export const AUTO_STATS_DAYS = 7;
/** 每家至少要有這麼多次呼叫紀錄才參與自動排序；不夠就留在固定順序的位置。 */
export const AUTO_MIN_SAMPLES = 30;
/** 分數要比前一家高出這麼多才往前排（避免小波動就一直換順序）。 */
export const AUTO_SWAP_MARGIN = 0.08;
/** 延遲每多 10 秒扣這麼多分（成功率與檢查通過率才是主要依據）。 */
export const AUTO_LATENCY_PENALTY_PER_10S = 0.05;

/** 單項分數（純函式）：成功率 × 回答後檢查通過率 − 延遲懲罰；樣本不足回 null。 */
export function providerScore(row: ProviderStatRow | undefined): number | null {
  if (!row) return null;
  const attempts = row.ok + row.fail;
  if (attempts < AUTO_MIN_SAMPLES) return null;
  const success = row.ok / attempts;
  const checks = row.rulePass + row.ruleFail;
  const rule = checks >= 10 ? row.rulePass / checks : 1;
  const avgMs = row.ok > 0 ? row.msSum / row.ok : 0;
  return success * rule - (avgMs / 10_000) * AUTO_LATENCY_PENALTY_PER_10S;
}

/**
 * 自動排序（純函式）：從固定順序出發，只有「兩家都有足夠樣本、後面那家分數高出 AUTO_SWAP_MARGIN」才往前換；
 * 樣本不足的不移動。Claude（付費）一律留在最後。沒有統計＝原順序逐項相同。
 */
export function autoProviderOrder(base: ProviderId[], stats: ProviderStatRow[]): ProviderId[] {
  const byId = new Map(stats.map((r) => [r.provider, r]));
  const paid = base.filter((p) => p === "anthropic");
  const order = base.filter((p) => p !== "anthropic");
  const score = (p: ProviderId) => providerScore(byId.get(p));
  // 插入排序：穩定、可解釋。
  for (let i = 1; i < order.length; i++) {
    let j = i;
    while (j > 0) {
      const a = score(order[j - 1]);
      const b = score(order[j]);
      if (a === null || b === null || b - a <= AUTO_SWAP_MARGIN) break;
      [order[j - 1], order[j]] = [order[j], order[j - 1]];
      j--;
    }
  }
  return [...order, ...paid];
}

/** 環境變數 AI_PROVIDER_ORDER（例如 "nvidia,gemini"）覆寫固定順序；沒列到的不呼叫。 */
export function baseProviderOrder(env: Record<string, string | undefined> = process.env): ProviderId[] {
  const v = env.AI_PROVIDER_ORDER;
  if (!v) return DEFAULT_PROVIDER_ORDER;
  const ids = v
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is ProviderId => (PROVIDER_IDS as string[]).includes(s));
  return ids.length > 0 ? ids : DEFAULT_PROVIDER_ORDER;
}

/** 清理管理頁送來的順序（純函式）：不認得的家、格式不對的模型、超出範圍的金鑰都拿掉；重複項只留第一個。 */
export function sanitizeOrderEntries(raw: unknown): AiOrderEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: AiOrderEntry[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.provider !== "string" || !(PROVIDER_IDS as string[]).includes(o.provider)) continue;
    const e: AiOrderEntry = { provider: o.provider as ProviderId };
    if (typeof o.model === "string" && o.model.trim() && MODEL_ID_PATTERN.test(o.model.trim())) e.model = o.model.trim();
    if (typeof o.key === "number" && Number.isInteger(o.key) && o.key >= 1 && o.key <= 9) e.key = o.key;
    const id = `${e.provider}|${e.model ?? ""}|${e.key ?? ""}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(e);
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

/**
 * 順序 → 實際嘗試清單（純函式）：每一項展開成「模型＋第幾把金鑰」；沒金鑰的家、指定了不存在的金鑰都略過；
 * Claude 一律移到最後。`keyCount(p)` 回傳該家有幾把金鑰。
 */
export function expandAttempts(entries: AiOrderEntry[], keyCount: (p: ProviderId) => number): AiAttempt[] {
  const list: AiAttempt[] = [];
  const push = (e: AiOrderEntry) => {
    const n = keyCount(e.provider);
    if (n === 0) return;
    if (e.key !== undefined) {
      if (e.key <= n) list.push({ provider: e.provider, model: e.model, keyIndex: e.key - 1 });
      return;
    }
    for (let k = 0; k < n; k++) list.push({ provider: e.provider, model: e.model, keyIndex: k });
  };
  for (const e of entries) if (e.provider !== "anthropic") push(e);
  for (const e of entries) if (e.provider === "anthropic") push(e);
  return list;
}

// ── 每日額度用完：記到重置時間 ──

/** 回應是不是「今天的額度用完」（純函式；照 FonegleWeb aiIsDailyQuota_）：429／RESOURCE_EXHAUSTED 且寫明 per day／daily。 */
export function isDailyQuotaError(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  const quota = status === 429 || /http 429|resource_exhausted|rate.?limit|quota/.test(msg);
  return quota && /per.?day|daily|perday|limit: 0\b|\brpd\b|requests per day/.test(msg);
}

function midnightAfter(now: Date, timeZone: string): number {
  // 取該時區的日期，往後一天的 00:00（用該時區當下的 UTC 偏移換算）。
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const localAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const offsetMs = localAsUtc - Math.floor(now.getTime() / 1000) * 1000;
  const nextLocalMidnightAsUtc = Date.UTC(get("year"), get("month") - 1, get("day") + 1, 0, 0, 0);
  return nextLocalMidnightAsUtc - offsetMs;
}

/** 每日額度重置時間（epoch 毫秒，純函式）：Gemini＝美西午夜（台灣下午 3 點，冬令 4 點），其他家＝台灣午夜。 */
export function quotaResetAt(provider: ProviderId, now: Date = new Date()): number {
  return midnightAfter(now, provider === "gemini" ? "America/Los_Angeles" : "Asia/Taipei");
}

const QUOTA_KEY_PREFIX = "ai:quota-out:v1:";
/** 額度用完的紀錄最多存 6 小時就重查一次（照 FonegleWeb：避免重置時間算錯時卡一整天）。 */
const QUOTA_MAX_TTL_SEC = 6 * 3600;
const exhaustedMem = new Map<string, number>();

export function attemptId(a: AiAttempt): string {
  return `${a.provider}|${a.model ?? ""}|${a.keyIndex + 1}`;
}

export async function markQuotaExhausted(a: AiAttempt, now: Date = new Date()): Promise<number> {
  const resetAt = quotaResetAt(a.provider, now);
  const ttlSec = Math.min(QUOTA_MAX_TTL_SEC, Math.ceil((resetAt - now.getTime()) / 1000));
  if (ttlSec <= 0) return resetAt;
  const until = Math.min(resetAt, now.getTime() + ttlSec * 1000);
  exhaustedMem.set(attemptId(a), until);
  try {
    if (redis) await redis.set(QUOTA_KEY_PREFIX + attemptId(a), until, { ex: ttlSec });
  } catch {
    /* fail open：只少了跨執行個體共用 */
  }
  return resetAt;
}

/** 讀出這些嘗試項目裡「還沒恢復」的：{ attemptId: 恢復時間 }。 */
export async function readExhausted(attempts: AiAttempt[], now = Date.now()): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const ids = [...new Set(attempts.map(attemptId))];
  for (const id of ids) {
    const v = exhaustedMem.get(id);
    if (v && v > now) out[id] = v;
  }
  const missing = ids.filter((id) => !out[id]);
  if (redis && missing.length > 0) {
    try {
      const vals = await redis.mget<Array<number | string | null>>(...missing.map((id) => QUOTA_KEY_PREFIX + id));
      missing.forEach((id, i) => {
        const v = Number(vals?.[i]);
        if (Number.isFinite(v) && v > now) {
          out[id] = v;
          exhaustedMem.set(id, v);
        }
      });
    } catch {
      /* fail open */
    }
  }
  return out;
}

/** 跳過今日額度用完的（純函式）；全部都用完就照原清單（讓錯誤訊息說得出原因）。 */
export function skipExhausted(list: AiAttempt[], exhausted: Record<string, number>): AiAttempt[] {
  const ok = list.filter((a) => !exhausted[attemptId(a)]);
  return ok.length > 0 ? ok : list;
}

// ── 設定讀寫 ──

let cache: { v: AiOrderConfig; at: number } | null = null;

export async function getAiOrderConfig(now = Date.now()): Promise<AiOrderConfig> {
  if (cache && now - cache.at < ORDER_CACHE_MS) return cache.v;
  let v: AiOrderConfig = { mode: "auto", entries: [] };
  try {
    const raw = redis ? await redis.get<Partial<AiOrderConfig>>(AI_ORDER_KEY) : null;
    if (raw && typeof raw === "object" && raw.mode === "custom") {
      const entries = sanitizeOrderEntries(raw.entries);
      if (entries.length > 0) v = { mode: "custom", entries, updatedAt: raw.updatedAt, updatedBy: raw.updatedBy };
    } else if (raw && typeof raw === "object") {
      v = { mode: "auto", entries: [], updatedAt: raw.updatedAt, updatedBy: raw.updatedBy };
    }
  } catch (err) {
    console.warn("[aiOrder] 讀取失敗，沿用上一次／自動排序", err);
    if (cache) return cache.v;
  }
  cache = { v, at: now };
  return v;
}

export async function saveAiOrderConfig(
  input: { mode: "auto" | "custom"; entries?: unknown },
  actorName: string,
  updatedAt: string
): Promise<AiOrderConfig> {
  if (!redis) throw new Error("沒有設定 Redis，AI 排序無法儲存");
  const entries = input.mode === "custom" ? sanitizeOrderEntries(input.entries) : [];
  if (input.mode === "custom" && entries.length === 0) throw new Error("自訂順序至少要有一項");
  const next: AiOrderConfig = { mode: entries.length > 0 ? "custom" : "auto", entries, updatedAt, updatedBy: actorName };
  await redis.set(AI_ORDER_KEY, next);
  cache = { v: next, at: Date.now() };
  return next;
}

let statsCache: { v: ProviderStatRow[]; at: number } | null = null;
const STATS_CACHE_MS = 10 * 60_000;

async function cachedProviderStats(): Promise<ProviderStatRow[]> {
  if (statsCache && Date.now() - statsCache.at < STATS_CACHE_MS) return statsCache.v;
  const v = await readProviderStats(AUTO_STATS_DAYS).catch(() => [] as ProviderStatRow[]);
  statsCache = { v, at: Date.now() };
  return v;
}

/** 目前生效的順序（自訂；或自動＝依統計排序的每家各一項、全部金鑰依序）。 */
export async function effectiveOrderEntries(): Promise<{ mode: "auto" | "custom"; entries: AiOrderEntry[] }> {
  const cfg = await getAiOrderConfig();
  if (cfg.mode === "custom" && cfg.entries.length > 0) return { mode: "custom", entries: cfg.entries };
  const order = autoProviderOrder(baseProviderOrder(), await cachedProviderStats());
  return { mode: "auto", entries: order.map((provider) => ({ provider })) };
}

/** provider.ts 用：這次要依序嘗試的清單（已展開金鑰、已跳過今日額度用完的）。 */
export async function resolveAttempts(keyCount: (p: ProviderId) => number = (p) => providerKeys(p).length): Promise<AiAttempt[]> {
  await ensureAdminProviderKeys();
  const { entries } = await effectiveOrderEntries();
  const list = expandAttempts(entries, keyCount);
  return skipExhausted(list, await readExhausted(list));
}

/** 測試用 */
export function resetAiOrderState(): void {
  cache = null;
  statsCache = null;
  exhaustedMem.clear();
}
