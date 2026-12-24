import { cached } from "@/lib/data/cache";
import { getSectorRrg } from "@/lib/data/sectorIndices";
import { getTaiexBelowMa } from "@/lib/ai/learning/regimeData";
import { WEAK_MARKET_MA_DAYS, weakMarketPauseText } from "@/lib/ai/actionPicks";
import { getMarketDashboard } from "@/lib/indicators/market";
import { taipeiNow } from "@/lib/auth/accounts";
import { ASSETS } from "./assets";
import { typicalDailyMove } from "./calc";
import { buildCalendar, getReleaseDays, type CalendarItem } from "./calendar";
import { buildFundFlow, type FundFlow } from "./fundFlow";
import { buildLinkage, type LinkageResult } from "./linkage";
import { getGlobalMacro } from "./macro";
import { getGlobalHistories, getGlobalMarkets } from "./markets";
import { MACRO_UNAVAILABLE } from "./macroDefs";

/** 全球市場的組合入口：行事曆、連動判斷、資金流向（頁面與 API 都走這裡）。 */

export async function getGlobalCalendar(): Promise<{ today: string; items: CalendarItem[]; missing: string[]; unavailable: string[] }> {
  const [rel, macro] = await Promise.all([getReleaseDays(), getGlobalMacro()]);
  const now = taipeiNow();
  const today = now.slice(0, 10);
  return { today, items: buildCalendar(rel.releases, macro.items, today, now.slice(11, 16)), missing: rel.missing, unavailable: MACRO_UNAVAILABLE };
}

export async function getGlobalLinkage(): Promise<LinkageResult & { generatedAt: string }> {
  const [markets, hist, macro] = await Promise.all([getGlobalMarkets(), getGlobalHistories(), getGlobalMacro().catch(() => null)]);
  const typical = Object.fromEntries(ASSETS.filter((a) => hist[a.key]).map((a) => [a.key, typicalDailyMove(hist[a.key], a.isRate)]));
  return { generatedAt: markets.generatedAt, ...buildLinkage(markets.items, typical, macro?.items ?? []) };
}

const FUND_FLOW_TTL_MS = 5 * 60_000;

export function getFundFlow(): Promise<FundFlow> {
  return cached("global:fundflow:v1", FUND_FLOW_TTL_MS, async () => {
    const [dashboard, trend, rrg, global] = await Promise.all([
      getMarketDashboard(),
      getTaiexBelowMa(WEAK_MARKET_MA_DAYS).catch(() => null),
      getSectorRrg().catch(() => null),
      getGlobalMarkets().then((m) => m.items).catch(() => []),
    ]);
    return buildFundFlow({ dashboard, pause: weakMarketPauseText(trend), rrg, global });
  });
}
