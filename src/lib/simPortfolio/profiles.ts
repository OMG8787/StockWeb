/**
 * AI 模擬投資組合的「路線」設定檔（純資料，無邏輯）。
 *
 * 2026-12-28 使用者：「根據剛剛雙方回測數據結果，我希望有不同路線1積極派2.保守派 然後可以看積極、保守派AI各自買甚麼」。
 * - 積極派＝原本的 AI 模擬組合（規則在 rules.ts、執行在 run.ts，歷史沿用 sim-portfolio:v1:state，完全不改）。
 * - 保守派＝另一套規則（rulesConservative.ts＋runConservative.ts，獨立 Redis key），取自對方〈建議卡與 AI 模擬組合：完整運作規則〉
 *   的整套近似（回測 docs/backtest/2026-12-sim-rules-diff.md 的 ALL：多頭少賺、最大回撤約砍半，樣本外與近期較好）。
 * 評等、名單、成交判斷（最佳買賣價、漲跌停鎖死、5% 量限）、費用、績效計算兩派共用同一套函式。
 */

export const SIM_PROFILE_IDS = ["aggressive", "conservative", "muse"] as const;
export type SimProfileId = (typeof SIM_PROFILE_IDS)[number];
/** 用保守派引擎（rulesConservative.ts＋runConservative.ts）的路線：保守派、Muse 提案（只差在參數）。 */
export type ConsProfileId = Exclude<SimProfileId, "aggressive">;

export function parseSimProfile(v: string | null | undefined): SimProfileId {
  return v === "conservative" || v === "muse" ? v : "aggressive";
}

