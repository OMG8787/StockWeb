import { getQuote } from "@/lib/data/quote";
import { getChart } from "@/lib/data/chart";
import { getChipsRatios } from "@/lib/data/chipsRatios";
import { getTwChipsHistory, type TwChipsDay } from "@/lib/data/chipsHistory";
import { ensureTwUniverseWarm, findInUniverse } from "@/lib/data/universe";
import { detectMarket, normalizeSymbol, resolveTwExchange } from "@/lib/data/symbols";
import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import type { Candle, ChipsRatios, Market } from "@/lib/data/types";
import { getStockRating, type StockRatingResult } from "@/lib/ai/stockRating";
import { RATING_LABEL, ratingConfidence } from "@/lib/ai/siteRating";
import { readLearningSummary, type LearningSummary } from "@/lib/ai/learning/learningStore";
import {
  HOLDING_WEEK_CHANGE_FULL_SCALE_PP,
  INSTITUTIONAL_VOLUME_FULL_SCALE_PCT,
  MARGIN_DAY_CHANGE_FULL_SCALE_PCT,
  MARGIN_USE_SCORE_PER_PCT,
  REL_STRENGTH_FULL_SCALE_PP,
  SHORT_USE_SCORE_PER_PCT,
  averageScores,
  fmtNum,
  linearScore,
  makeGauge,
  recommendScore,
  round1,
  signed,
  stockMascot,
  taipeiStamp,
  usageScore,
} from "./score";
import type { Gauge, GaugeComponent, StockGauges } from "./types";

/**
 * 個股儀表（散戶指數、主力動向、融資／融券使用率、比較指數、推薦度）。唯一入口 getStockGauges()；
 * /api/indicators/stock/{symbol}、個股頁儀表都讀這一份。全部沿用既有資料函式：
 * 融資券＝getChipsRatios()、大戶／散戶／集中度＝majorHolders.ts 同一份集保 CSV、法人＝getTwChipsHistory()、
 * 日K＝getChart()、推薦度＝getStockRating()（本站評等唯一來源，這裡只換算分數）。
 */

const STOCK_TTL_MS = 10 * 60_000;
const STOCK_DEGRADED_TTL_MS = 60_000;
/** 日K（冷快取時櫃買 3 個月要逐月查）等單段資料最多等多久。 */
const PART_BUDGET_MS = 15_000;
/** 法人逐日回補先回傳部分結果的時間點（冷快取時 TWSE 逐日查表）。 */
const CHIPS_HISTORY_DEADLINE_MS = 6_000;
export const REL_STRENGTH_DAYS = [20, 60] as const;
/** 推薦度 summary 附的歷史勝率用哪個天期（本站評等紀錄的 20 個交易日結論獎勵）。 */
const WIN_RATE_HORIZON = "20";

function withBudget<T>(p: Promise<T>, fallback: T, ms = PART_BUDGET_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.catch(() => fallback),
    new Promise<T>((resolve) => (timer = setTimeout(() => resolve(fallback), ms))),
  ]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// 純函式（有測試）
// ---------------------------------------------------------------------------

const dailyOnly = (candles: Candle[]) => candles.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.time) && c.close > 0);

/** 基準在某日（含）以前最近一根的收盤。 */
function closeOnOrBefore(bench: Candle[], date: string): number | null {
  for (let i = bench.length - 1; i >= 0; i--) if (bench[i].time.slice(0, 10) <= date) return bench[i].close;
  return null;
}

/** 根數略少於 n＋1 時（3 個月日K常只有 60 根），至少要有 n 的這個比例才用現有根數計算，並回報實際天數。 */
export const REL_MIN_COVERAGE = 0.9;

/**
 * 近 n 個交易日（以個股日K為準）個股報酬與基準同期報酬（%）。根數不足 n×REL_MIN_COVERAGE＋1 或基準對不到日期回 null；
 * 根數略少時 days＝實際用到的交易日數。
 */
