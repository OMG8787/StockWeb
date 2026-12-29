import { getIndices, getQuote, getQuotesBatch } from "@/lib/data";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import {
  computePerformance,
  SIM_ADD_POSITION_PCT,
  SIM_BENCHMARK_ETF,
  SIM_LEVERAGED_ETF,
  SIM_INITIAL_CAPITAL,
  SIM_FIXED_FILL_TIME,
  SIM_LIMIT_LOCK_PCT,
  SIM_MAX_VOLUME_SHARE,
  SIM_MAX_POSITION_PCT,
  SIM_MAX_POSITIONS,
  SIM_MIN_TRADE_AMOUNT,
  SIM_NEW_POSITION_PCT,
  SIM_SLOTS,
  SIM_TICK_FILL,
  SIM_TICK_LABEL,
  sellFee,
  type SimPerformance,
} from "./rules";
import { buildBasis, buyReason, readBasisRecords, type SimHoldingBasis } from "./basis";
import { readSimStateCached, readSimTickCached, simStoreEnabled } from "./store";
import { consSummary, isConsProfile, SIM_PROFILES, type ConsParams, type SimProfileId } from "./profiles";
import { adoptCheck, consParamsOf, paramDiff, shadowStarted, type AdoptCheck } from "./proposal";
import type { SimAdoption, SimBase, SimNavPoint, SimPendingOrder, SimPremarketPlan, SimProposal, SimProposalRecord, SimReview, SimState, SimTickSummary, SimTrade } from "./types";
import { TW_BUY_COMMISSION_RATE, TW_SELL_COMMISSION_RATE, TW_SELL_TAX_RATE } from "@/lib/tradingCosts";

/** /api/sim-portfolio 的回應（首頁卡片與 /portfolio 頁共用）。 */
export interface SimHoldingView {
  symbol: string;
  name: string;
  shares: number;
  avgCost: number;
  price: number;
  changePercent: number | null;
  marketValue: number;
  /** 未實現損益（已扣假設賣出成本） */
  pnl: number;
  pnlPct: number;
  /** 占淨值比例（%） */
  weightPct: number;
  buyDay: string;
  stopPrice: number | null;
  label: string | null;
  /** 一句話買進理由（買進日、價格、當時評等與理由） */
  reason: string | null;
  /** 完整判斷依據（只有不帶 trades 參數時才附，見 basis.ts） */
  basis?: SimHoldingBasis;
}

export interface SimPortfolioView {
  /** 路線（2026-12-28 起：積極派＝原本的組合、保守派＝另一套規則） */
  profile: SimProfileId;
  profileLabel: string;
  profileSummary: string;
  /** 保守派才有：跟積極派不同的規則逐條說明（畫面「規則」區塊列出） */
  ruleNotes?: string[];
  /** 保守派才有：最近一次盤中時點的逐檔決策（積極派的決策紀錄在封存，見 basis.ts） */
  lastDecision?: SimState["lastDecision"];
  /** 保守派引擎（保守派、Muse 提案）才有：候選＝AI 建議清單前幾檔（跟著參數） */
  candidateCount?: number;
  /** Muse 提案才有：目前的提案、跟現行保守派的參數差異、採用條件、之前的提案 */
  proposal?: SimProposal;
  proposalDiff?: Array<{ key: string; label: string; from: number; to: number }>;
  adopt?: AdoptCheck;
  proposalHistory?: SimProposalRecord[];
  /** 保守派才有：採用 Muse 提案的紀錄（參數跟預設不同時，ruleNotes 已是採用後的數字） */
  adoptions?: SimAdoption[];
  enabled: boolean;
  started: boolean;
  startDay?: string;
  initialCapital: number;
  cash?: number;
  /** 對照組起點（0050 價格、加權指數、00631L 價格與起算日） */
  base?: SimBase;
  perf?: SimPerformance;
  holdings?: SimHoldingView[];
  trades?: SimTrade[];
  /** 盤後定價委託中（14:30 以收盤價成交） */
  pending?: SimPendingOrder[];
  nav?: SimNavPoint[];
  reviews?: SimReview[];
  lastRun?: { at: string; slot: string; day: string; note: string };
  /** 今天 08:30 的盤前名單（不成交；今天還沒產生就沒有這欄） */
  premarket?: SimPremarketPlan;
  /** 今天的連續檢查摘要（次數、最近一次時間與結果；今天還沒檢查就沒有這欄） */
  tick?: SimTickSummary;
  /** 規則常數（頁面誠實標示用，跟 rules.ts 同一份） */
  rules: {
    maxPositions: number;
    newPositionPct: number;
    maxPositionPct: number;
    addPositionPct: number;
    minTradeAmount: number;
    limitLockPct: number;
    maxVolumeSharePct: number;
    fixedFillTime: string;
    buyFeeRate: number;
    sellFeeRate: number;
    sellTaxRate: number;
    benchmark: string;
    /** 第二個對照：00631L（2 倍槓桿 ETF） */
    leveragedBenchmark: string;
    slots: Array<{ label: string; fill: string }>;
  };
  asOf: string;
}

