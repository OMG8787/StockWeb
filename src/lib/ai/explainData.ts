import { getChart, getChips, getChipsRatios, getEarnings } from "@/lib/data";
import type { Market } from "@/lib/data";
import { weakMarketPauseText, WEAK_MARKET_MA_DAYS } from "./actionPicks";
import { buildExplanation, type Explanation } from "./explain";
import { readLearningSummary, readSimilarTable } from "./learning/learningStore";
import { getTaiexBelowMa } from "./learning/regimeData";
import { describeSimilarCases, lookupSimilar, SIMILAR_CASES_TITLE } from "./learning/similar";
import { getStockRating } from "./stockRating";

/** 「為什麼這樣判斷」的資料讀取：評等、學習彙總、大盤條件都讀既有快取；補充資料抓不到就留空，不影響結論。查不到股票回 null。 */
export async function getExplanation(symbol: string, market?: Market): Promise<Explanation | null> {
  const rating = await getStockRating(symbol, market);
  if (!rating) return null;
  const tw = rating.market === "TW";
  const nil = () => null;
  const [summary, table, trend, chart, chips, ratios, earnings] = await Promise.all([
    tw ? readLearningSummary().catch(nil) : null,
    tw ? readSimilarTable().catch(() => ({})) : {},
    tw ? getTaiexBelowMa(WEAK_MARKET_MA_DAYS).catch(nil) : null,
    getChart(rating.symbol, "3m", rating.market).catch(nil),
    getChips(rating.symbol, rating.market).catch(nil),
    getChipsRatios(rating.symbol, rating.market).catch(nil),
    getEarnings(rating.symbol, rating.market).catch(nil),
  ]);
  return buildExplanation({
    rating,
    byCode: summary?.byCode ?? null,
    similar: tw ? describeSimilarCases(lookupSimilar(rating.features, rating.regime, table))?.replace(SIMILAR_CASES_TITLE, "") ?? null : null,
    marketPause: weakMarketPauseText(trend),
    dates: {
      技術面: chart?.candles.at(-1)?.time.slice(0, 10),
      籌碼面: chips?.date,
      持股結構面: ratios?.majorHolders?.date ?? ratios?.foreign?.date,
      財報面: earnings?.monthlyRevenuePeriod,
    },
  });
}