export function relativeReturn(
  stockCandles: Candle[],
  benchCandles: Candle[],
  n: number
): { stock: number; bench: number; diff: number; days: number } | null {
  const s = dailyOnly(stockCandles);
  const b = dailyOnly(benchCandles);
  const days = Math.min(n, s.length - 1);
  if (days < Math.ceil(n * REL_MIN_COVERAGE) || b.length === 0) return null;
  const end = s[s.length - 1];
  const start = s[s.length - 1 - days];
  const bEnd = closeOnOrBefore(b, end.time);
  const bStart = closeOnOrBefore(b, start.time);
  if (bEnd == null || bStart == null || bStart <= 0) return null;
  const stock = (end.close / start.close - 1) * 100;
  const bench = (bEnd / bStart - 1) * 100;
  return { stock: round1(stock), bench: round1(bench), diff: round1(stock - bench), days };
}

/** 法人占比至少要有幾成的日子有資料才算（冷快取時逐日回補常只先回最近幾天，2026-12-24 正式站 6488 的 5 日與 20 日因此算出同一個數字）。 */
export const INSTITUTIONAL_MIN_COVERAGE = 0.8;

/**
 * 近 n 日三大法人買賣超合計 ÷ 同期成交量 × 100（%）。只算法人資料有抓到、且日K有成交量的日子；
 * 有資料的日子少於 n×INSTITUTIONAL_MIN_COVERAGE 回 null。days 與 candles 都是舊到新。
 */
export function institutionalVolumeRatio(days: TwChipsDay[], candles: Candle[], n: number): number | null {
  const vol = new Map(dailyOnly(candles).map((c) => [c.time, c.volume]));
  let net = 0, volume = 0, used = 0;
  for (const d of days.slice(-n)) {
    const v = vol.get(d.date);
    if (d.foreignNet == null || !v) continue;
    net += d.foreignNet + (d.trustNet ?? 0) + (d.dealerNet ?? 0);
    volume += v;
    used++;
  }
  return used >= Math.ceil(n * INSTITUTIONAL_MIN_COVERAGE) && volume > 0 ? Math.round((net / volume) * 10000) / 100 : null;
}

/** 融資餘額較前一日增減（%）；查不到回 null。 */
export function marginDayChangePct(r: ChipsRatios | null): number | null {
  const m = r?.margin;
  if (!m || m.balanceChange == null) return null;
  const prev = m.balance - m.balanceChange;
  return prev > 0 ? Math.round((m.balanceChange / prev) * 10000) / 100 : null;
}

const weekDelta = (now: number | undefined, prev: number | undefined) =>
  now != null && prev != null ? Math.round((now - prev) * 100) / 100 : null;

export function stockRetailGauge(r: ChipsRatios | null): Gauge {
  const mh = r?.majorHolders;
  const retail = mh?.retailPercent;
  const dRetail = weekDelta(retail, mh?.prevRetailPercent);
  const mChg = marginDayChangePct(r);
  const components: GaugeComponent[] = [
    { label: "散戶持股比例（50 張以下）", score: retail != null ? round1(retail) : null, text: retail != null ? `${retail.toFixed(2)}%（${mh!.date}）` : "資料暫缺" },
    {
      label: "散戶持股週變化",
      score: dRetail != null ? linearScore(dRetail, HOLDING_WEEK_CHANGE_FULL_SCALE_PP) : null,
      text: dRetail != null ? `${signed(dRetail, 2)} 個百分點` : retail != null ? "上一週資料累積中" : "資料暫缺",
    },
    {
      label: "融資餘額日增減",
      score: mChg != null ? linearScore(mChg, MARGIN_DAY_CHANGE_FULL_SCALE_PCT) : null,
      text: mChg != null ? `${signed(mChg, 2)}%（${signed(r!.margin!.balanceChange!)} 張）` : "資料暫缺",
    },
  ];
  const score = averageScores(components);
  const g = makeGauge({
    key: "retail",
    label: "散戶指數",
    score,
    summary:
      score == null
        ? "資料暫缺"
        : `${score > 60 ? "散戶積極（持股多或增加中）" : score < 40 ? "散戶較少參與" : "散戶參與度普通"}；散戶增加、大戶減少時常是籌碼變亂的警訊（反向參考）`,
    asOf: mh?.date ?? r?.margin?.date ?? null,
    frequency: "每週",
    source: "集保結算所股權分散表、證交所／櫃買融資餘額",
    components,
  });
  if (retail != null) g.raw = { value: retail, unit: "%", text: `散戶持股 ${retail.toFixed(2)}%` };
  if (dRetail != null) g.change = { value: dRetail, text: `較上週 ${signed(dRetail, 2)} 個百分點` };
  return g;
}

