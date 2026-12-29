import type { ConsParams } from "./profiles";
/**
 * AI 模擬投資組合的資料型別（Redis `sim-portfolio:v1:state` 一個 JSON，見 store.ts）。
 * 規則常數與純邏輯在 rules.ts，I/O 在 run.ts／store.ts／view.ts。
 */

import type { SimRatingSnapshot } from "./archive";
import type { ConsState } from "./rulesConservative";

/**
 * 連續檢查的 tick 代號（2026-12-29 起；09:00～13:25 每 10 分鐘一個，例如 "0910"、"1320"），規則見 rules.ts simTickAt。
 * 0930／1100／1230 剛好也是 tick 的格子，跟重點時點同一個代號（同一格只做一次）。
 */
export type SimTickId = `${"09" | "10" | "11" | "12" | "13"}${"0" | "1" | "2" | "3" | "4" | "5"}0`;

/**
 * 0830＝盤前名單（不成交）；0930／1100／1230＝重點時點；1435＝結算與檢討；其餘 tick 代號＝連續檢查（SimTickId）。
 * 1300／1335 是 2026-10-12 以前的舊時點（舊交易紀錄還會有）。
 */
export type SimSlotId = "0830" | "0930" | "1100" | "1230" | "1300" | "1335" | "1435" | SimTickId;

/**
 * 盤前名單（08:30～08:59，2026-12-29 使用者：「交易時間改為0830開始就要推薦股票了」）：用今日名單與持股算出「今日預計動作」，
 * 不成交（09:00 才開盤；參考價＝前一日收盤）。存在 state.premarket，一天寫一次。
 */
export interface SimPremarketPlan {
  day: string;
  at: string;
  note: string;
  /** 預計買進（參考價、股數、金額；實際以開盤後即時價成交，可能不同） */
  buys: Array<{ symbol: string; name: string; shares: number; price: number; amount: number; why: string }>;
  /** 預計賣出（例如前一日收盤已跌破出場價；開盤後即時確認） */
  sells: Array<{ symbol: string; name: string; shares: number; price: number; why: string }>;
  /** 其他候選與不買的原因 */
  candidates: Array<{ symbol: string; name: string; why: string }>;
  /** 持股與出場價（盤中跌破就賣） */
  holdings: Array<{ symbol: string; name: string; shares: number; stopPrice: number | null; why: string }>;
}

/**
 * 連續檢查摘要（另存一個小 key，store.ts readSimTick／writeSimTick）：非重點 tick 沒有交易時只更新這份，不寫整份 state。
 * `last`＝今天最後做過的 tick 格子（"HHM0"），同一格只做一次。
 */
export interface SimTickSummary {
  day: string;
  last: string;
  /** 今天做過的連續檢查次數（不含重點時點） */
  count: number;
  /** 今天連續檢查成交（含未成交）筆數 */
  trades: number;
  lastAt: string;
  note: string;
  /** 今天判定為非交易日（之後的 tick 直接略過） */
  holiday?: boolean;
}

export interface SimHolding {
  symbol: string;
  name: string;
  shares: number;
  /** 平均成本（每股，不含手續費） */
  avgCost: number;
  /** 實際投入金額（成交金額＋買進手續費，加碼時累加；部分賣出時依比例扣除） */
  invested: number;
  /** 第一次買進的台北日期（停利檢查用的日K起點、「當天買的不當天賣」） */
  buyDay: string;
  buyAt: string;
  /** 第一次買進當下的加權指數（平倉時算同期大盤報酬；抓不到是 null） */
  buyIndex: number | null;
  /** 上一次檢視時 computeHoldingStop 給的持有中出場價；下一次檢視現價 ≤ 它就出場 */
  stopPrice: number | null;
  /** 已依「建議減碼」賣過一半（之後再減碼不重複賣，等出場或停損） */
  reduced?: boolean;
  /** 最近一次加碼的台北日期（同一天不重複加碼） */
  lastAddDay?: string;
  /** 最近一次檢視的評等字樣（持有中） */
  lastLabel?: string;
  /** 最近一次執行時用的價格（頁面抓不到即時報價時退回這個，不用成本價頂替） */
  lastPrice?: number;
}

