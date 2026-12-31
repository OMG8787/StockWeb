import type { OrderBook } from "@/lib/data/orderBook";
import type { Candle, Fundamentals, Earnings } from "@/lib/data/types";
import type { TwChipsDay } from "@/lib/data/chipsHistory";
import type { MajorHolding } from "@/lib/data/majorHolders";
import type { PerPercentile } from "@/lib/data/valuationHistory";

import { TECH_INDICATOR_TYPES } from "./indicatorTypesTech";
import { DATA_INDICATOR_TYPES } from "./indicatorTypesData";
import { SITE_INDICATOR_TYPES } from "./indicatorTypesSite";
export { netOf, RATING_FACETS, WHO_OPTIONS, whoText } from "./indicatorHelpers";
import { NO_DATA } from "./indicatorHelpers";

/**
 * 「參考指標」的系統清單（2026-10-08 使用者要求：模擬倉／策略庫／參考指標）。
 * 使用者從這份清單挑一種、調參數，存成自己的參考指標；策略再組合多個參考指標。
 *
 * 計算一律用網站既有的唯一來源函式（lib/indicators.ts：RSI 券商 Wilder 版、KD 券商遞迴版、
 * MACD 12/26/9），跟個股頁圖表、AI 問答看到的數值相同，不另外重算一份。
 * 這個檔案只做純計算（不抓資料），資料由 strategyData.ts 準備好放進 EvalContext。
 */

export interface EvalContext {
  symbol: string;
  market: "TW" | "US";
  /** 日K，舊到新 */
  candles: Candle[];
  fundamentals?: Fundamentals | null;
  earnings?: Earnings | null;
  /** 近期每日三大法人（台股；舊到新） */
  chipsDays?: TwChipsDay[] | null;
  /** 集保大戶持股（週資料，含上一週；台股）。來源只有 getMajorHoldingsBatch() */
  majorHolding?: MajorHolding | null;
  /** 本益比在自己歷史裡的百分位（台股）。來源只有 getPerPercentile() */
  perPercentile?: PerPercentile | null;
  /** 本站綜合評等代碼（buy／buy-on-pullback／avoid） */
  ratingCode?: string | null;
  /** 本站綜合評等的組成（各面向、支持／不支持數、價位框架、持有中建議、把握程度）；「AI 策略」拆解條件用 */
  ratingDetail?: RatingDetail | null;
  /** 即時五檔（只有盤中即時判斷才有：策略疊圖最新一天、即時提醒） */
  orderBook?: OrderBook | null;
  /** 市場儀表分數（0～100；key＝fear／retail／mainForce／marginUse／shortUse；null＝資料暫缺）。來源只有 getMarketDashboard() */
  marketGauges?: Record<string, number | null> | null;
  /** 個股儀表分數（key＝retail／mainForce／marginUse／shortUse／relStrength／recommend）。來源只有 getStockGauges() */
  stockGauges?: Record<string, number | null> | null;
}

/** 本站綜合評等的組成（由 stockRating 的結果整理；見 runner.ts buildContext） */
export interface RatingDetail {
  /** 五個計分面向＋消息面：名稱（例「技術面」「基本面（估值）」）與結論 */
  facets: Array<{ name: string; verdict: "支持" | "中性" | "不支持" | "無資料" }>;
  supportCount: number;
  againstCount: number;
  /** 有算出價位框架、但現價下方已經沒有支撐（跌破所有均線與近期低點＝破底） */
  brokeDown: boolean;
  /** 支撐區（買點區間）；破底或資料不足是 null */
  zoneLow: number | null;
  zoneHigh: number | null;
  price: number;
  /** 持有中的建議：add 可分批加碼／hold 續抱／reduce 建議減碼／exit 建議出場 */
  holdingCode: "add" | "hold" | "reduce" | "exit";
  /** 本站把握程度（只有建議買進才有） */
  confidence: "高" | "中" | "低" | null;
}

export type ParamDef =
  | { key: string; label: string; type: "number"; default: number; min: number; max: number; step?: number; unit?: string }
  | { key: string; label: string; type: "select"; default: string; options: Array<{ value: string; label: string }> };

export type IndicatorNeed = "candles" | "fundamentals" | "earnings" | "chips" | "majorHolders" | "valuation" | "rating" | "orderbook" | "marketGauge" | "stockGauge";

export interface EvalResult {
  /** 條件是否成立；資料不足時為 null（不當成立也不當不成立，策略會略過這檔） */
  pass: boolean | null;
  /** 一句話說明當下數值，例如「RSI(14)＝28.4」 */
  detail: string;
}

export interface IndicatorType {
  id: string;
  label: string;
  group: "技術面" | "籌碼面" | "基本面" | "本站" | "即時盤";
  description: string;
  params: ParamDef[];
  needs: IndicatorNeed[];
  /** 只適用台股（籌碼、月營收） */
  twOnly?: boolean;
  evaluate(ctx: EvalContext, p: Record<string, number | string>): EvalResult;
  /** 依參數組出好讀的名稱，例如「RSI(14) 低於 30」 */
  describe(p: Record<string, number | string>): string;
}

// ---------- 指標清單（定義分三檔：indicatorTypesTech／Data／Site；小工具在 indicatorHelpers.ts）----------
export const INDICATOR_TYPES: IndicatorType[] = [...TECH_INDICATOR_TYPES, ...DATA_INDICATOR_TYPES, ...SITE_INDICATOR_TYPES];

export const INDICATOR_TYPE_MAP = new Map(INDICATOR_TYPES.map((t) => [t.id, t]));

/** 依型別定義把使用者送來的參數整理成合法值（缺的用預設、超出範圍夾回去、選項不對用預設）。 */
export function normalizeParams(typeId: string, raw: Record<string, unknown> | null | undefined): Record<string, number | string> {
  const t = INDICATOR_TYPE_MAP.get(typeId);
  if (!t) throw new Error("未知的指標類型：" + typeId);
  const out: Record<string, number | string> = {};
  for (const def of t.params) {
    const v = raw?.[def.key];
    if (def.type === "number") {
      const x = typeof v === "number" ? v : Number(v);
      out[def.key] = Number.isFinite(x) ? Math.min(def.max, Math.max(def.min, x)) : def.default;
    } else {
      out[def.key] = def.options.some((o) => o.value === v) ? (v as string) : def.default;
    }
  }
  return out;
}

/** 評估一個使用者的參考指標。美股遇到只限台股的指標回「不適用」（pass＝null）。 */
export function evaluateIndicator(typeId: string, params: Record<string, number | string>, ctx: EvalContext): EvalResult {
  const t = INDICATOR_TYPE_MAP.get(typeId);
  if (!t) return { pass: null, detail: "未知的指標類型" };
  if (t.twOnly && ctx.market !== "TW") return { pass: null, detail: "只適用台股" };
  try {
    return t.evaluate(ctx, params);
  } catch {
    return NO_DATA;
  }
}
