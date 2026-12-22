import type { NewsItem } from "../news";

/**
 * 多來源新聞的統一格式（2026-12-22 使用者：「網路資料不只有現有的，應該多去開發搜尋」）。
 * 跟既有 NewsItem 相容（title／source／pubDate／link），只多帶來源代號與權威等級，既有呼叫端照常可用。
 */

/** 權威等級：官方（交易所公告）＞媒體（新聞網站）＞社群（Muse 寫入的社群貼文等）。 */
export type NewsAuthority = "official" | "media" | "social";
export const AUTHORITY_RANK: Record<NewsAuthority, number> = { official: 3, media: 2, social: 1 };
export const AUTHORITY_LABEL: Record<NewsAuthority, string> = { official: "官方", media: "媒體", social: "社群" };

export type NewsSourceId = "google-news" | "cnyes" | "yahoo-tw" | "finnhub" | "official-announcement" | "muse";

export interface SourcedNews extends NewsItem {
  sourceId: NewsSourceId;
  authority: NewsAuthority;
  /** 來源本身標出的相關代號（鉅亨網 market[].code 等）；沒有就不填。 */
  symbols?: string[];
}

/** 一個來源的轉接：回傳統一格式；失敗可以丟錯，由 aggregate 層吞掉。 */
export interface NewsSourceAdapter {
  id: NewsSourceId;
  authority: NewsAuthority;
  load: () => Promise<NewsItem[] | SourcedNews[]>;
}
