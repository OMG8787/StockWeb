import { getChart } from "@/lib/data/chart";
import { getQuotesBatch } from "@/lib/data/quoteBatch";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { summarizeSim, type SimSummary } from "@/lib/strategy/accountCompare";
import { BENCH_SYMBOL, benchRangeFor, benchStartDay } from "@/lib/strategy/benchNav";
import { AI_STRATEGY_ID, AI_STRATEGY_NAME } from "@/lib/strategy/history";
import { listSimHistories, listSims, listStrategies } from "@/lib/strategy/store";
import { SIM_PROFILE_IDS, SIM_PROFILES, type SimProfileId } from "./profiles";
import { adoptCheck, returnSince, type AdoptCheck } from "./proposal";
import { readSimStateCached } from "./store";
import { getSimPortfolioView } from "./view";

/**
 * 四方比較（2026-12-28 使用者選的「影子組合＋回測後採用」：看板並列積極派／保守派／Muse 提案／Muse 自己的倉）。
 * 三個 AI 模擬組合用 getSimPortfolioView（跟各自頁面同一個算法）；Muse 自己的倉用策略庫的 summarizeSim（跟合併判斷頁同一個算法）。
 * 「影子起跑以來」把三個組合放在同一段期間比（影子組合起跑日之前最後一個淨值點當起點），才公平。
 */

export interface CompareLane {
  profile: SimProfileId;
  label: string;
  started: boolean;
  startDay: string | null;
  nav: number | null;
  totalReturnPct: number | null;
  vsEtfPct: number | null;
  maxDrawdownPct: number | null;
  winRatePct: number | null;
  holdings: number;
  /** 影子組合起跑以來的報酬（同一段期間比較） */
  sinceShadowPct: number | null;
}

export interface SimCompare {
  asOf: string;
  lanes: CompareLane[];
  /** 影子組合起跑日（沒有提案或還沒起跑＝null） */
  shadowStartDay: string | null;
  adopt: AdoptCheck;
  /** Muse 自己的策略模擬倉（提案人帳號；沒有提案時用最近一份提案的提案人） */
  museOwn: { account: string; name: string; sims: SimSummary[] } | null;
}

export async function getSimCompare(): Promise<SimCompare> {
  const asOf = new Date().toISOString();
  const [views, cons, muse] = await Promise.all([
    Promise.all(SIM_PROFILE_IDS.map((profile) => getSimPortfolioView({ profile, tradeLimit: 1 }))),
    readSimStateCached("conservative"),
    readSimStateCached("muse"),
  ]);
  const shadowStartDay = muse?.proposal && muse.nav.length > 0 ? muse.startDay : null;
  const states = { aggressive: await readSimStateCached("aggressive"), conservative: cons, muse };
  const lanes: CompareLane[] = views.map((v) => {
    const st = states[v.profile];
    return {
      profile: v.profile,
      label: SIM_PROFILES[v.profile].label,
      started: v.started,
      startDay: v.startDay ?? null,
      nav: v.perf?.nav ?? null,
      totalReturnPct: v.perf?.totalReturnPct ?? null,
      vsEtfPct: v.perf?.vsEtfPct ?? null,
      maxDrawdownPct: v.perf?.maxDrawdownPct ?? null,
      winRatePct: v.perf?.winRatePct ?? null,
      holdings: v.holdings?.length ?? 0,
      sinceShadowPct: shadowStartDay && st && v.perf ? returnSince(st.nav, st.initialCapital, shadowStartDay, v.perf.nav) : null,
    };
  });
  const navOf = (p: SimProfileId) => lanes.find((l) => l.profile === p)?.nav ?? null;
  const owner = muse?.proposal?.by ?? muse?.proposalHistory?.[0]?.by ?? null;
  return {
    asOf,
    lanes,
    shadowStartDay,
    adopt: adoptCheck(muse, cons, { muse: navOf("muse"), cons: navOf("conservative") }),
    museOwn: owner ? await museOwnSims(owner).catch(() => null) : null,
  };
}

async function museOwnSims(owner: { uid: string; account: string; name: string }): Promise<SimCompare["museOwn"]> {
  const [sims, strategies, histories] = await Promise.all([listSims(owner.uid), listStrategies(owner.uid), listSimHistories([owner.uid])]);
  if (sims.length === 0) return { account: owner.account, name: owner.name, sims: [] };
  const first = sims
    .flatMap((s) => {
      const day = histories.get(s.id)?.nav[0]?.day;
      return day ? [benchStartDay(s.createdAt, day)] : [];
    })
    .sort()[0];
  const held = [...new Map(sims.flatMap((s) => s.positions).map((p) => [`${p.market}:${p.symbol}`, { market: p.market, symbol: p.symbol }])).entries()];
  const [chart, quotes] = await Promise.all([
    first ? getChart(BENCH_SYMBOL, benchRangeFor(first, taipeiDayKey())).catch(() => null) : null,
    held.length ? getQuotesBatch(held.map(([, r]) => r)).catch(() => []) : [],
  ]);
  const prices = new Map(held.flatMap(([k], i): Array<[string, number]> => (quotes[i]?.price ? [[k, quotes[i].price]] : [])));
  const nameOf = (id: string) => (id === AI_STRATEGY_ID ? AI_STRATEGY_NAME : strategies.find((s) => s.id === id)?.name ?? "沒有選策略（手動下單）");
  return {
    account: owner.account,
    name: owner.name,
    sims: sims.map((s) => summarizeSim(s, histories.get(s.id) ?? { trades: [], nav: [] }, chart?.candles ?? [], nameOf(s.strategyId), prices)),
  };
}
