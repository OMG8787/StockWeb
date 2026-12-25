import { ensureAdminProviderKeys } from "./adminProviderKeys";
import { ADAPTERS } from "./providerAdapters";
import { isDailyQuotaError, markQuotaExhausted, resolveAttempts, type AiAttempt } from "./aiOrder";
import { recordProviderAttempt } from "./modelStats";
import { providerKeys } from "./providerKeys";
import {
  isProviderCoolingDown,
  recordProviderFailure,
  recordProviderSuccess,
  type ProviderId,
} from "./providerHealth";
import { normalizeZhTw } from "./zhTwNormalize";
import type { ChatTurn } from "./types";

export type { ChatTurn };

export interface ProviderResult {
  answer: string;
  usedAi: boolean;
  /** 實際回答的供應商（usedAi 為 true 時才有）。 */
  provider?: ProviderId;
  /** 實際回答的模型 id（usedAi 為 true 時才有；好讀名稱見 modelName.ts displayModelName） */
  model?: string;
  /** Set only when usedAi is false — what each configured provider said when it failed. */
  failureReason?: string;
}

export interface CallAiProvidersOptions {
  /** Per-provider request timeout in ms (default 12000). NVIDIA gets a
   *  higher floor since it's measurably slower; everything is additionally
   *  capped by `totalBudgetMs`. */
  timeoutMs?: number;
  /** Output token cap (default 1000). The daily brief passes a higher value
   *  since it generates a longer, four-section write-up than a typical chat
   *  answer. */
  maxOutputTokens?: number;
  /** 整條備援鏈（所有供應商加起來）最多花多久，預設 45 秒——所有呼叫 AI 的
   *  route 的 maxDuration 都是 60 秒，前面還要留時間抓 grounding，前一家逾時
   *  後也要留時間給下一家，但不能讓整個請求超過函式時限。 */
  totalBudgetMs?: number;
  /** 格式固定、不需要推理的工作（新聞挑選／摘要回 JSON）設 true：NVIDIA 會關閉
   *  思考模式（實測開著思考做 10 則摘要要 98 秒還被截斷）。不影響供應商順序。 */
  simpleTask?: boolean;
  /** Gemini 模型等級（見 gemini.ts）：只有每天少量、價值高的工作（今日快報、今日建議、AI 判斷層）設 "premium"，
   *  其餘預設 standard（lite，量大穩定）。2026-10-05 實測非 lite 模型免費層每模型每天只有 20 次。 */
  geminiTier?: "standard" | "premium";
  /** premium 的用途（配額優先順序：action 今日建議＞brief 快報＞judge AI 判斷，見 gemini.ts GEMINI_PURPOSE_CAP）。 */
  geminiPurpose?: "action" | "brief" | "judge";
  /** 預設 true：輸出做繁中把關（簡體／日文新字體一對一轉回繁體，成段日文
   *  假名視為不合格改用下一家）。要求模型「原封不動抄回原文」的呼叫端要設
   *  false，否則原文裡的簡體字被轉掉會對不上。 */
  normalizeZhTw?: boolean;
  /** 僅供跨模型評測（scripts/eval）使用：只呼叫這一家（不備援、不看熔斷）。正式流程從不設定。 */
  forceProvider?: ProviderId;
  /** 僅供評測：搭配 forceProvider，連「請求太大接不住」（canHandle）也照樣送出，用來量測實際會不會被拒。 */
  ignoreSizeLimit?: boolean;
}

/**
 * 僅供跨模型評測（scripts/eval）使用的攔截鉤子：設定後每次 callAiProviders 先交給它，
 * 回傳 ProviderResult 就直接用（不呼叫任何供應商），回傳 undefined 照常執行。
 * 評測用它在 answerQuestion 組好系統提示詞與參考資料後「截下輸入」，再用同一份輸入分別強制
 * 各家回答，三家比較的輸入才完全相同。正式流程從不呼叫 setAiEvalInterceptor。
 */
export type AiEvalInterceptor = (
  system: string,
  messages: ChatTurn[],
  options: CallAiProvidersOptions
) => ProviderResult | undefined;
let evalInterceptor: AiEvalInterceptor | undefined;
export function setAiEvalInterceptor(fn: AiEvalInterceptor | undefined): void {
  evalInterceptor = fn;
}

const MAX_HISTORY_TURNS = 10;
const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 1000;
const DEFAULT_TOTAL_BUDGET_MS = 45_000;
/** 剩下的時間少於這個就不再嘗試下一家（幾乎不可能在這麼短時間內回完）。 */
const MIN_ATTEMPT_MS = 3000;