/** 比例 → 百分比（去掉浮點尾數，例如 0.001425 → 0.1425）。 */
const asPct = (rate: number) => Math.round(rate * 100 * 1e6) / 1e6;

const RULES: SimPortfolioView["rules"] = {
  maxPositions: SIM_MAX_POSITIONS,
  newPositionPct: SIM_NEW_POSITION_PCT * 100,
  maxPositionPct: SIM_MAX_POSITION_PCT * 100,
  addPositionPct: SIM_ADD_POSITION_PCT * 100,
  minTradeAmount: SIM_MIN_TRADE_AMOUNT,
  limitLockPct: SIM_LIMIT_LOCK_PCT,
  maxVolumeSharePct: SIM_MAX_VOLUME_SHARE * 100,
  fixedFillTime: SIM_FIXED_FILL_TIME,
  buyFeeRate: asPct(TW_BUY_COMMISSION_RATE),
  sellFeeRate: asPct(TW_SELL_COMMISSION_RATE),
  sellTaxRate: asPct(TW_SELL_TAX_RATE),
  benchmark: SIM_BENCHMARK_ETF,
  leveragedBenchmark: SIM_LEVERAGED_ETF,
  slots: slotList(),
};

/** 時點說明（盤前 → 連續檢查 → 重點時點 → 結算；跟 rules.ts SIM_SLOTS／SIM_TICK_* 同一份來源）。`tickFill`、`settleFill` 給保守派引擎換說明。 */
function slotList(opts: { tickFill?: string; settleFill?: string } = {}): Array<{ label: string; fill: string }> {
  const fixed = SIM_SLOTS.filter((s) => s.kind !== "fixed-decide");
  return [
    ...fixed.filter((s) => s.kind === "premarket").map((s) => ({ label: s.label, fill: s.fill })),
    { label: SIM_TICK_LABEL, fill: opts.tickFill ?? SIM_TICK_FILL },
    ...fixed.filter((s) => s.kind === "continuous" || s.kind === "fixed-settle").map((s) => ({ label: s.label, fill: s.kind === "fixed-settle" && opts.settleFill ? opts.settleFill : s.fill })),
  ];
}

/** 保守派引擎的規則常數（保守派、Muse 提案；參數唯一來源 proposal.ts consParamsOf）。 */
function consRules(C: ConsParams, label: string): SimPortfolioView["rules"] {
  return {
  ...RULES,
  maxPositions: C.maxPositions,
  newPositionPct: C.newPositionPct * 100,
  maxPositionPct: C.maxPositionPct * 100,
  addPositionPct: C.addPositionPct * 100,
  minTradeAmount: C.minTradeAmount,
  slots: slotList({
    tickFill: "立即撮合：買用最佳賣價、賣用最佳買價；停損、獲利保護線、停利紀律與掛價買進即時執行（加碼只在重點時點）",
    settleFill: `只記收盤淨值（${label}沒有盤後委託）`,
  }),
  };
}

