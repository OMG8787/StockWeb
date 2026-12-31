import type { TwChipsDay } from "@/lib/data/chipsHistory";
import { type IndicatorPoint } from "@/lib/indicators";
import type { EvalResult } from "./indicatorCatalog";

/** 參考指標定義共用的小工具與選項（2026-12-31 從 indicatorCatalog.ts 拆出）。 */
// ---------- 小工具 ----------
export const OP_OPTIONS = [
  { value: "lt", label: "低於" },
  { value: "gt", label: "高於" },
];
export const opText = (op: unknown) => (op === "gt" ? "高於" : "低於");
export const cmp = (v: number, op: unknown, x: number) => (op === "gt" ? v > x : v < x);
export const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || d);
export const fmt = (v: number, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits).replace(/\.?0+$/, "") : "—");
export const last = <T,>(a: T[]): T | undefined => a[a.length - 1];
export const NO_DATA: EvalResult = { pass: null, detail: "資料不足" };

/** 儀表分數條件用的選項（value 對應 src/lib/indicators/types.ts 的 GaugeKey） */
export const MARKET_GAUGE_OPTIONS = [
  { value: "fear", label: "恐懼指數（低＝恐懼、高＝貪婪）" },
  { value: "retail", label: "散戶指數" },
  { value: "mainForce", label: "主力動向" },
  { value: "marginUse", label: "融資使用率" },
  { value: "shortUse", label: "融券使用率" },
];
export const STOCK_GAUGE_OPTIONS = [
  { value: "retail", label: "散戶指數" },
  { value: "mainForce", label: "主力動向" },
  { value: "marginUse", label: "融資使用率" },
  { value: "shortUse", label: "融券使用率" },
  { value: "relStrength", label: "比較指數（相對大盤強弱）" },
  { value: "recommend", label: "推薦度" },
];
export const gaugeLabel = (opts: Array<{ value: string; label: string }>, k: unknown) => (opts.find((o) => o.value === k)?.label ?? String(k)).replace(/（.*）/, "");
export function evalGauge(scores: Record<string, number | null> | null | undefined, opts: Array<{ value: string; label: string }>, p: Record<string, number | string>): EvalResult {
  const name = gaugeLabel(opts, p.gauge);
  const v = scores?.[String(p.gauge)];
  // 分數暫缺：條件視為不成立（pass＝false，不是略過），說明寫「資料暫缺」
  if (v == null || !Number.isFinite(v)) return { pass: false, detail: `${name}資料暫缺` };
  return { pass: cmp(v, p.op, n(p.value, 50)), detail: `${name}＝${fmt(v, 0)} 分` };
}

/** 最近 withinDays 根內，a 由下往上穿越 b（golden）或由上往下（dead）。兩條線依時間對齊。 */
export function crossedWithin(a: IndicatorPoint[], b: IndicatorPoint[], dir: unknown, withinDays: number): boolean | null {
  const bMap = new Map(b.map((p) => [p.time, p.value]));
  const pairs = a.filter((p) => bMap.has(p.time)).map((p) => [p.value, bMap.get(p.time)!] as const);
  if (pairs.length < 2) return null;
  const start = Math.max(1, pairs.length - withinDays);
  for (let i = start; i < pairs.length; i++) {
    const [pa, pb] = pairs[i - 1];
    const [ca, cb] = pairs[i];
    if (dir === "dead" ? pa >= pb && ca < cb : pa <= pb && ca > cb) return true;
  }
  return false;
}

export const DIR_OPTIONS = [
  { value: "golden", label: "黃金交叉（向上）" },
  { value: "dead", label: "死亡交叉（向下）" },
];
export const dirText = (d: unknown) => (d === "dead" ? "死亡交叉" : "黃金交叉");

/** 法人選項（策略條件與伺服器警示共用；value 對應下面的 netOf） */
export const WHO_OPTIONS = [
  { value: "foreign", label: "外資" },
  { value: "trust", label: "投信" },
  { value: "dealer", label: "自營商" },
  { value: "total", label: "三大法人合計" },
];
export const whoText = (w: unknown) => WHO_OPTIONS.find((o) => o.value === w)?.label ?? "外資";
/** 某天某類法人（或三大法人合計）的買賣超股數；策略條件與伺服器警示共用這一個算法 */
export function netOf(d: TwChipsDay, who: unknown): number | undefined {
  if (who === "trust") return d.trustNet;
  if (who === "dealer") return d.dealerNet;
  if (who === "total") {
    if (d.foreignNet == null && d.trustNet == null && d.dealerNet == null) return undefined;
    return (d.foreignNet ?? 0) + (d.trustNet ?? 0) + (d.dealerNet ?? 0);
  }
  return d.foreignNet;
}

/** 本站評等的計分面向（value＝參數值、prefix＝facets 名稱開頭、label＝顯示） */
export const RATING_FACETS = [
  { value: "tech", prefix: "技術面", label: "技術面" },
  { value: "chips", prefix: "籌碼面", label: "籌碼面（三大法人）" },
  { value: "holding", prefix: "持股結構面", label: "持股結構面（大戶／外資／融資）" },
  { value: "value", prefix: "基本面", label: "估值面（本益比／淨值比／殖利率）" },
  { value: "earnings", prefix: "財報面", label: "財報面（月營收／EPS）" },
] as const;
export const facetLabel = (v: unknown) => RATING_FACETS.find((f) => f.value === v)?.label ?? "技術面";
export const verdictLabel = (v: unknown) => (v === "against" ? "不支持" : v === "notAgainst" ? "不是「不支持」" : "支持");
export const HOLDING_TEXT: Record<string, string> = {
  add: "可分批加碼",
  hold: "續抱",
  reduce: "建議減碼",
  exit: "建議出場",
  exitOrReduce: "建議出場或減碼",
};
