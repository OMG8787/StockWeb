import type { NewsFeedItem } from "@/lib/ai/newsfeed";

/** 新聞來源標示（新聞牆與個股頁新聞共用）：來源、平台、Muse 社群貼文的佐證狀態。 */
export default function OriginBadges({ origin }: { origin: NonNullable<NewsFeedItem["origin"]> }) {
  const pill = "ml-1.5 inline-flex cursor-default select-none items-center rounded-full px-1.5 py-0.5 align-middle text-[11px]";
  return (
    <>
      <span className={`${pill} bg-(--page-plane) text-(--text-secondary)`}>{origin.label === "Muse 寫入" ? "🤖 Muse 寫入" : origin.label}</span>
      {origin.platform && <span className={`${pill} bg-(--page-plane) text-(--text-secondary)`}>{origin.platform}</span>}
      {origin.status && (
        <span
          className={`${pill} ${origin.status === "已有佐證" ? "bg-(--accent-soft) text-(--text-primary)" : "border border-(--price-up) text-(--price-up)"}`}
          title={origin.status === "已有佐證" ? "同一檔 72 小時內有官方或媒體新聞報導相近事件" : "社群消息，目前沒有官方或媒體新聞佐證，請勿當成事實"}
        >
          {origin.status === "已有佐證" ? "✅ 已有佐證" : "⚠️ 社群／未經證實"}
        </span>
      )}
    </>
  );
}
