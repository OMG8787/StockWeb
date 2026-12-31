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
  /** 這個價格屬於哪一個交易日（YYYY-MM-DD，台股報價有；沒有 tradeTime 時用它判斷消息是不是更晚才發布） */
  tradeDate?: string;
}

/** 這筆報價的交易日（YYYY-MM-DD，台北時間）：優先 tradeDate，其次由 tradeTime 換算。 */
function quoteDay(q: NewsQuoteSnap | null): string | null {
  if (!q) return null;
  if (q.tradeDate && /^\d{4}-\d{2}-\d{2}$/.test(q.tradeDate)) return q.tradeDate;
  const t = q.tradeTime ? Date.parse(q.tradeTime) : NaN;
  return Number.isFinite(t) ? taipeiDay(t) : null;
}

function taipeiDay(ms: number): string {
  return new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
}

/** 「12/24 單日」這種比對基準標籤（2026-12-26 FB6a2816：讓讀者知道比的是哪一天的漲跌）。 */
function dayLabel(q: NewsQuoteSnap | null): string {
  const d = quoteDay(q);
  return d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))} 單日` : "當日";
}

/**
 * 週報、月報這類「一段期間的彙整」消息：時間尺度跟單日漲跌不同，不拿來判背離。
 * 2026-12-26 Muse 回報 FB6a2816：半導體產業週報寫瑞昱「週漲 18.07%」標利多，卻被 12/24 單日 −3.04% 判成背離。
 */
export const NEWS_DIGEST_PATTERN = /週報|周報|週漲|週跌|周漲|周跌|本週|本周|上週|上周|一週|一周|週回顧|週線|月報|月回顧|月營收彙整|月度彙整/;

export function isDigestNews(item: { title?: string; tags?: string[] }): boolean {
  return NEWS_DIGEST_PATTERN.test([item.title ?? "", ...(item.tags ?? [])].join(" "));
}

/**
 * 消息在報價成交時間之後超過這麼久才發布＝今天的漲跌是消息公布「前」的反應，不能拿來判背離。
 * 2026-12-23 Muse 回報（FB178ddb…）：21:00 批次國安基金（19:39 公布）、川普晶片法案（18:02）、SpaceX 採購輝達（20:11）
 * 都比對到收盤價，被誤判背離。
 */
export const NEWS_AFTER_QUOTE_GRACE_MIN = 10;

/** 消息是不是在這筆報價之後才發布（是＝這次漲跌無法驗證這則消息）。 */
export function publishedAfterQuote(publishedAt: string, q: NewsQuoteSnap | null): boolean {
  if (!q) return false;
  const pub = Date.parse(publishedAt);
  if (!Number.isFinite(pub)) return false;
  const tt = q.tradeTime ? Date.parse(q.tradeTime) : NaN;
  if (Number.isFinite(tt)) return pub > tt + NEWS_AFTER_QUOTE_GRACE_MIN * 60_000;
  // 沒有成交時間（部分上游只給交易日）：消息發布日晚於報價的交易日，一樣算「之後才發布」。
  // 2026-12-26 FB6a2816：同一則週六週報，信驊有成交時間判「待驗證」、瑞昱沒有成交時間卻被判背離。
  const day = quoteDay(q);
  return day != null && taipeiDay(pub) > day;
}

/** check.flags 的兩種「沒有報價」前綴（篩選用 isNoQuoteFlag，不要各自比字串）。 */
export const NEWS_FLAG_BAD_FORMAT = "格式不支援";
export const NEWS_FLAG_NO_QUOTE = "暫時抓不到報價";
/** 舊資料的前綴是「查無代號或暫時抓不到報價」。 */
export function isNoQuoteFlag(flag: string): boolean {
  return flag.startsWith(NEWS_FLAG_BAD_FORMAT) || flag.startsWith(NEWS_FLAG_NO_QUOTE) || flag.startsWith("查無代號");
}

/** 各市場的 symbols 寫法（API 文件與 flags 共用）。 */
export const NEWS_SYMBOL_FORMAT_TEXT = "台股 4～6 碼代號（如 2330、00631L）、美股 ticker（如 NVDA）、港股 4 碼.HK（如 1347.HK；5 位寫法自動去前導零）、日股 4 碼.T（如 6857.T）、韓股 6 碼.KS／.KQ（如 005930.KS）、陸股 6 碼.SS／.SZ";

/** 代號寫法本身就抓不到報價時回原因，寫法沒問題回 null。knownTw＝台股清單查得到嗎（清單沒載入回 undefined）。 */
export function symbolFormatIssue(symbol: string, knownTw?: (s: string) => boolean | undefined): string | null {
  if (!/^[A-Z0-9^=.\-]{1,16}$/i.test(symbol)) return "含中文、空白或其他符號，查不到對應代號";
  const suffix: Record<string, RegExp> = { HK: /^\d{4,5}$/, T: /^\d{3}[0-9A-Z]$/, KS: /^\d{6}$/, KQ: /^\d{6}$/, SS: /^\d{6}$/, SZ: /^\d{6}$/ };
  const m = /^(.+)\.([A-Z]+)$/i.exec(symbol);
  if (m && suffix[m[2].toUpperCase()]) return suffix[m[2].toUpperCase()].test(m[1]) ? null : `.${m[2].toUpperCase()} 前面的位數不對`;
  if (/^\d+[A-Z]?$/i.test(symbol) && (!/^\d{4,6}[A-Z]?$/i.test(symbol) || knownTw?.(symbol) === false)) return "純數字代號只認台股清單內的代號；港股、日股、韓股要加 .HK／.T／.KS";
  return null;
}

/**
 * 獲利警告類消息（盈警、預虧、淨利大減）。2026-12-29 小奧回報 FB901fe1ed：三一國際（0631.HK）獲利警告淨利恐跌 85～98%，
 * 股價反漲 13.3%——利空常在先前公告（減值、停產）時已反映，警告本身成了利空出盡。這種背離要提示「可能已提前反映」並附時間軸。
 */
export const NEWS_EARNINGS_WARNING_PATTERN = /獲利警告|盈利警告|盈警|預虧|預計虧損|虧損擴大|轉虧|(淨利|獲利|盈利|純益|EPS).{0,10}(大跌|跌|減|下滑|衰退|腰斬)|profit warning/i;

export function isEarningsWarningNews(item: { title?: string; summary?: string; tags?: string[] }): boolean {
  return NEWS_EARNINGS_WARNING_PATTERN.test([item.title ?? "", item.summary ?? "", ...(item.tags ?? [])].join(" "));
}

/**
 * 未經證實的宣稱（勒索集團點名、傳聞、網傳）。2026-12-30 小奧回報 FB56dae：勒索集團點名台積電、日月光「無入侵證據」，
 * 日月光當天 +4.42%。這種背離多半是市場不採信，不代表消息寫錯；要跟一般背離分開標示，並附時間軸等公司證實或否認。
 */
export const NEWS_UNVERIFIED_CLAIM_PATTERN = /無(入侵)?證據|未經?證實|尚未證實|未獲證實|未經查證|傳聞|網傳|謠傳|謠言|勒索集團.{0,6}(點名|宣稱|聲稱)|unverified|unconfirmed|allegedly|rumou?r/i;

export function isUnverifiedClaimNews(item: { title?: string; summary?: string; tags?: string[] }): boolean {
  return NEWS_UNVERIFIED_CLAIM_PATTERN.test([item.title ?? "", item.summary ?? "", ...(item.tags ?? [])].join(" "));
}

/**
 * 處置／注意股公告（分盤撮合、列處置、列注意股）。2026-12-31 小奧回報 FB55435：台林、全景同列處置，台林反漲——處置只限制撮合頻率與
 * 交易方式，不代表基本面利空，題材或籌碼常壓過它。這種背離要跟一般背離分開，標「處置不必然下跌」，不暗示消息寫錯。
 */
export const NEWS_DISPOSAL_PATTERN = /處置股?|列入處置|分盤(交易|撮合)|\d+\s*分鐘撮合|注意股|列為注意|disposition stock/i;

export function isDisposalNews(item: { title?: string; summary?: string; tags?: string[] }): boolean {
  return NEWS_DISPOSAL_PATTERN.test([item.title ?? "", item.summary ?? "", ...(item.tags ?? [])].join(" "));
}

/**
 * 原物料價格消息（油價、原油、銅價、鋼價、天然氣、煤價、金價）。2026-12-31 小奧回報 FB1360e8：油價反彈 2.4% 標利多，台塑化(1326) 當日 −4.86%
 * 被判背離——同一個價格變動，對上游／售價受惠者是利多、對煉油石化等成本型個股可能是成本壓力，方向要逐檔看。這種背離要跟一般背離分開，
 * 提示「受惠與受害方向可能相反」並建議用 symbolSentiments 逐檔指定，不暗示消息寫錯。
 */
export const NEWS_COMMODITY_PATTERN = /油價|原油|布蘭特|布倫特|西德州|WTI|Brent|天然氣|LNG|煤價|銅價|鋁價|鎳價|鋼價|鐵礦砂|金價|銀價|原物料|crude|oil price/i;

export function isCommodityNews(item: { title?: string; summary?: string; tags?: string[] }): boolean {
  return NEWS_COMMODITY_PATTERN.test([item.title ?? "", item.summary ?? "", ...(item.tags ?? [])].join(" "));
}

const SUMMARY_UP = /^[^，。；,;]{0,10}?(漲|走強|勁揚|揚升|上攻|強攻|飆|拉抬|收紅|翻紅|攻上|漲停)/;
const SUMMARY_DOWN = /^[^，。；,;]{0,10}?(跌|走弱|重挫|下挫|疲軟|收黑|翻黑|跌停|拖累)/;
/**
 * 摘要明載這檔的走勢方向（名稱或代號後 10 個字內、同一個子句有「漲／走強…」或「跌／走弱…」）：up／down；沒寫或兩者都有回 null。
 * 2026-12-31 FB1360e8：台股封關盤中新聞整則標利空，摘要明寫大立光漲逾 4%、中華資安與環球晶走強，三檔被判背離——是整則只標一個方向的標記問題，不是消息錯。
 */
export function summaryDirectionFor(item: { title?: string; summary?: string }, symbol: string, name?: string): "up" | "down" | null {
  const text = `${item.title ?? ""}。${item.summary ?? ""}`;
  let up = false;
  let down = false;
  for (const key of [name, symbol].filter((k): k is string => !!k && k.length >= 2)) {
    let i = text.indexOf(key);
    while (i >= 0) {
      const after = text.slice(i + key.length).replace(/^[（(]?\d{4,6}[A-Z]?[）)]?/, "");
      if (SUMMARY_UP.test(after)) up = true;
      if (SUMMARY_DOWN.test(after)) down = true;
      i = text.indexOf(key, i + key.length);
    }
  }
  return up === down ? null : up ? "up" : "down";
}

/** 公告時間軸預設天數（GET /api/agent/news?symbol=…&timeline=天數）。 */
export const NEWS_TIMELINE_DAYS = 30;
export const NEWS_TIMELINE_MAX_DAYS = 90;
/** 公告時間軸的網址（flags 與 check.symbols[].timeline 共用，唯一來源）。 */
export function newsTimelinePath(symbol: string, days = NEWS_TIMELINE_DAYS): string {
  return `/api/agent/news?symbol=${encodeURIComponent(symbol)}&timeline=${days}`;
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
  /** 獲利警告但股價大漲＝可能利空已提前反映（2026-12-29 FB901fe1ed）；只在這種背離時出現。 */
  pricedIn?: true;
  /** 消息屬未經證實的宣稱、股價反向＝市場未買單（2026-12-30 FB56dae）；只在這種背離時出現。 */
  claimUnverified?: true;
  /** 處置／注意股公告、股價反向＝處置不必然下跌（2026-12-31 FB55435）；只在這種背離時出現。 */
  disposalMixed?: true;
  /** 原物料價格消息、股價反向＝受惠與受害方向可能相反（2026-12-31 FB1360e8）；只在這種背離時出現。 */
  commodityMixed?: true;
  /** 整則只標一個方向、摘要卻明載這檔反向走勢 → 不判背離（2026-12-31 FB1360e8）；只在沒用 symbolSentiments 指定這檔時出現。 */
  summaryOpposite?: true;
  /** 近 30 日公告時間軸的網址（pricedIn 或 claimUnverified 時附）。 */
  timeline?: string;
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
  const pct = `${dayLabel(q)} ${fmtPct(q.changePercent)}`;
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
  item: {
    sentiment: NewsSentiment;
    publishedAt: string;
    symbols: string[];
    symbolSentiments?: Partial<Record<string, NewsSentiment>>;
    title?: string;
    summary?: string;
    tags?: string[];
  },
  quotes: Map<string, NewsQuoteSnap | null>,
  now = new Date(),
  knownTw?: (s: string) => boolean | undefined,
): NewsCheck {
  const flags: string[] = [];
  const digest = isDigestNews(item);
  const warning = isEarningsWarningNews(item);
  const unverified = isUnverifiedClaimNews(item);
  const disposal = isDisposalNews(item);
  const commodity = isCommodityNews(item);
  if (digest) flags.push("彙整型消息（週報／月報）：時間尺度跟單日漲跌不同，不用單日漲跌判一致或背離；要驗證請比對同期間漲跌");
  // 同一則新聞、同一個交易日的代號一律套同一個「是否在成交之後才發布」判斷（FB6a2816：不能一檔待驗證、另一檔背離）
  const afterDays = new Set(item.symbols.map((sym) => quotes.get(sym) ?? null).filter((q) => publishedAfterQuote(item.publishedAt, q)).map((q) => quoteDay(q)));
  const symbols: NewsSymbolCheck[] = item.symbols.map((sym) => {
    const q = quotes.get(sym) ?? null;
    // 2026-12-23 Muse 回報（FB592d7903…）：同一則新聞對不同股票可能一利多一利空（Intel 拿單＝NVDA 失單），可逐檔指定
    const sentiment = item.symbolSentiments?.[sym] ?? item.sentiment;
    const after = publishedAfterQuote(item.publishedAt, q) || (q != null && afterDays.has(quoteDay(q)));
    const judged = digest
      ? { verdict: "無法比對" as const, reason: `彙整型消息（週報／月報），不拿 ${dayLabel(q)}漲跌比對` }
      : after
        ? { verdict: "無法比對" as const, reason: "消息在最近一次成交之後才發布，待下一個交易時段驗證" }
        : judgeSymbol(sentiment, q);
    // 沒有逐檔指定、摘要卻明寫這檔反向走勢（例如整則利空、摘要寫某檔漲逾 4%）：是標記問題，不判背離
    const dir = q && judged.verdict === "背離" && !item.symbolSentiments?.[sym] ? summaryDirectionFor(item, sym, q.name) : null;
    const summaryOpposite = !!q && ((dir === "up" && sentiment === "negative" && q.changePercent > 0) || (dir === "down" && sentiment === "positive" && q.changePercent < 0));
    const { verdict, reason } = summaryOpposite
      ? { verdict: "無法比對" as const, reason: `摘要明載這檔${dir === "up" ? "走強" : "走弱"}，跟整則標的方向相反，沒有用 symbolSentiments 逐檔指定，不判背離` }
      : judged;
    let pricedIn = false;
    let claimUnverified = false;
    let disposalMixed = false;
    let commodityMixed = false;
    if (!q) {
      const bad = symbolFormatIssue(sym, knownTw);
      flags.push(bad ? `${NEWS_FLAG_BAD_FORMAT}：${sym}（${bad}）` : `${NEWS_FLAG_NO_QUOTE}：${sym}（來源這次沒給報價；代號不存在也會這樣）`);
    }
    else if (digest) {
      // 已在上面加一則整體說明
    } else if (summaryOpposite) {
      flags.push(
        `標記方向不一致：${q.name}(${sym}) 摘要明載${dir === "up" ? "走強" : "走弱"}、${dayLabel(q)} ${fmtPct(q.changePercent)}，但整則標${NEWS_SENTIMENT_LABEL[sentiment]}。混合情緒的消息（同一則有漲有跌）請用 symbolSentiments 逐檔指定，這檔不判背離`,
      );
    } else if (after) flags.push(`${q.name}(${sym}) 消息在最近一次成交之後才發布，${dayLabel(q)} ${fmtPct(q.changePercent)} 是消息公布前的走勢，待下一個交易時段驗證`);
    else if (verdict === "背離" && sentiment === "negative" && warning && q.changePercent > 0) {
      pricedIn = true;
      flags.push(
        `獲利警告但股價大漲：${q.name}(${sym}) ${dayLabel(q)} ${fmtPct(q.changePercent)}（背離）。可能利空已提前反映（先前已公告減值、停產或預警，警告本身成了利空出盡），或市場看好切割虧損業務、同族群反彈帶動；請對照近 ${NEWS_TIMELINE_DAYS} 日公告時間軸 GET ${newsTimelinePath(sym)}`,
      );
    } else if (verdict === "背離" && unverified) {
      claimUnverified = true;
      flags.push(
        `宣稱未證實、市場未買單：${q.name}(${sym}) 消息${NEWS_SENTIMENT_LABEL[sentiment]}但 ${dayLabel(q)} ${fmtPct(q.changePercent)}（背離）。消息本身是未經證實的宣稱（無證據、傳聞），股價反向多半是市場不採信，不代表消息寫錯；公司若發公告證實或否認，會出現在近 ${NEWS_TIMELINE_DAYS} 日時間軸 GET ${newsTimelinePath(sym)}`,
      );
    } else if (verdict === "背離" && disposal) {
      disposalMixed = true;
      flags.push(
        `處置不必然下跌：${q.name}(${sym}) 消息${NEWS_SENTIMENT_LABEL[sentiment]}但 ${dayLabel(q)} ${fmtPct(q.changePercent)}（背離）。處置／注意只限制撮合頻率與交易方式、不代表基本面利空，題材或籌碼常壓過它，消息本身不一定有錯；同一則公告的各檔反應可能不同`,
      );
    } else if (verdict === "背離" && commodity) {
      commodityMixed = true;
      flags.push(
        `原物料價格消息、受惠與受害方向可能相反：${q.name}(${sym}) 消息${NEWS_SENTIMENT_LABEL[sentiment]}但 ${dayLabel(q)} ${fmtPct(q.changePercent)}（背離）。同一個價格變動對上游／售價受惠者是利多、對煉油石化、航空、塑化等成本型個股可能是成本壓力，且當天大盤走勢也會壓過；消息本身不一定有錯，這檔請用 symbolSentiments 逐檔指定方向`,
      );
    } else if (verdict === "背離") {
      flags.push(`${q.name}(${sym}) 消息${NEWS_SENTIMENT_LABEL[sentiment]}，但 ${dayLabel(q)} ${fmtPct(q.changePercent)}（背離，可能已反映或消息有誤）`);
    }
    const extra = pricedIn
      ? { pricedIn: true as const, timeline: newsTimelinePath(sym) }
      : claimUnverified
        ? { claimUnverified: true as const, timeline: newsTimelinePath(sym) }
        : disposalMixed
          ? { disposalMixed: true as const }
          : commodityMixed
            ? { commodityMixed: true as const }
            : summaryOpposite
              ? { summaryOpposite: true as const }
              : {};
    return q
      ? { symbol: sym, found: true, name: q.name, price: q.price, changePercent: q.changePercent, sentiment, verdict, reason, ...extra }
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