/**
 * 依序嘗試已設定金鑰的 AI 供應商（順序見 buildProviderChain），回傳第一個
 * 成功的文字回覆。聊天問答、每日快報、今日建議、新聞摘要都共用這一個入口，
 * 備援／熔斷／繁中把關行為一致。`messages` is the full turn sequence ending
 * with the latest user turn — pass a single-element array for a one-shot
 * (non-chat) generation like the daily brief.
 *
 * 沒設定任何新供應商金鑰時，行為與接入前完全相同（Gemini → Claude）。
 */
export async function callAiProviders(
  system: string,
  messages: ChatTurn[],
  options: CallAiProvidersOptions = {}
): Promise<ProviderResult> {
  if (evalInterceptor) {
    const intercepted = evalInterceptor(system, messages, options);
    if (intercepted) return intercepted;
  }
  await ensureAdminProviderKeys(); // 管理頁新增的 AI 金鑰（providerKeys 同步讀暫存）
  const anyConfigured = Object.values(ADAPTERS).some((a) => a.isConfigured());
  if (!anyConfigured) {
    return {
      answer: "",
      usedAi: false,
      failureReason: "沒有偵測到任何 AI 服務金鑰（GEMINI_API_KEY／NVIDIA_API_KEY／GROQ_API_KEY／ANTHROPIC_API_KEY）。",
    };
  }

  // Bound how much history we forward regardless of what the caller sends,
  // to keep latency/cost predictable on a long-running conversation.
  //
  // Then drop any leading assistant turns the window cut into: providers
  // require the conversation to *start* with a user turn (Anthropic rejects
  // it outright, Gemini likewise). History arrives as user/assistant pairs,
  // so once a chat passed ~5 exchanges this slice began at an assistant turn
  // and every AI call 400'd — the widget quietly stopped answering and fell
  // back to the canned "raw data" reply for the rest of the conversation,
  // which reads as the AI having broken.
  let turns = messages.slice(-MAX_HISTORY_TURNS);
  const firstUser = turns.findIndex((t) => t.role === "user");
  turns = firstUser <= 0 ? turns : turns.slice(firstUser);

  // Providers also reject two consecutive turns with the same role. The chat
  // widget always alternates strictly so this never fires there, but
  // `messages` is caller-supplied, and a caller that ever passes two user (or
  // assistant) turns back to back would otherwise 400 the same way the
  // leading-assistant-turn bug used to.
  turns = turns.reduce<ChatTurn[]>((merged, turn) => {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.content = `${prev.content}\n${turn.content}`;
    } else {
      merged.push({ ...turn });
    }
    return merged;
  }, []);

  if (turns.length === 0) {
    return { answer: "", usedAi: false, failureReason: "沒有可送出的對話內容。" };
  }

  const callerTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputTokens = options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
  const deadline = Date.now() + (options.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS);
  const simpleTask = options.simpleTask ?? false;
  const geminiTier = options.geminiTier;
  const geminiPurpose = options.geminiPurpose;
  // 評測（forceProvider）：只打這一家（多把金鑰依序），不看 AI 排序、不看熔斷、不記統計。
  const attempts: AiAttempt[] = options.forceProvider
    ? Array.from({ length: keySlots(options.forceProvider) }, (_, keyIndex) => ({ provider: options.forceProvider!, keyIndex }))
    : orderByHealth(await resolveAttempts(keySlots).catch(() => fallbackAttempts()));
  const failures: string[] = [];
  const multiKey = (p: ProviderId) => providerKeys(p).length > 1;

  for (const attempt of attempts) {
    const adapter = ADAPTERS[attempt.provider];
    if (!adapter.isConfigured()) continue;
    if (!(options.forceProvider && options.ignoreSizeLimit) && !adapter.canHandle(system, turns, maxOutputTokens)) continue;
    const label = multiKey(attempt.provider) ? `${adapter.label}（金鑰${attempt.keyIndex + 1}）` : adapter.label;
    const remaining = deadline - Date.now();
    if (remaining < MIN_ATTEMPT_MS) {
      failures.push(`${label} 未嘗試：整體等待時間已用完`);
      continue;
    }
    const timeoutMs = Math.min(adapter.preferredTimeoutMs(callerTimeoutMs), remaining);
    const startedAt = Date.now();
    const apiKey = providerKeys(attempt.provider)[attempt.keyIndex];
    try {
      const { text: raw, model } = await adapter.call(system, turns, {
        timeoutMs,
        maxOutputTokens,
        simpleTask,
        geminiTier,
        geminiPurpose,
        apiKey,
        model: attempt.model,
      });
      const checked = options.normalizeZhTw === false ? { text: raw, fixedCount: 0 } : normalizeZhTw(raw);
      if ("rejectReason" in checked && checked.rejectReason) {
        console.error(`[ai] ${label} output rejected:`, checked.rejectReason);
        failures.push(`${label} ${checked.rejectReason}`);
        if (!options.forceProvider) recordProviderAttempt(attempt.provider, false, 0);
        continue;
      }
      if (checked.fixedCount > 0) {
        console.warn(`[ai] ${label} output: fixed ${checked.fixedCount} simplified/Japanese chars`);
      }
      recordProviderSuccess(healthKey(attempt));
      const ms = Date.now() - startedAt;
      if (!options.forceProvider) recordProviderAttempt(attempt.provider, true, ms);
      console.info(`[ai] answered by ${label} (${model}) in ${ms}ms`);
      return { answer: checked.text, usedAi: true, provider: attempt.provider, model };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[ai] ${label} call failed:`, message);
      recordProviderFailure(healthKey(attempt), err);
      if (!options.forceProvider) recordProviderAttempt(attempt.provider, false, 0);
      // 今日額度用完：這個「家＋模型＋金鑰」到重置時間前直接跳過（aiOrder.ts）。
      if (isDailyQuotaError(err)) void markQuotaExhausted(attempt).catch(() => {});
      failures.push(`${label} 呼叫失敗：${humanizeProviderError(message)}`);
    }
  }

  if (failures.length === 0) failures.push("這次請求太大，已設定的 AI 服務都接不住");
  return { answer: "", usedAi: false, failureReason: failures.join(" / ") };
}

/**
 * 熔斷鍵：只有一把金鑰時＝供應商 id（跟接入多金鑰前完全相同）；多把時每把各自熔斷，
 * 第 1 把撞 429 不會連帶讓第 2 把也被跳過。
 */
function healthKey(a: AiAttempt): string {
  return providerKeys(a.provider).length > 1 ? `${a.provider}#${a.keyIndex + 1}` : a.provider;
}

/**
 * 嘗試順序（AI 排序見 aiOrder.ts resolveAttempts：自訂或自動排序、已展開金鑰、已跳過今日額度用完）
 * 再依熔斷狀態調整：正在冷卻中的排到最後（全部都在冷卻時仍然照順序試，總比直接放棄好）。
 * 沒有自訂、沒有統計、每家一把金鑰時，結果跟原本的 buildProviderChain 逐項相同
 * （Gemini → NVIDIA → Groq → Claude，或環境變數 AI_PROVIDER_ORDER；單元測試 aiOrder.test.ts 有證明）。
 */
export function orderByHealth(list: AiAttempt[], now = Date.now()): AiAttempt[] {
  const healthy = list.filter((a) => !isProviderCoolingDown(healthKey(a), now));
  const cooling = list.filter((a) => isProviderCoolingDown(healthKey(a), now));
  return [...healthy, ...cooling];
}

/** 讀 AI 排序失敗（理論上不會：裡面都 fail open）時的保底：固定順序、每家全部金鑰。 */
function fallbackAttempts(): AiAttempt[] {
  return (["gemini", "nvidia", "groq", "anthropic"] as ProviderId[]).flatMap((provider) =>
    Array.from({ length: keySlots(provider) }, (_, keyIndex) => ({ provider, keyIndex }))
  );
}

/**
 * 這家要展開成幾次嘗試：環境變數有幾把金鑰就幾次；但「可不可用」以轉接層自己的 isConfigured() 為準——
 * 轉接層判斷可用、卻讀不到任何環境變數金鑰時（例如測試替換了轉接層、或轉接層改用別的方式取得金鑰），
 * 仍給一次嘗試（apiKey 不帶，由轉接層自己決定）。反過來，轉接層說不可用就 0 次。
 * 2026-12-22 回歸：原本只依環境變數金鑰數展開，忽略 isConfigured()，modelName.test.ts 的備援測試因此失敗。
 */
function keySlots(provider: ProviderId): number {
  if (!ADAPTERS[provider].isConfigured()) return 0;
  return Math.max(1, providerKeys(provider).length);
}

/**
 * The raw error from a failed provider call is useful in server logs (still
 * logged in full via console.error above) but not to an end user — an Opus
 * QA pass found the canned fallback answer showing the complete raw upstream
 * error, e.g. Gemini's full 429 JSON body ("You exceeded your current
 * quota, please check your plan and billing details..."). Common,
 * recognizable failure shapes get a short plain-language substitute instead;
 * anything else still gets shown (truncated) since some detail is better
 * than none when it's not a well-known "quota/rate limit" case.
 */
function humanizeProviderError(message: string): string {
  if (/HTTP 429|HTTP 413|rate.?limit|quota|too large/i.test(message)) return "AI 服務目前額度已用完，請稍後再試";
  if (/AbortError|operation was aborted|timed? ?out|逾時/i.test(message)) return "AI 回應逾時";
  if (/HTTP 5\d\d|overloaded/i.test(message)) return "AI 服務暫時忙碌中";
  return message.slice(0, 300);
}
