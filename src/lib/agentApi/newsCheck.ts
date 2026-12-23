/**
 * AI 代理寫入新聞時的「資料比對」規則（純函式、可測試；唯一來源）。
 *
 * 2026-12-22 使用者：「他會排程查詢新聞資料寫入資料庫，然後資料庫也要比對資料，做出判斷」。
 * 判斷一律由程式算（AI 品質原則：能程式算的不交給 AI）：代號存不存在、消息方向跟當下股價反應一不一致、
 * 是不是舊聞或時間錯誤。結果存在每筆新聞的 check 欄位，Muse 與開發者都能查。
 */

export const NEWS_SENTIMENTS = ["positive", "negative", "neutral"] as const;
export type NewsSentiment = (typeof NEWS_SENTIMENTS)[number];
export const NEWS_SENTIMENT_LABEL: Record<NewsSentiment, string> = { positive: "利多", negative: "利空", neutral: "中性" };

/** 一次 POST 最多幾筆新聞 */
export const NEWS_MAX_PER_POST = 30;
/** 消息方向與當日漲跌相反、且幅度超過這個百分比，就標「背離」 */
export const NEWS_DIVERGE_PCT = 3;
/** 發布超過這麼多小時算舊聞 */
export const NEWS_STALE_HOURS = 72;
/** 發布時間比現在晚超過這麼多分鐘，當作時間錯誤 */
export const NEWS_FUTURE_TOLERANCE_MIN = 60;

export interface NewsQuoteSnap {
  symbol: string;
  name: string;
  price: number;
  changePercent: number;
}

export type NewsVerdict = "一致" | "背離" | "無法比對" | "中性";

export interface NewsSymbolCheck {
  symbol: string;
  found: boolean;
  name?: string;
  price?: number;
  changePercent?: number;
  /** 這檔用的消息方向（有填 symbolSentiments 就用逐檔的，否則用整則的 sentiment）。 */
  sentiment?: NewsSentiment;
  verdict: NewsVerdict;
}

export interface NewsCheck {
  checkedAt: string;
  symbols: NewsSymbolCheck[];
  /** 需要人（或 AI）再看一次的原因；空陣列＝沒問題 */
  flags: string[];
  /** 整體判斷：有背離就是背離，其次無法比對，其次一致 */
  verdict: NewsVerdict;
}

export function symbolVerdict(sentiment: NewsSentiment, q: NewsQuoteSnap | null): NewsVerdict {
  if (!q || !Number.isFinite(q.changePercent)) return "無法比對";
  if (sentiment === "neutral") return "中性";
  if (sentiment === "positive" && q.changePercent <= -NEWS_DIVERGE_PCT) return "背離";
  if (sentiment === "negative" && q.changePercent >= NEWS_DIVERGE_PCT) return "背離";
  return "一致";
}

const fmtPct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;

export function checkNews(
  item: { sentiment: NewsSentiment; publishedAt: string; symbols: string[]; symbolSentiments?: Partial<Record<string, NewsSentiment>> },
  quotes: Map<string, NewsQuoteSnap | null>,
  now = new Date(),
): NewsCheck {
  const flags: string[] = [];
  const symbols: NewsSymbolCheck[] = item.symbols.map((sym) => {
    const q = quotes.get(sym) ?? null;
    // 2026-12-23 Muse 回報（FB592d7903…）：同一則新聞對不同股票可能一利多一利空（Intel 拿單＝NVDA 失單），可逐檔指定
    const sentiment = item.symbolSentiments?.[sym] ?? item.sentiment;
    const verdict = symbolVerdict(sentiment, q);
    if (!q) flags.push(`查無代號或暫時抓不到報價：${sym}`);
    else if (verdict === "背離") {
      flags.push(`${q.name}(${sym}) 消息${NEWS_SENTIMENT_LABEL[sentiment]}，但今天股價 ${fmtPct(q.changePercent)}（背離，可能已反映或消息有誤）`);
    }
    return q
      ? { symbol: sym, found: true, name: q.name, price: q.price, changePercent: q.changePercent, sentiment, verdict }
      : { symbol: sym, found: false, sentiment, verdict };
  });
  const pub = Date.parse(item.publishedAt);
  if (!Number.isFinite(pub)) flags.push("發布時間格式無法辨識");
  else {
    const ageH = (now.getTime() - pub) / 3_600_000;
    if (ageH > NEWS_STALE_HOURS) flags.push(`舊聞：發布已超過 ${Math.floor(ageH / 24)} 天，今天的股價反應不一定跟它有關`);
    if (ageH < -NEWS_FUTURE_TOLERANCE_MIN / 60) flags.push("發布時間比現在還晚，請確認時區（請用 ISO 8601 含時區，例如 2026-12-22T09:30:00+08:00）");
  }
  const vs = symbols.map((s) => s.verdict);
  const verdict: NewsVerdict = vs.includes("背離")
    ? "背離"
    : vs.length === 0 || vs.every((v) => v === "無法比對")
      ? "無法比對"
      : vs.every((v) => v === "中性" || v === "無法比對")
        ? "中性"
        : "一致";
  return { checkedAt: now.toISOString(), symbols, flags, verdict };
}