export function stockMainForceGauge(r: ChipsRatios | null, ratio5: number | null, ratio20: number | null, chipsDate: string | null): Gauge {
  const mh = r?.majorHolders;
  const dMajor = weekDelta(mh?.holdingPercent, mh?.prevHoldingPercent);
  const conc = mh?.concentrationPercent;
  const dConc = weekDelta(conc, mh?.prevConcentrationPercent);
  const mChg = marginDayChangePct(r);
  const components: GaugeComponent[] = [
    {
      label: "近 5 日三大法人買賣超占成交量",
      score: ratio5 != null ? linearScore(ratio5, INSTITUTIONAL_VOLUME_FULL_SCALE_PCT) : null,
      text: ratio5 != null ? `${signed(ratio5, 2)}%` : "資料暫缺",
    },
    {
      label: "近 20 日三大法人買賣超占成交量",
      score: ratio20 != null ? linearScore(ratio20, INSTITUTIONAL_VOLUME_FULL_SCALE_PCT) : null,
      text: ratio20 != null ? `${signed(ratio20, 2)}%` : "資料暫缺",
    },
    {
      label: "千張大戶持股週變化",
      score: dMajor != null ? linearScore(dMajor, HOLDING_WEEK_CHANGE_FULL_SCALE_PP) : null,
      text: mh ? (dMajor != null ? `${mh.holdingPercent.toFixed(2)}%（${signed(dMajor, 2)} 個百分點）` : `${mh.holdingPercent.toFixed(2)}%（上一週累積中）`) : "資料暫缺",
    },
    {
      label: "籌碼集中度週變化（400 張以上持股）",
      score: dConc != null ? linearScore(dConc, HOLDING_WEEK_CHANGE_FULL_SCALE_PP) : null,
      text: conc != null ? (dConc != null ? `${conc.toFixed(2)}%（${signed(dConc, 2)} 個百分點）` : `${conc.toFixed(2)}%（上一週累積中）`) : "資料暫缺",
    },
    {
      label: "融資增減（反向：融資增加＝籌碼分散）",
      score: mChg != null ? linearScore(-mChg, MARGIN_DAY_CHANGE_FULL_SCALE_PCT) : null,
      text: mChg != null ? `${signed(mChg, 2)}%` : "資料暫缺",
    },
  ];
  const score = averageScores(components);
  return makeGauge({
    key: "mainForce",
    label: "主力動向",
    score,
    summary:
      score == null
        ? "資料暫缺"
        : `${score > 60 ? "法人與大戶偏買，籌碼集中" : score < 40 ? "法人與大戶偏賣，籌碼分散" : "法人與大戶動向不明顯"}（三大法人＋集保大戶＋融資推估；不是券商分點資料）`,
    asOf: chipsDate ?? mh?.date ?? null,
    frequency: "每日",
    source: "證交所／櫃買三大法人、集保結算所、融資餘額",
    components,
  });
}

