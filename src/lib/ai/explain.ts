import type { StockRatingResult } from "./stockRating";
import { facetSource } from "./facetSources";
import { SCOREBOARD_MIN_SAMPLES, type CodeHorizonStat } from "./learning/summary";
import { RATING_LABEL } from "./siteRating";

/**
 * 「為什麼這樣判斷」教學式說明（2026-12-24 使用者：系統要能教學此次為何做此判斷，附面向、觸發條件、資料來源與日期、反方理由、
 * 同類訊號歷史表現、停損與出場條件）。純組裝、有測試：所有結論與數字都來自本站綜合評等與每日學習彙總，這裡不重算、不請 AI 寫。
 */

export interface ExplainFacet {
  name: string;
  verdict: string;
  /** 觸發條件原文（評分當下的資料） */
  detail: string;
  source: string | null;
  /** 這個面向用的資料日期；查不到是 null */
  asOf: string | null;
}

export interface ExplainHistory {
  /** 幾個交易日後 */
  days: number;
  n: number;
  /** 上漲比例 % */
  upRate: number | null;
  /** 平均比加權指數多（少）幾 % */
  avgExcess: number | null;
  enough: boolean;
  text: string;
}

export interface Explanation {
  symbol: string;
  name: string;
  market: string;
  price: number;
  computedAt: string;
  /** 還沒持有時的結論 */
  conclusion: string;
  /** 已經持有時的結論（續抱、減碼、出場） */
  holding: string;
  reason: string;
  /** 結論怎麼來的（規則說明） */
  rule: string;
  supportCount: number;
  againstCount: number;
  facets: ExplainFacet[];
  /** 反方理由：不支持的面向、短線風險、大盤提示 */
  against: string[];
  /** 大盤閘門：暫停新的建議買進時的說明；沒有暫停是 null */
  marketPause: string | null;
  levels: { zone: { low: number; high: number } | null; pullbackAdd: number | null; exit: number | null; noChase: number | null };
  exitRule: string;
  /** 什麼情況會改判 */
  changeWhen: string;
  history: ExplainHistory[];
  /** 相近條件（同市況、RSI、近 5 日漲幅）的過去案例 */
  similar: string | null;
  note: string;
}

const HISTORY_DAYS = ["5", "20"] as const;

export interface ExplainInput {
  rating: StockRatingResult;
  byCode: CodeHorizonStat[] | null;
  similar: string | null;
  marketPause: string | null;
  /** 面向名稱開頭 → 資料日期 */
  dates: Record<string, string | null | undefined>;
}

function historyOf(code: string, byCode: CodeHorizonStat[] | null): ExplainHistory[] {
  const label = RATING_LABEL[code as keyof typeof RATING_LABEL] ?? code;
  return HISTORY_DAYS.map((h) => {
    const s = byCode?.find((x) => x.code === code && x.h === h);
    const n = s?.n ?? 0;
    const enough = n >= SCOREBOARD_MIN_SAMPLES && s?.avgExcess != null;
    const text = !s || n === 0
      ? `過去的「${label}」還沒有滿 ${h} 個交易日的紀錄`
      : `過去 ${n} 筆「${label}」，${h} 個交易日後${s.upRate != null ? ` ${s.upRate}% 上漲` : ""}${s.avgExcess != null ? `、平均比加權指數${s.avgExcess >= 0 ? "多" : "少"} ${Math.abs(s.avgExcess)}%` : ""}${enough ? "" : "（樣本太少，不能當依據）"}`;
    return { days: Number(h), n, upRate: s?.upRate ?? null, avgExcess: s?.avgExcess ?? null, enough, text };
  });
}

export function buildExplanation({ rating: r, byCode, similar, marketPause, dates }: ExplainInput): Explanation {
  const { rating } = r;
  const buy = rating.code !== "avoid";
  const facets = r.facets.map((f): ExplainFacet => {
    const k = Object.keys(dates).find((x) => f.name.startsWith(x));
    return { name: f.name, verdict: f.verdict, detail: f.detail, source: r.market === "TW" ? facetSource(f.name) : null, asOf: (k && dates[k]) || null };
  });
  const against = [
    ...facets.filter((f) => f.verdict === "不支持").map((f) => `${f.name}不支持：${f.detail}`),
    ...[rating.riskNote, rating.marketNote].filter((x): x is string => !!x),
  ];
  const exit = rating.exit;
  return {
    symbol: r.symbol,
    name: r.name,
    market: r.market,
    price: r.price,
    computedAt: r.computedAt,
    conclusion: rating.label,
    holding: rating.holdingLabel,
    reason: rating.reason,
    rule: "各面向分別判斷支持、中性或不支持，再合併成一個結論；結論要連續 2 個交易日相同才改判，跌破支撐例外、立即生效。",
    supportCount: rating.supportCount,
    againstCount: rating.againstCount,
    facets,
    against,
    marketPause: r.market === "TW" ? marketPause : null,
    // 先不要買時不給買點（跟全站一致）；出場價留給已經持有的人
    levels: { zone: buy ? rating.zone : null, pullbackAdd: buy ? rating.pullbackAdd ?? null : null, exit, noChase: buy ? rating.noChase : null },
    exitRule: exit != null ? `${buy ? "" : "已經持有的話，"}跌破 ${exit} 出場` : "目前沒有明確的支撐可以當出場價",
    changeWhen: rating.pendingChange ?? rating.upgradeCondition ?? (exit != null ? `跌破 ${exit}，或不支持的面向變多並連續 2 個交易日，才會改判` : "支持與不支持的面向改變，並連續 2 個交易日，才會改判"),
    history: r.market === "TW" ? historyOf(rating.code, byCode) : [],
    similar,
    note: "歷史表現是過去紀錄的平均，不代表這一檔會照樣走。資料每 10 分鐘更新一次。",
  };
}