/** 保守派引擎跟積極派不同的規則（畫面逐條列出；數字跟著實際參數）。 */
function consNotes(C: ConsParams, label: string): string[] {
  return [
  `候選：AI 建議清單前 ${C.candidateCount} 檔（不套用「大盤跌破季線暫停」），排序改成接近一年高點優先；排除離一年高點跌超過 ${C.drop52wPct}%、近 ${C.instLookback} 日法人 ${C.instBuyDays} 天以上買超股價卻跌 ${C.instDivergeDropPct}% 以上的；加權 60 日報酬為負時只買把握程度高（連續 3 天建議買進）的。`,
  `買價：掛前一日低點，盤中每 30 分鐘檢查、碰到才買；開盤比前一日收盤跌 ${C.openDropPct}% 以上直接買；到 12:30 重點時點仍沒碰到就用當時價格買。`,
  `停損：買價 − ${C.atrMultiple} 倍 ATR${C.atrDays}（近 ${C.atrDays} 日平均真實波幅），買進後固定；停損賣出後 ${C.cooldownDays} 個交易日內不買回。`,
  `評等轉弱不賣；停利紀律：買進後最高賺 ${C.takeProfitPeakPct}% 以上又跌回成本以下，先賣一半（一次）。獲利保護線：最高賺 ${C.protectTriggerPct}% 以上後，跌破「成本＋最高獲利的 ${C.protectKeep * 100}%」全賣。`,
  `期限：持有 ${C.expiryDays} 個交易日；每週最後一個交易日仍在名單就從那時起再算 ${C.expiryDays} 天（一段最多 ${C.maxSegmentDays} 天）。到期仍在名單續抱；不在名單時，加權在 20 日均線之上最多再抱 ${C.graceDays} 天（期間跌破就賣），否則賣出。`,
  `大盤：前一日加權收盤低於 20 日均線不買新股、不加碼；60 日報酬低於 ${C.weakRet60Pct}% 且低於 250 日均線時，新部位只買 ${C.quarterFactor} 倍。`,
  `急跌避險：加權 20 日跌超過 ${-C.crashRet20Pct}% 時持股壓到 ${C.crashKeepPositions} 檔（先賣報酬最差的），賣出的錢買 ${C.inverseEtf}；3 日反彈 ${C.reboundPct}% 以上或 20 日報酬回到 ${C.crashRet20Pct}% 以上就賣掉。`,
  `急漲加碼：加權 20 日漲超過 ${C.surgeRet20Pct}%、站上 20 日均線且 20 日線不低於 60 日線時，閒置現金保留一檔新部位，其餘買 ${C.leverEtf}；條件消失或跌破 10 日均線就賣。避險與槓桿 ETF 不占 ${C.maxPositions} 檔名額，證交稅 0.1%。`,
  "08:30 盤前列出今日預計動作（不成交）；09:00～13:25 每 30 分鐘連續檢查：停損、保護線、停利紀律、掛價買進即時執行，當天第一次執行時跑每日規則（期限、急跌、急漲）；09:30、11:00、12:30 重點時點另外檢視加碼並留下逐檔決策；14:35 只記收盤淨值，不寫 AI 檢討。",
    ...(label === SIM_PROFILES.muse.label ? ["Muse 提案＝保守派同一套規則，只有上面的數字換成提案的參數；跟現行保守派不同的參數列在「提案內容」。"] : []),
  ];
}

/** Muse 提案頁的附加資料：提案、參數差異、採用條件（實盤用最後一個淨值點，不另外抓報價）、之前的提案。 */
async function museExtras(state: SimState | null): Promise<Pick<SimPortfolioView, "proposal" | "proposalDiff" | "adopt" | "proposalHistory">> {
  const consState = state?.proposal ? await readSimStateCached("conservative").catch(() => null) : null;
  return {
    ...(state?.proposal
      ? { proposal: state.proposal, proposalDiff: paramDiff(state.proposal.baseParams, state.proposal.params), adopt: adoptCheck(state, consState) }
      : {}),
    ...(state?.proposalHistory?.length ? { proposalHistory: state.proposalHistory } : {}),
  };
}