export function stockMarginGauges(r: ChipsRatios | null): Gauge[] {
  const m = r?.margin;
  const s = r?.short;
  const marginUse = makeGauge({
    key: "marginUse",
    label: "融資使用率",
    score: m ? usageScore(m.utilizationPercent, MARGIN_USE_SCORE_PER_PCT) : null,
    summary: m ? `融資餘額 ${fmtNum(m.balance)} 張；使用率越高代表散戶槓桿越重，下跌時容易有斷頭賣壓` : "資料暫缺",
    asOf: m?.date ?? null,
    frequency: "每日",
    source: "證交所／櫃買融資融券",
  });
  if (m) {
    marginUse.raw = { value: m.utilizationPercent, unit: "%", text: `${m.utilizationPercent.toFixed(2)}%` };
    if (m.prevUtilizationPercent != null) {
      const d = Math.round((m.utilizationPercent - m.prevUtilizationPercent) * 100) / 100;
      marginUse.change = { value: d, text: `較前一交易日 ${signed(d, 2)} 個百分點` };
    }
  }
  const shortToMargin = m && s && m.balance > 0 ? Math.round((s.balance / m.balance) * 10000) / 100 : null;
  const shortUse = makeGauge({
    key: "shortUse",
    label: "融券使用率",
    score: s ? usageScore(s.utilizationPercent, SHORT_USE_SCORE_PER_PCT) : null,
    summary: s
      ? `融券餘額 ${fmtNum(s.balance)} 張${shortToMargin != null ? `、券資比 ${shortToMargin.toFixed(2)}%` : ""}；券資比高＝放空多，可能有軋空行情`
      : "資料暫缺",
    asOf: s?.date ?? null,
    frequency: "每日",
    source: "證交所／櫃買融資融券",
  });
  if (s) {
    shortUse.raw = { value: s.utilizationPercent, unit: "%", text: `${s.utilizationPercent.toFixed(2)}%` };
    if (s.prevUtilizationPercent != null) {
      const d = Math.round((s.utilizationPercent - s.prevUtilizationPercent) * 100) / 100;
      shortUse.change = { value: d, text: `較前一交易日 ${signed(d, 2)} 個百分點` };
    }
  }
  return [marginUse, shortUse];
}

export function relStrengthGauge(
  stock: Candle[],
  bench: Candle[],
  benchName: string,
  extra?: { candles: Candle[]; name: string } | null
): Gauge {
  const components: GaugeComponent[] = REL_STRENGTH_DAYS.map((n) => {
    const r = relativeReturn(stock, bench, n);
    return {
      label: `近 ${n} 日相對${benchName}`,
      score: r ? linearScore(r.diff, REL_STRENGTH_FULL_SCALE_PP) : null,
      text: r
        ? `個股 ${signed(r.stock, 1)}%、${benchName} ${signed(r.bench, 1)}%（差 ${signed(r.diff, 1)} 個百分點${r.days < n ? `；實際 ${r.days} 個交易日` : ""}）`
        : "資料暫缺",
    };
  });
  const score = averageScores(components);
  // 分數是各天期平均；短中期方向相反時要講清楚，否則「比大盤弱」配「近 20 日 +10」會像自相矛盾（12/24 6488）
  const diffs = REL_STRENGTH_DAYS.map((n) => relativeReturn(stock, bench, n)?.diff ?? null);
  const mixed = diffs.some((d) => d != null && d > 0) && diffs.some((d) => d != null && d < 0);
  const horizonText = mixed
    ? `；短中期方向不同：${REL_STRENGTH_DAYS.map((n, i) => (diffs[i] == null ? null : `近 ${n} 日 ${signed(diffs[i]!, 1)}`)).filter(Boolean).join("、")} 個百分點`
    : "";
  const vsExtra = extra ? relativeReturn(stock, extra.candles, REL_STRENGTH_DAYS[0]) : null;
  const r20 = relativeReturn(stock, bench, REL_STRENGTH_DAYS[0]);
  const last = dailyOnly(stock).at(-1);
  const g = makeGauge({
    key: "relStrength",
    label: "比較指數",
    score,
    summary:
      score == null
        ? "資料暫缺"
        : `${score > 60 ? `比${benchName}強` : score < 40 ? `比${benchName}弱` : `跟${benchName}差不多`}（${REL_STRENGTH_DAYS.join("／")} 日平均，50＝跟大盤一樣）${horizonText}${
            vsExtra ? `；近 ${REL_STRENGTH_DAYS[0]} 日相對 ${extra!.name} ${signed(vsExtra.diff, 1)} 個百分點` : ""
          }`,
    asOf: last?.time ?? null,
    frequency: "每日",
    source: "本站計算（日K）",
    components,
  });
  if (r20) g.raw = { value: r20.diff, unit: "個百分點", text: `近 ${REL_STRENGTH_DAYS[0]} 日 ${signed(r20.diff, 1)} 個百分點` };
  return g;
}

