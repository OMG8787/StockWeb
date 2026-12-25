import { ADAPTERS } from "./providerAdapters";
import {
  AUTO_MIN_SAMPLES,
  AUTO_STATS_DAYS,
  attemptId,
  effectiveOrderEntries,
  expandAttempts,
  getAiOrderConfig,
  PROVIDER_IDS,
  PROVIDER_LABELS,
  providerScore,
  readExhausted,
  type AiOrderEntry,
} from "./aiOrder";
import { readProviderStats } from "./modelStats";
import { providerKeys } from "./providerKeys";
import { ensureAdminProviderKeys } from "./adminProviderKeys";
import type { ProviderId } from "./providerHealth";

/**
 * /admin「🤖 AI 排序」用的彙整（只有系統管理員；路由 /api/admin/ai-order）：目前順序、各家金鑰數、
 * 今日額度用完的「幾點恢復」、近 7 天表現；以及「🧪 測試這一項」（每把金鑰各送一個極短的問題）。
 * 金鑰本身絕不回傳，只回「金鑰1、金鑰2」。
 */

/** 管理頁下拉選單的常用模型（也可以自己輸入；空白＝該家預設）。 */
export const SUGGESTED_MODELS: Record<ProviderId, string[]> = {
  gemini: ["gemini-flash-lite-latest", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-3.5-flash"],
  nvidia: ["nvidia/nemotron-3-super-120b-a12b"],
  groq: ["openai/gpt-oss-120b"],
  anthropic: ["claude-sonnet-5"],
};

export interface AiOrderOverview {
  mode: "auto" | "custom";
  updatedAt?: string;
  updatedBy?: string;
  entries: Array<AiOrderEntry & { label: string; keys: Array<{ key: number; exhaustedUntil?: number }> }>;
  providers: Array<{
    id: ProviderId;
    label: string;
    keyCount: number;
    suggestedModels: string[];
    stats: { ok: number; fail: number; avgMs: number | null; rulePass: number; ruleFail: number; score: number | null };
  }>;
  autoRule: string;
}

export async function aiOrderOverview(): Promise<AiOrderOverview> {
  await ensureAdminProviderKeys(Number.MAX_SAFE_INTEGER); // 管理頁一定讀最新的
  const cfg = await getAiOrderConfig(0);
  const { mode, entries } = await effectiveOrderEntries();
  const keyCount = (p: ProviderId) => providerKeys(p).length;
  const attempts = expandAttempts(entries, keyCount);
  const exhausted = await readExhausted(attempts);
  const stats = await readProviderStats(AUTO_STATS_DAYS).catch(() => []);
  return {
    mode,
    updatedAt: cfg.updatedAt,
    updatedBy: cfg.updatedBy,
    entries: entries.map((e) => {
      const n = keyCount(e.provider);
      const keys = (e.key ? [e.key] : Array.from({ length: n }, (_, i) => i + 1)).map((key) => {
        const until = exhausted[attemptId({ provider: e.provider, model: e.model, keyIndex: key - 1 })];
        return until ? { key, exhaustedUntil: until } : { key };
      });
      return { ...e, label: PROVIDER_LABELS[e.provider], keys };
    }),
    providers: PROVIDER_IDS.map((id) => {
      const r = stats.find((s) => s.provider === id);
      return {
        id,
        label: PROVIDER_LABELS[id],
        keyCount: keyCount(id),
        suggestedModels: SUGGESTED_MODELS[id],
        stats: {
          ok: r?.ok ?? 0,
          fail: r?.fail ?? 0,
          avgMs: r && r.ok > 0 ? Math.round(r.msSum / r.ok) : null,
          rulePass: r?.rulePass ?? 0,
          ruleFail: r?.ruleFail ?? 0,
          score: providerScore(r),
        },
      };
    }),
    autoRule: `自動排序：近 ${AUTO_STATS_DAYS} 天每家至少 ${AUTO_MIN_SAMPLES} 次呼叫才參與；分數＝成功率×回答後檢查通過率−延遲（每 10 秒扣 0.05），高出前一家 0.08 以上才往前排；樣本不足維持 Gemini → NVIDIA → Groq；Claude（付費、需 ALLOW_PAID_AI）永遠最後。`,
  };
}

export interface AiTestResult {
  key: number;
  ok: boolean;
  ms: number;
  model?: string;
  reply?: string;
  error?: string;
}

/** 🧪 測試一項：該項每把金鑰（或指定的那一把）各送一次「請只回覆 OK」。每次用掉 1 次免費額度。 */
export async function testOrderEntry(entry: AiOrderEntry): Promise<AiTestResult[]> {
  await ensureAdminProviderKeys(Number.MAX_SAFE_INTEGER);
  const adapter = ADAPTERS[entry.provider];
  const keys = providerKeys(entry.provider);
  if (keys.length === 0) return [{ key: 0, ok: false, ms: 0, error: `${PROVIDER_LABELS[entry.provider]} 沒有設定金鑰` }];
  const idx = entry.key ? [entry.key - 1].filter((i) => i < keys.length) : keys.map((_, i) => i);
  const out: AiTestResult[] = [];
  for (const i of idx) {
    const started = Date.now();
    try {
      const { text, model } = await adapter.call("你是測試助理。", [{ role: "user", content: "請只回覆兩個英文字母：OK" }], {
        timeoutMs: 20_000,
        maxOutputTokens: 50,
        simpleTask: true,
        apiKey: keys[i],
        model: entry.model,
      });
      out.push({ key: i + 1, ok: true, ms: Date.now() - started, model, reply: text.slice(0, 40) });
    } catch (err) {
      out.push({ key: i + 1, ok: false, ms: Date.now() - started, error: String(err instanceof Error ? err.message : err).slice(0, 200) });
    }
  }
  return out;
}