export function isConsProfile(p: SimProfileId): p is ConsProfileId {
  return p !== "aggressive";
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
    // 數字跟著參數（採用 Muse 提案後會變）：唯一來源 consSummary()；這裡是預設參數的版本
    get summary() {
      return consSummary(CONSERVATIVE as ConsParams);
    },
  },
  muse: {
    id: "muse",
    label: "Muse 提案",
    summary: "影子組合：保守派的規則、換成 Muse 用 API 提出的參數，另開 100 萬並行跑；回測與實盤都贏過保守派時，由管理員決定是否採用。",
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

/** 保守派一句話說明（數字跟著實際參數；view.ts 對採用後的保守派也呼叫這個）。 */
export function consSummary(p: ConsParams): string {
  return `AI 建議清單前 ${p.candidateCount} 檔、最多 ${p.maxPositions} 檔×${Math.round(p.newPositionPct * 100)}%、買價−${p.atrMultiple}倍ATR停損、${p.expiryDays} 日期限、獲利保護線、停損後冷卻；大盤急跌買反向 ETF、急漲買槓桿 ETF。`;
}

/** 保守派引擎的參數（數字放寬成 number，Muse 提案與採用後的保守派用同一個型別）。 */
export type ConsParams = { -readonly [K in keyof typeof CONSERVATIVE]: (typeof CONSERVATIVE)[K] extends number ? number : string };

/**
 * Muse 可以透過 API 調整的參數與允許範圍（2026-12-28 使用者：「要讓MUSE用API進入時可以優化…一邊同時優化本系統AI，讓他學習哪個更好」）。
 * 只開放數字門檻；ETF 代號、ATR 天數這類跟資料來源綁在一起的不開放。範圍刻意收在「合理」之內，避免一次提案把組合調成全押或不交易。
 */
export interface ConsTunable {
  label: string;
  min: number;
  max: number;
  /** 必須是整數 */
  int?: boolean;
}

export const CONS_TUNABLE: Partial<Record<keyof ConsParams, ConsTunable>> = {
  maxPositions: { label: "最多持股檔數", min: 3, max: 15, int: true },
  newPositionPct: { label: "新部位占淨值比例（0.1＝10%）", min: 0.05, max: 0.2 },
  maxPositionPct: { label: "單檔上限占淨值比例", min: 0.1, max: 0.3 },
  addPositionPct: { label: "加碼占淨值比例", min: 0, max: 0.1 },
  candidateCount: { label: "候選＝AI 建議清單前幾檔", min: 5, max: 20, int: true },
  atrMultiple: { label: "停損＝買價−幾倍 ATR", min: 1, max: 4 },
  expiryDays: { label: "持有期限（交易日）", min: 5, max: 60, int: true },
  maxSegmentDays: { label: "一段期限最長（交易日）", min: 20, max: 120, int: true },
  graceDays: { label: "到期不在名單、大盤強時最多再抱（交易日）", min: 0, max: 40, int: true },
  protectTriggerPct: { label: "獲利保護線啟動（最高賺幾 %）", min: 5, max: 50 },
  protectKeep: { label: "保護線保留最高獲利的比例", min: 0, max: 0.9 },
  takeProfitPeakPct: { label: "停利紀律啟動（最高賺幾 %）", min: 3, max: 30 },
  cooldownDays: { label: "停損後幾個交易日不買回", min: 0, max: 60, int: true },
  openDropPct: { label: "開盤跌幾 % 直接買", min: 0.5, max: 5 },
  drop52wPct: { label: "排除離一年高點跌超過幾 %", min: 10, max: 60 },
  instBuyDays: { label: "法人背離：近 10 日幾天以上買超", min: 5, max: 10, int: true },
  instDivergeDropPct: { label: "法人背離：股價 10 日跌幾 % 以上", min: 2, max: 15 },
  weakRet60Pct: { label: "大盤 60 日報酬低於幾 %（且在年線下）新部位縮小", min: -10, max: 15 },
  quarterFactor: { label: "大盤弱時新部位縮成幾倍", min: 0, max: 1 },
  crashRet20Pct: { label: "急跌：加權 20 日報酬低於幾 %", min: -15, max: -2 },
  reboundPct: { label: "急跌結束：3 日反彈幾 %", min: 0.5, max: 6 },
  crashKeepPositions: { label: "急跌時最多留幾檔", min: 0, max: 10, int: true },
  surgeRet20Pct: { label: "急漲：加權 20 日報酬高於幾 %", min: 2, max: 15 },
};

/** 參數驗證錯誤（API 回 400）。 */
export class ConsParamError extends Error {}

/**
 * 檢查並正規化一份參數調整（只接受 CONS_TUNABLE 列出的 key、範圍內的數字），回傳「跟保守派預設不同」的部分。
 * 唯一入口：Muse 提案 API、採用、回測腳本都呼叫這個。
 */
export function validateConsOverrides(input: unknown): Partial<ConsParams> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ConsParamError("params 必須是物件，例如 {\"atrMultiple\": 2.5}");
  const out: Partial<ConsParams> = {};
  for (const [k, raw] of Object.entries(input as Record<string, unknown>)) {
    const spec = CONS_TUNABLE[k as keyof ConsParams];
    if (!spec) throw new ConsParamError(`${k} 不能調整；可以調整的是：${Object.keys(CONS_TUNABLE).join("、")}`);
    const v = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new ConsParamError(`${k} 必須是數字`);
    if (spec.int && !Number.isInteger(v)) throw new ConsParamError(`${k}（${spec.label}）必須是整數`);
    if (v < spec.min || v > spec.max) throw new ConsParamError(`${k}（${spec.label}）要在 ${spec.min}～${spec.max} 之間，收到 ${v}`);
    if (v !== (CONSERVATIVE as Record<string, unknown>)[k]) (out as Record<string, number>)[k] = v;
  }
  const merged = resolveConsParams(out);
  if (merged.maxPositionPct < merged.newPositionPct) throw new ConsParamError("maxPositionPct（單檔上限）不能小於 newPositionPct（新部位比例）");
  if (merged.maxSegmentDays < merged.expiryDays) throw new ConsParamError("maxSegmentDays（一段期限最長）不能小於 expiryDays（持有期限）");
  return out;
}

/** 保守派預設＋調整 → 完整參數（沒有調整就是 CONSERVATIVE 本身的值）。 */
export function resolveConsParams(overrides?: Partial<ConsParams> | null): ConsParams {
  return { ...CONSERVATIVE, ...(overrides ?? {}) } as ConsParams;
}
