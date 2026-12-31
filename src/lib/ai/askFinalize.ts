import { stripRatingTags } from "./siteRating";
import type { ChatTurn } from "@/lib/ai/types";
import { ensureRatingChangeExplained } from "./ratingChange";
import { ensureMarginSignalMentioned } from "./marginSignal";
import { ensureStockFactsMentioned } from "./stockFactsMention";
import { ensureChipsDateMentioned } from "./chipsDateMention";
import { answerCardIssues, ensureFuzzyConfirmation, looksTruncated, renderCardFallback, TRUNCATION_ISSUE_PREFIX } from "./decisionCard";
import { stripNameMarkersInText } from "./fuzzyName";
import { sanitizeLeakedMarkers } from "./askFallback";
import { findUngroundedPrices, guardAnswerNumbers, stripUngroundedPriceSentences, ungroundedPriceIssues, UNGROUNDED_PRICE_ISSUE_PREFIX } from "./numberGuard";
import { guardAvoidPriceAdvice, guardHeldAnswer, guardHoldingsCoverage } from "./ratingConsistencyGuard";

/**
 * AI 問答回答送出前的程式後處理、檢查、修補與重寫（2026-12-31 從 ask.ts 拆出，規則九第 6 點：組資料與回答檢查分開）。
 * 唯一入口仍是 postProcessAiAnswer／finalizeAiAnswer；ask.ts 轉出口，既有 import "./ask" 不用改。
 */
/**
 * AI 回答送出前的程式後處理（唯一入口；跨模型評測 scripts/eval/run.ts 也呼叫這一個，兩邊才不會漂移）：
 * 清內部標記 → 拿掉評等標籤 → 關鍵價位抄錯更正為程式值（numberGuard.ts）→ 先不要買的股票刪掉出場價／買進區間 →
 * 持有中的持有動作照程式字樣（guardHeldAnswer；兩者都在 ratingConsistencyGuard.ts）→ 評等變動沒交代就補程式說明（ratingChange.ts）→ 融資融券組合判讀沒講出就補程式說明（marginSignal.ts）。
 */
export function postProcessAiAnswer(answer: string, grounding: string): string {
  const guarded = guardAnswerNumbers(
    ensureFuzzyConfirmation(stripNameMarkersInText(stripRatingTags(sanitizeLeakedMarkers(answer))), grounding),
    grounding
  );
  if (guarded.fixes.length > 0) console.warn("[ask] 更正 AI 抄錯的價位：", JSON.stringify(guarded.fixes));
  const consistent = guardAvoidPriceAdvice(guarded.text, grounding);
  if (consistent.fixes.length > 0) console.warn("[ask] 刪掉先不要買股票的價位建議：", JSON.stringify(consistent.fixes));
  // 持有中：持有動作逐字照程式（不可把減碼升級成停損／全部賣出、不可混寫減碼或出場、虧損不可寫獲利已吐回）。
  const held = guardHeldAnswer(consistent.text, grounding);
  if (held.fixes.length > 0 || held.appended.length > 0)
    console.warn("[ask] 更正持有建議：", JSON.stringify({ fixes: held.fixes, appended: held.appended }));
  // 關注清單深度分析漏掉的股票補一行程式結論。
  const covered = guardHoldingsCoverage(held.text, grounding);
  if (covered.appended.length > 0) console.warn("[ask] 補漏掉的關注清單股票：", JSON.stringify(covered.appended));
  // 評等跟前一交易日不同、回答卻沒交代的，補上程式說明（ratingChange.ts）。
  const changed = ensureRatingChangeExplained(covered.text, grounding);
  if (changed.appended.length > 0) console.warn("[ask] 補評等變動說明：", JSON.stringify(changed.appended));
  // 融資融券組合判讀有訊號、回答提到該檔卻沒講出訊號名稱的，補上程式說明（marginSignal.ts）。
  const margin = ensureMarginSignalMentioned(changed.text, grounding);
  if (margin.appended.length > 0) console.warn("[ask] 補融資融券組合判讀：", JSON.stringify(margin.appended));
  // 每檔現價（即時報價）與本站把握程度（程式判定）：買賣判斷題／關注清單深度分析回答提到某檔卻沒講的，補程式寫好的字樣（stockFactsMention.ts）。
  const facts = ensureStockFactsMentioned(margin.text, grounding);
  if (facts.appended.length > 0) console.warn("[ask] 補現價／把握程度：", JSON.stringify(facts.appended));
  // 提到三大法人買賣超、資料卻不是今天的（盤中沒有官方當天資料），回答沒交代日期的補一句（chipsDateMention.ts）。
  const chipsDated = ensureChipsDateMentioned(facts.text, grounding);
  if (chipsDated.appended.length > 0) console.warn("[ask] 補法人資料日期說明：", JSON.stringify(chipsDated.appended));
  return chipsDated.text;
}