export type SimSide = "buy" | "sell";

export interface SimTrade {
  at: string;
  day: string;
  slot: SimSlotId;
  symbol: string;
  name: string;
  side: SimSide;
  shares: number;
  price: number;
  /** 成交金額（價×股數，四捨五入到元） */
  amount: number;
  /** 手續費＋（賣出時）證交稅，逐項無條件捨去到元 */
  fee: number;
  /** 當時評等字樣（買進＝未持有結論；賣出＝持有中結論） */
  ratingLabel: string;
  /** 一句由程式組的理由（評等行／出場原因） */
  reason: string;
  /** 成交（預設）或未成交（漲停鎖死、跌停鎖死、成交量不足…；不影響現金與持股） */
  status?: "filled" | "rejected";
  /** 未成交原因 */
  rejectReason?: string;
  /** 成交價依據（最佳賣價／最佳買價／盤後定價收盤價…、部分成交說明） */
  basis?: string;
  /** 賣出才有：這次賣出部分的已實現損益（元，已扣買賣成本） */
  realized?: number;
  /** 賣出才有：這次賣出部分的報酬率（%，已扣成本） */
  realizedPct?: number;
  /** 賣出才有：同期加權指數報酬（%） */
  indexPct?: number | null;
  /** 賣出才有：獎勵＝報酬 − 同期大盤（learning/reward.ts tradeReward） */
  reward?: number | null;
}

export interface SimNavPoint {
  day: string;
  /** 淨值（現金＋持股市值，持股以當時價格計、未扣假設賣出成本） */
  nav: number;
  cash: number;
  /** 0050 收盤／當時價（對照用） */
  etf: number | null;
  /** 00631L（元大台灣50正2，2 倍槓桿）收盤／當時價（對照用；2026-10-07 起才有，舊點沒有這欄） */
  lev?: number | null;
  /** 加權指數 */
  index: number | null;
}

export interface SimReview {
  day: string;
  at: string;
  text: string;
  /** 撰寫模型（好讀名稱）；AI 失敗時是程式版 */
  model: string | null;
  usedAi: boolean;
}

export interface SimStats {
  /** 已平倉（含部分賣出）筆數 */
  closedTrades: number;
  /** 其中已實現損益 > 0 的筆數 */
  wins: number;
  realized: number;
  fees: number;
  buys: number;
  sells: number;
  /** 已平倉筆數中有獎勵（指數抓得到）的累計獎勵與筆數 */
  rewardSum: number;
  rewardCount: number;
}

/**
 * 對照組起點。00631L 是 2026-10-07 才加的對照：舊資料沒有 lev，從「第一次抓得到 00631L 價格」那一次起算，
 * 起算日記在 levFromDay（頁面會註明，跟加權指數／0050 不是同一天起算）。
 */
export interface SimBase {
  etf: number | null;
  index: number | null;
  lev?: number | null;
  levFromDay?: string;
}

