/**
 * AI 模擬投資組合的「路線」設定檔（純資料，無邏輯）。
 *
 * 2026-12-28 使用者：「根據剛剛雙方回測數據結果，我希望有不同路線1積極派2.保守派 然後可以看積極、保守派AI各自買甚麼」。
 * - 積極派＝原本的 AI 模擬組合（規則在 rules.ts、執行在 run.ts，歷史沿用 sim-portfolio:v1:state，完全不改）。
 * - 保守派＝另一套規則（rulesConservative.ts＋runConservative.ts，獨立 Redis key），取自對方〈建議卡與 AI 模擬組合：完整運作規則〉
 *   的整套近似（回測 docs/backtest/2026-12-sim-rules-diff.md 的 ALL：多頭少賺、最大回撤約砍半，樣本外與近期較好）。
 * 評等、名單、成交判斷（最佳買賣價、漲跌停鎖死、5% 量限）、費用、績效計算兩派共用同一套函式。
 */

export const SIM_PROFILE_IDS = ["aggressive", "conservative"] as const;
export type SimProfileId = (typeof SIM_PROFILE_IDS)[number];

export function parseSimProfile(v: string | null | undefined): SimProfileId {
  return v === "conservative" ? "conservative" : "aggressive";
}

export interface SimProfileInfo {
  id: SimProfileId;
  label: string;
  /** 一句話說明（切換按鈕下方） */
  summary: string;
}

export const SIM_PROFILES: Record<SimProfileId, SimProfileInfo> = {
  aggressive: {
    id: "aggressive",
    label: "積極派",
    summary: "今日建議前 5 檔、最多 6 檔×15%、近端停損、評等轉弱會賣、不設持有期限；大盤跌破季線時不買新股。",
  },
  conservative: {
    id: "conservative",
    label: "保守派",
    summary: "AI 建議清單前 20 檔、最多 10 檔×10%、買價−2倍ATR停損、20 日期限、獲利保護線、停損後冷卻；大盤急跌買反向 ETF、急漲買槓桿 ETF。",
  },
};

/** 保守派的規則常數（rulesConservative.ts 唯一來源；畫面規則說明也讀這份）。 */
export const CONSERVATIVE = {
  maxPositions: 10,
  newPositionPct: 0.1,
  maxPositionPct: 0.2,
  addPositionPct: 0.05,
  minTradeAmount: 20_000,
  /** 候選＝不套用大盤暫停的 AI 建議清單前幾檔 */
  candidateCount: 20,
  /** 停損＝買價 − atrMultiple × ATR14，買進後固定 */
  atrDays: 14,
  atrMultiple: 2,
  /** 持有期限（交易日）、每週延長後一段最長、到期不在名單時大盤強可再抱 */
  expiryDays: 20,
  maxSegmentDays: 60,
  graceDays: 20,
  /** 獲利保護線：最高獲利 ≥ protectTriggerPct% 後，線＝成本＋最高獲利 × protectKeep */
  protectTriggerPct: 15,
  protectKeep: 0.3,
  /** 停利紀律：最高獲利 ≥ takeProfitPeakPct% 又跌回成本以下 → 賣一半（一次） */
  takeProfitPeakPct: 8,
  /** 停損賣出後幾個交易日不買回 */
  cooldownDays: 20,
  /** 掛價買：前一日低點；開盤跌 ≥ openDropPct% 用當時價 */
  openDropPct: 2,
  /** 否決：現價比一年高點低超過 drop52wPct% */
  drop52wPct: 30,
  /** 否決：近 10 日法人 ≥ instBuyDays 天買超且合計為正、股價 10 日跌 ≥ instDivergeDropPct% */
  instLookback: 10,
  instBuyDays: 7,
  instDivergeDropPct: 5,
  /** 大盤：前一日收盤 < MA20 不買新股、不加碼；60 日報酬 < weakRet60Pct 且收盤 < MA250 → 新部位 × quarterFactor */
  weakRet60Pct: 5,
  quarterFactor: 0.25,
  /** 急跌避險：20 日報酬 < crashRet20Pct 啟動；3 日反彈 ≥ reboundPct 或 20 日報酬回到 ≥ crashRet20Pct 結束 */
  crashRet20Pct: -5,
  reboundPct: 2,
  crashKeepPositions: 3,
  /** 急漲：20 日報酬 > surgeRet20Pct、收盤 > MA20、MA20 ≥ MA60 */
  surgeRet20Pct: 5,
  inverseEtf: "00632R",
  inverseEtfName: "元大台灣50反1",
  leverEtf: "00631L",
  leverEtfName: "元大台灣50正2",
} as const;