/** 重生的時間上限：正式站整個請求 60 秒，前面組資料與第一次回答已用掉大半。 */
export const REGENERATE_TIMEOUT_MS = 15_000;
/** 重生仍不合格、改用程式版回答時的模型標示。 */
export const PROGRAM_MODEL = { id: "site-program", name: "本站程式版（AI 回答未通過檢查）" };

/** 重生時附加的兩則對話（評測 run.ts 也用這個，兩邊一致）。 */
export function regenerateTurns(previous: string, issues: string[]): ChatTurn[] {
  return [
    { role: "assistant", content: previous },
    {
      role: "user",
      content: `【內部系統標記／非使用者可見文字，禁止原樣照抄輸出】你剛才的回答沒有通過檢查：${issues.join("；")}。請依同一份參考資料重寫完整回答（直接給新回答，不要道歉、不要提到這段檢查）。`,
    },
  ];
}

/** 截斷時退而求其次：只留到最後一個完整句子（留下的不到一半就不砍）。 */
function trimToLastSentence(answer: string): string {
  const m = answer.match(/^[\s\S]*[。！？!?]/);
  return m && m[0].length >= answer.length * 0.5 ? m[0] : answer;
}

export interface FinalizeResult {
  answer: string;
  /** ok＝通過（或無從補救）；regenerated＝重生後通過；program＝改用程式版；trimmed＝截斷只留完整句子 */
  outcome: "ok" | "regenerated" | "program" | "trimmed";
  issues: string[];
}

/**
 * 回答後處理＋檢查＋重生（唯一入口；評測 scripts/eval/run.ts 也呼叫這一個）：
 * postProcessAiAnswer → answerCardIssues（第一句與結論卡一致、建議買進不可寫等回檔、截斷）→
 * 不過就用同一個模型重生一次 → 仍不過：有結論卡用程式版回答，只有截斷就留到最後完整句子。
 */
export async function finalizeAiAnswer(input: {
  raw: string;
  grounding: string;
  regenerate?: (issues: string[]) => Promise<string | null>;
}): Promise<FinalizeResult> {
  const first = postProcessAiAnswer(input.raw, input.grounding);
  const issues = answerIssues(first, input.grounding);
  if (issues.length === 0) return { answer: first, outcome: "ok", issues };
  const retryRaw = input.regenerate ? await input.regenerate(issues).catch(() => null) : null;
  if (retryRaw) {
    const second = postProcessAiAnswer(retryRaw, input.grounding);
    const issues2 = answerIssues(second, input.grounding);
    if (issues2.length === 0) return { answer: second, outcome: "regenerated", issues };
    if (issues2.every(isRepairableIssue)) return { answer: repairAnswer(second, input.grounding, issues2), outcome: "trimmed", issues: issues2 };
  }
  if (issues.every(isRepairableIssue) && (looksTruncated(first) || issues.some(isUngroundedPriceIssue)))
    return { answer: repairAnswer(first, input.grounding, issues), outcome: "trimmed", issues };
  const program = renderCardFallback(input.grounding);
  if (program) return { answer: program, outcome: "program", issues };
  // 沒有結論卡可退：至少把沒有出處的價格句刪掉（不讓編的股價送到使用者面前）。
  return { answer: issues.some(isUngroundedPriceIssue) ? repairAnswer(first, input.grounding, issues) : first, outcome: "ok", issues };
}

/** 回答後檢查（唯一入口）：結論卡一致性（decisionCard.ts）＋股價／指數不可沒有出處（numberGuard.ts findUngroundedPrices）。 */
function answerIssues(answer: string, grounding: string): string[] {
  return [...answerCardIssues(answer, grounding), ...ungroundedPriceIssues(findUngroundedPrices(answer, grounding))];
}

/** 程式可以自行修補的問題：截斷（留到最後完整句子）、沒有出處的價格（刪句）。 */
function repairAnswer(answer: string, grounding: string, issues: string[]): string {
  let text = answer;
  if (issues.some(isUngroundedPriceIssue)) text = stripUngroundedPriceSentences(text, findUngroundedPrices(text, grounding));
  if (issues.some(isTruncationIssue) && looksTruncated(text)) text = trimToLastSentence(text);
  return text;
}

function isTruncationIssue(issue: string): boolean {
  return issue.startsWith(TRUNCATION_ISSUE_PREFIX);
}

function isUngroundedPriceIssue(issue: string): boolean {
  return issue.startsWith(UNGROUNDED_PRICE_ISSUE_PREFIX);
}

function isRepairableIssue(issue: string): boolean {
  return isTruncationIssue(issue) || isUngroundedPriceIssue(issue);
}