export function recommendGauge(rating: StockRatingResult | null, summary: LearningSummary | null): Gauge {
  if (!rating) {
    return makeGauge({ key: "recommend", label: "推薦度", score: null, summary: "本站評等暫時無法產生（核心資料暫缺）", asOf: null, frequency: "每日", source: "本站綜合評等" });
  }
  const r = rating.rating;
  const conf = ratingConfidence(r);
  const score = recommendScore({ code: r.code, confidence: conf?.level ?? null, supportCount: r.supportCount, againstCount: r.againstCount });
  const stat = summary?.byCode.find((s) => s.code === r.code && s.h === WIN_RATE_HORIZON);
  const winText =
    stat && !stat.insufficient && stat.winRate != null ? `；本站「${RATING_LABEL[r.code]}」過去 ${WIN_RATE_HORIZON} 個交易日勝率 ${stat.winRate}%（${stat.n} 筆，非保證）` : "";
  return makeGauge({
    key: "recommend",
    label: "推薦度",
    score,
    summary: `本站評等：${RATING_LABEL[r.code]}${conf ? `（把握程度${conf.level}）` : ""}${winText}`,
    asOf: taipeiStamp(new Date(rating.computedAt)),
    frequency: "每日",
    source: "本站綜合評等",
  });
}

// ---------------------------------------------------------------------------
// 組裝
// ---------------------------------------------------------------------------

/**
 * 儀表只需要報價的名稱／市場／板別。即時報價暫時抓不到時（2026-12-24 正式站實測上市報價曾整段 503），
 * 改用官方股票清單補名稱與板別，籌碼／日K類儀表照算（推薦度由 getStockRating 自己決定，報價缺就是暫缺）；
 * 清單也查不到才回 null。
 */
async function resolveIdentity(symbol: string, market: Market): Promise<{ symbol: string; name: string; market: Market; board?: string } | null> {
  const quote = await getQuote(symbol, market).catch(() => null);
  if (quote) return { symbol: quote.symbol, name: quote.name, market: quote.market, board: quote.board };
  if (market === "TW") await withBudget(ensureTwUniverseWarm(), undefined, 3000);
  const entry = findInUniverse(symbol, market);
  if (!entry) return null;
  return { symbol: entry.symbol, name: entry.name, market, board: entry.exchange === "Emerging" ? "emerging" : undefined };
}

