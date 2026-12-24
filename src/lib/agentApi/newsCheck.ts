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
  /** 這個價格的成交時間（ISO；上游沒給就沒有） */
  tradeTime?: string;
}

/**
 * 消息在報價成交時間之後超過這麼久才發布＝今天的漲跌是消息公布「前」的反應，不能拿來判背離。
 * 2026-12-23 Muse 回報（FB178ddb…）：21:00 批次國安基金（19:39 公布）、川普晶片法案（18:02）、SpaceX 採購輝達（20:11）
 * 都比對到收盤價，被誤判背離。
 */
export const NEWS_AFTER_QUOTE_GRACE_MIN = 10;

/** 消息是不是在這筆報價之後才發布（是＝這次漲跌無法驗證這則消息）。 */
export function publishedAfterQuote(publishedAt: string, q: NewsQuoteSnap | null): boolean {
  if (!q?.tradeTime) return false;
  const pub = Date.parse(publishedAt);
  const tt = Date.parse(q.tradeTime);
  return Number.isFinite(pub) && Number.isFinite(tt) && pub > tt + NEWS_AFTER_QUOTE_GRACE_MIN * 60_000;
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
  /** 為什麼這樣判（一句話；2026-12-24 起每檔都有） */
  reason?: string;
}

export interface NewsCheck {
  checkedAt: string;
  symbols: NewsSymbolCheck[];
  /** 需要人（或 AI）再看一次的原因；空陣列＝沒問題 */
  flags: string[];
  /** 整體判斷：有背離就是背離，其次無法比對，其次一致 */
  verdict: NewsVerdict;
}

const fmtPct = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;

/**
 * 單檔判定與理由。只有股價真的往消息方向走才算「一致」；反向但不到 NEWS_DIVERGE_PCT 可能只是當天雜訊，
 * 判「無法比對」（2026-12-24 Muse 回報 FB2010e650…：利空的 6505 當天 +2.13% 被判成「一致」）。
 */
export function judgeSymbol(sentiment: NewsSentiment, q: NewsQuoteSnap | null): { verdict: NewsVerdict; reason: string } {
  if (!q || !Number.isFinite(q.changePercent)) return { verdict: "無法比對", reason: "抓不到這檔的報價" };
  const pct = fmtPct(q.changePercent);
  if (sentiment === "neutral") return { verdict: "中性", reason: "消息標為中性，不比對漲跌方向" };
  const toward = sentiment === "positive" ? q.changePercent : -q.changePercent;
  const what = `消息${NEWS_SENTIMENT_LABEL[sentiment]}、股價 ${pct}`;
  if (toward > 0) return { verdict: "一致", reason: `${what}，方向相同` };
  if (toward <= -NEWS_DIVERGE_PCT) return { verdict: "背離", reason: `${what}，方向相反且達 ${NEWS_DIVERGE_PCT}%` };
  if (toward === 0) return { verdict: "無法比對", reason: `${what}（平盤），看不出反應` };
  return { verdict: "無法比對", reason: `${what}，方向相反但不到 ${NEWS_DIVERGE_PCT}%，可能只是當天波動；若這則消息對這檔的影響方向不同（例如油價下跌對塑化同時有成本與售價兩面），請用 symbolSentiments 逐檔指定` };
}

export function symbolVerdict(sentiment: NewsSentiment, q: NewsQuoteSnap | null): NewsVerdict {
  return judgeSymbol(sentiment, q).verdict;
}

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
    const after = publishedAfterQuote(item.publishedAt, q);
    const { verdict, reason } = after
      ? { verdict: "無法比對" as const, reason: "消息在最近一次成交之後才發布，待下一個交易時段驗證" }
      : judgeSymbol(sentiment, q);
    if (!q) flags.push(`查無代號或暫時抓不到報價：${sym}`);
    else if (after) flags.push(`${q.name}(${sym}) 消息在最近一次成交之後才發布，今天的 ${fmtPct(q.changePercent)} 是消息公布前的走勢，待下一個交易時段驗證`);
    else if (verdict === "背離") {
      flags.push(`${q.name}(${sym}) 消息${NEWS_SENTIMENT_LABEL[sentiment]}，但今天股價 ${fmtPct(q.changePercent)}（背離，可能已反映或消息有誤）`);
    }
    return q
      ? { symbol: sym, found: true, name: q.name, price: q.price, changePercent: q.changePercent, sentiment, verdict, reason }
      : { symbol: sym, found: false, sentiment, verdict, reason };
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
