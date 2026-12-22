import { corroborate, type CorroborationCandidate } from "@/lib/agentApi/newsCorroborate";
import { NEWS_PLATFORM_LABEL, type NewsView } from "@/lib/agentApi/newsStore";

/**
 * AI 參考資料：Muse 寫入的新聞與社群貼文（系統開關 museNewsInAi 打開才附，見 grounding/stock.ts）。
 * 來源等級與「是否有佐證」全部由程式標好（佐證用這次抓到的官方／媒體新聞現場重算，newsCorroborate.ts），
 * AI 只負責解說；提示詞規則 RULE_SOCIAL_UNVERIFIED 只在有這個區塊時組入（askSystemCompose.ts）。
 * 新聞不進評等分數。
 */

export const MUSE_NEWS_TITLE = "【Muse 寫入的新聞與社群貼文】";
export const MUSE_NEWS_MAX = 5;

function md(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 8 * 3_600_000);
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** 純函式（有測試）：組區塊文字；沒有項目回空字串。 */
export function describeAgentNews(items: NewsView[], candidates: CorroborationCandidate[], exclude: string[] = [], now = new Date()): string {
  if (items.length === 0) return "";
  const lines = items.slice(0, MUSE_NEWS_MAX).map((n) => {
    const date = md(n.publishedAt);
    let tag: string;
    if (n.channel === "social") {
      const c = corroborate(n, candidates, { exclude, now });
      const platform = n.platform ? NEWS_PLATFORM_LABEL[n.platform] : "社群";
      tag = c.status === "已有佐證" ? `社群・${platform}・已有佐證（${c.matches[0].source ?? "媒體"}：${c.matches[0].title}）` : `社群・${platform}・未經證實`;
    } else {
      tag = `Muse 整理的新聞・${n.source || "來源未註明"}`;
    }
    const summary = n.summary ? `｜${n.summary.slice(0, 120)}` : "";
    return `- ${date ? `[${date}] ` : ""}（${tag}）${n.title}${summary}`;
  });
  return `${MUSE_NEWS_TITLE}（程式已標好來源等級：官方＞媒體＞社群；「未經證實」的社群消息不是事實，也不影響本站評等）\n${lines.join("\n")}`;
}