async function loadStockGauges(symbol: string, market: Market): Promise<StockGauges | null> {
  const quote = await resolveIdentity(symbol, market);
  if (!quote) return null;
  const isTw = quote.market === "TW";
  const benchSymbol = isTw ? "^TWII" : "^GSPC";
  const benchName = isTw ? "加權指數" : "S&P 500";

  const chartP = withBudget(getChart(quote.symbol, "3m", quote.market), null);
  const [chart, bench, etf0050, ratios, rating, learning] = await Promise.all([
    chartP,
    withBudget(getChart(benchSymbol, "3m", "US"), null),
    isTw && quote.symbol !== "0050" ? withBudget(getChart("0050", "3m", "TW"), null) : Promise.resolve(null),
    isTw ? withBudget(getChipsRatios(quote.symbol, "TW"), null) : Promise.resolve(null),
    // 推薦度只來自本站評等唯一入口（不帶 source：不寫評等紀錄）。
    withBudget(getStockRating(quote.symbol, quote.market), null, 15_000),
    withBudget(readLearningSummary(), null, 3000),
  ]);

  let ratio5: number | null = null, ratio20: number | null = null, chipsDate: string | null = null;
  if (isTw && quote.board !== "emerging" && chart?.candles.length) {
    await withBudget(ensureTwUniverseWarm(), undefined, 3000);
    const ex = resolveTwExchange(quote.symbol);
    const exchange = ex === "TWSE" ? "TWSE" : ex === "TPEx" ? "TPEX" : undefined;
    if (exchange) {
      const dates = dailyOnly(chart.candles).map((c) => c.time);
      const days = await withBudget(getTwChipsHistory(quote.symbol, exchange, dates, CHIPS_HISTORY_DEADLINE_MS), [] as TwChipsDay[]);
      ratio5 = institutionalVolumeRatio(days, chart.candles, 5);
      ratio20 = institutionalVolumeRatio(days, chart.candles, 20);
      chipsDate = [...days].reverse().find((d) => d.foreignNet != null)?.date ?? null;
    }
  }

  const gauges: Gauge[] = [];
  if (isTw) {
    gauges.push(stockRetailGauge(ratios), stockMainForceGauge(ratios, ratio5, ratio20, chipsDate), ...stockMarginGauges(ratios));
  }
  const rel = relStrengthGauge(chart?.candles ?? [], bench?.candles ?? [], benchName, etf0050 ? { candles: etf0050.candles, name: "0050" } : null);
  // 美股只放算得出來的：比較指數算不出來就不放。
  if (isTw || rel.score != null) gauges.push(rel);
  const rec = recommendGauge(rating, learning);
  if (isTw || rec.score != null) gauges.push(rec);

  return {
    symbol: quote.symbol,
    name: quote.name,
    market: quote.market === "US" ? "US" : "TW",
    generatedAt: new Date().toISOString(),
    gauges,
    mascot: stockMascot(rec.score, rel.score),
  };
}

/**
 * 部分資料暫缺也算降級（只快取 60 秒）：有儀表整個暫缺（例如日K冷快取逾時→比較指數、推薦度都沒有），
 * 或台股的近 5 日法人占比算不出來。2026-12-24 正式站實測：6488 第一次日K逾時，暫缺結果被當正常結果快取 10 分鐘。
 */
export function isDegradedStockGauges(g: StockGauges | null): boolean {
  if (!g) return true;
  if (g.gauges.some((x) => x.score == null)) return true;
  // 台股主力動向的前兩項（近 5／20 日法人占比）算不出來＝法人逐日資料還在回補，短快取讓下一次補齊。
  const mainForce = g.gauges.find((x) => x.key === "mainForce");
  return !!mainForce && (mainForce.components?.[0]?.score == null || mainForce.components?.[1]?.score == null);
}

/** 個股儀表（唯一入口）；查不到報價回 null。10 分鐘快取（抓不到或部分暫缺只快取 60 秒）。 */
export async function getStockGauges(symbolInput: string, marketHint?: Market): Promise<StockGauges | null> {
  const symbol = normalizeSymbol(symbolInput);
  const market = marketHint ?? detectMarket(symbol);
  return cachedWithDegradedPredicate<StockGauges | null>(
    // v3：法人占比資料不足 8 成改暫缺（v2 會把只回補到幾天的 5 日數字當成 20 日）；v2：部分暫缺改短快取
    `indicators:stock:v3:${market}:${symbol}`,
    STOCK_TTL_MS,
    STOCK_DEGRADED_TTL_MS,
    isDegradedStockGauges,
    () => loadStockGauges(symbol, market)
  );
}
