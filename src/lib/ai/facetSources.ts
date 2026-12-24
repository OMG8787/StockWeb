/** 各面向判斷用的資料從哪來（跟 actionScoring.ts 實際讀的來源一致）；模擬持股依據與「為什麼這樣判斷」共用。 */
export const FACET_SOURCES: Record<string, string> = {
  技術面: "日K（證交所／櫃買、Yahoo 股市）算出的均線、KD、MACD、RSI、量能",
  籌碼面: "證交所 T86／櫃買三大法人買賣超（收盤後公布，盤中用前一交易日）",
  基本面: "證交所／櫃買本益比、股價淨值比、殖利率",
  財報面: "公開資訊觀測站月營收與每股盈餘",
  持股結構面: "集保戶股權分散表（大戶持股比例，每週公布）",
};

/** 消息面不在模擬持股的快照裡，只有「為什麼這樣判斷」會用到 */
const NEWS_SOURCE = "公開資訊觀測站重大訊息";

/** 面向名稱帶括號說明（例如「基本面（估值）」），用開頭比對 */
export function facetSource(name: string): string | null {
  if (name.startsWith("消息面")) return NEWS_SOURCE;
  const k = Object.keys(FACET_SOURCES).find((x) => name.startsWith(x));
  return k ? FACET_SOURCES[k] : null;
}