export interface SimState {
  version: 1;
  startDay: string;
  startAt: string;
  initialCapital: number;
  cash: number;
  holdings: SimHolding[];
  /** 新到舊，最多 SIM_MAX_TRADES 筆（統計另外累計在 stats，不受截斷影響） */
  trades: SimTrade[];
  /** 舊到新，每個台北日期一筆（同一天後面的執行覆寫） */
  nav: SimNavPoint[];
  /** 新到舊，最多 SIM_MAX_REVIEWS 筆 */
  reviews: SimReview[];
  stats: SimStats;
  /** 對照組起點：開始那次的 0050 價格與加權指數；00631L 見 SimBase */
  base: SimBase;
  /** 已執行過的時點 `{日期}:{時點}`（只留最近幾筆，冪等用） */
  doneSlots: string[];
  /** 盤後定價委託中（13:35 那輪下單、14:30 收盤價成交，14:35 那輪結算）；沒有就是空陣列或沒有這欄 */
  pending?: SimPendingOrder[];
  /** 封存（archive.ts）上線前的舊交易已補進封存 */
  archiveBackfilled?: boolean;
  /** 最近一次執行 */
  lastRun?: { at: string; slot: SimSlotId; day: string; note: string };
  /** 今天（或最近一個交易日）的盤前名單 */
  premarket?: SimPremarketPlan;
  /** 保守派專用狀態（期限、最高價、冷卻、急跌避險；積極派沒有這欄） */
  cons?: ConsState;
  /** 保守派：最近一次的逐檔決策（積極派的決策紀錄在 archive.ts 封存；保守派為省 Redis 只留最近一次） */
  lastDecision?: { at: string; slot: SimSlotId; notes: string[]; candidates: Array<{ symbol: string; name: string; why: string }>; holdings: Array<{ symbol: string; name: string; why: string }> };
  /** 保守派：管理員採用 Muse 提案後的參數調整（跟 profiles.ts CONSERVATIVE 不同的部分；沒有＝預設） */
  consParams?: Partial<ConsParams>;
  /** 保守派：採用紀錄（新到舊，最多 SIM_PROPOSAL_HISTORY_KEEP 筆） */
  adoptions?: SimAdoption[];
  /** Muse 提案：目前這份提案（影子組合照它的參數跑） */
  proposal?: SimProposal;
  /** Muse 提案：之前的提案與結果（新到舊，最多 SIM_PROPOSAL_HISTORY_KEEP 筆） */
  proposalHistory?: SimProposalRecord[];
}

/** 提案人（API 金鑰所屬帳號） */
export interface SimProposalActor {
  uid: string;
  account: string;
  name: string;
}

/** 提案回測結果（scripts/backtest/simProposal.ts 跑完寫回；每段都是「提案 vs 現行保守派」） */
export interface SimProposalBacktest {
  at: string;
  /** 例如 "樣本內 2023-01～2026-09"、"樣本外 2022～2024"、"近期 2026-09～" */
  periods: Array<{ label: string; proposalPct: number; currentPct: number; proposalMddPct: number; currentMddPct: number }>;
  /** 提案在所有區段報酬都 ≥ 現行、且最大回撤沒有變差超過 2 個百分點 */
  beatsCurrent: boolean;
  note?: string;
}

export interface SimProposal {
  id: string;
  at: string;
  by: SimProposalActor;
  /** 跟保守派預設不同的參數（validateConsOverrides 正規化過） */
  params: Partial<ConsParams>;
  /** 提案理由（Muse 寫） */
  reason: string;
  /** 提案當下保守派實際用的參數調整（比較基準；採用過別的提案時不是空的） */
  baseParams: Partial<ConsParams>;
  backtest?: SimProposalBacktest;
}

export interface SimProposalRecord extends SimProposal {
  endedAt: string;
  /** 被下一份提案取代、或被採用 */
  endReason: "replaced" | "adopted";
  startDay: string;
  /** 影子組合在這段期間的報酬 %，與同期保守派報酬 %（讀不到為 null） */
  returnPct: number | null;
  consReturnPct: number | null;
}

export interface SimAdoption {
  at: string;
  by: string;
  proposalId: string;
  params: Partial<ConsParams>;
  prevParams: Partial<ConsParams>;
}

/** 盤後定價委託（13:30～14:30 下單、14:30 以收盤價撮合）。 */
export interface SimPendingOrder {
  day: string;
  decidedAt: string;
  slot: SimSlotId;
  symbol: string;
  name: string;
  side: SimSide;
  shares: number;
  /** 下單當下參考價（收盤價；實際成交價以 14:30 結算為準） */
  refPrice: number;
  ratingLabel: string;
  reason: string;
  reduce?: boolean;
  add?: boolean;
  /** 下單當下的評等快照（結算成交後一起封存，見 archive.ts） */
  rating?: SimRatingSnapshot | null;
}