/** 讀狀態＋即時報價算出現在的淨值與損益（報價走既有快取；Redis 讀取每個執行個體 60 秒快取一次）。 */
export async function getSimPortfolioView(opts: { tradeLimit?: number; profile?: SimProfileId } = {}): Promise<SimPortfolioView> {
  const asOf = new Date().toISOString();
  const profile = opts.profile ?? "aggressive";
  const cons = isConsProfile(profile);
  const label = SIM_PROFILES[profile].label;
  const state = simStoreEnabled ? await readSimStateCached(profile) : null;
  const params = cons ? consParamsOf(state, profile) : null;
  const head = {
    profile,
    profileLabel: label,
    profileSummary: profile === "conservative" && params ? consSummary(params) : SIM_PROFILES[profile].summary,
    ...(params ? { ruleNotes: consNotes(params, label), candidateCount: params.candidateCount } : {}),
    ...(profile === "conservative" && state?.adoptions?.length ? { adoptions: state.adoptions } : {}),
    ...(profile === "muse" ? await museExtras(state) : {}),
  };
  const rules = params ? consRules(params, label) : RULES;
  if (!simStoreEnabled) return { ...head, enabled: false, started: false, initialCapital: SIM_INITIAL_CAPITAL, rules, asOf };
  // Muse 提案：提案剛送出、還沒到第一個盤中時點時算「尚未開始」（只回提案內容）
  if (!state || (profile === "muse" && !shadowStarted(state))) return { ...head, enabled: true, started: false, initialCapital: SIM_INITIAL_CAPITAL, rules, asOf };
  const symbols = [...state.holdings.map((h) => h.symbol), SIM_BENCHMARK_ETF, SIM_LEVERAGED_ETF];
  const [quotes, indices, tick] = await Promise.all([
    getQuotesBatch(symbols.map((symbol) => ({ market: "TW" as const, symbol }))).catch(() => symbols.map(() => null)),
    getIndices().catch(() => []),
    readSimTickCached(profile),
  ]);
  // 批次報價對個別股票可能回 null（全市場表缺那一檔）：改用單檔報價補，再不行才用上次執行的價格（不用成本價頂替）。
  await Promise.all(
    symbols.map(async (s, i) => {
      if (!quotes[i] || !(quotes[i]!.price > 0)) quotes[i] = await getQuote(s, "TW").catch(() => null);
    })
  );
  const prices = new Map<string, number>();
  const changes = new Map<string, number>();
  for (const h of state.holdings) if (h.lastPrice && h.lastPrice > 0) prices.set(h.symbol, h.lastPrice);
  symbols.forEach((s, i) => {
    const q = quotes[i];
    if (q && q.price > 0) {
      prices.set(s, q.price);
      changes.set(s, q.changePercent);
    }
  });
  const lastNav = state.nav[state.nav.length - 1];
  const etf = prices.get(SIM_BENCHMARK_ETF) ?? lastNav?.etf ?? null;
  const lev = prices.get(SIM_LEVERAGED_ETF) ?? lastNav?.lev ?? null;
  const index = indices.find((i) => i.symbol === "TAIEX")?.price ?? lastNav?.index ?? null;
  const perf = computePerformance(state, { prices: prices, etf, index, lev }, taipeiDayKey());
  // 完整頁才讀封存紀錄；讀不到時只少了依據，不影響其他數字
  const records =
    opts.tradeLimit === undefined && !cons
      ? await readBasisRecords(state.holdings, taipeiDayKey(), state.lastRun?.at ?? "").catch(() => null)
      : null;
  const holdings: SimHoldingView[] = state.holdings.map((h) => {
    const price = prices.get(h.symbol) ?? h.avgCost;
    const marketValue = Math.round(price * h.shares);
    const pnl = marketValue - sellFee(price, h.shares) - h.invested;
    return {
      symbol: h.symbol,
      name: h.name,
      shares: h.shares,
      avgCost: h.avgCost,
      price,
      changePercent: changes.get(h.symbol) ?? null,
      marketValue,
      pnl,
      pnlPct: h.invested > 0 ? Math.round((pnl / h.invested) * 10000) / 100 : 0,
      weightPct: perf.nav > 0 ? Math.round((marketValue / perf.nav) * 1000) / 10 : 0,
      buyDay: h.buyDay,
      stopPrice: h.stopPrice,
      label: h.lastLabel ?? null,
      reason: buyReason(h, state.trades),
      ...(records ? { basis: buildBasis(h, price, records.trades.length ? records.trades : state.trades, records.decisions) } : {}),
    };
  });
  holdings.sort((a, b) => b.marketValue - a.marketValue);
  return {
    ...head,
    ...(cons && state.lastDecision ? { lastDecision: state.lastDecision } : {}),
    enabled: true,
    started: true,
    startDay: state.startDay,
    initialCapital: state.initialCapital,
    cash: state.cash,
    base: state.base,
    perf,
    holdings,
    trades: state.trades.slice(0, opts.tradeLimit ?? state.trades.length),
    pending: (state.pending ?? []).filter((p) => p.day === taipeiDayKey()),
    nav: state.nav,
    reviews: state.reviews,
    lastRun: state.lastRun,
    ...(state.premarket?.day === taipeiDayKey() ? { premarket: state.premarket } : {}),
    ...(tick?.day === taipeiDayKey() ? { tick } : {}),
    rules,
    asOf,
  };
}
