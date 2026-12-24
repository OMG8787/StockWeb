import { ETF_PREMIUM_WARN_PCT } from "@/lib/data/etfPremium";
import { WHO_OPTIONS, whoText } from "./indicatorCatalog";

/**
 * 伺服器端警示（2026-12-24 Muse 回報 FB1c68f11a44464086＋使用者要求「繼續做警示推播」）：
 * 規則種類的唯一清單——名稱、參數、預設值、屬於盤中型或盤後型、規則的一句話說明。
 * 純資料＋正規化，不抓資料、不碰資料庫（判斷在 serverAlertEval.ts，排程與 I/O 在 serverAlerts.ts）。
 *
 * 跟瀏覽器「即時提醒」（AlertWatcher）的差別：這裡的規則存在帳號資料庫、由排程每 5 分鐘在伺服器檢查，
 * 不用開著網頁；觸發紀錄也存在資料庫（換裝置、API 都看得到）。
 */

export type ServerAlertKind =
  | "price_above"
  | "price_below"
  | "change_above"
  | "change_below"
  | "ma_cross_up"
  | "ma_cross_down"
  | "rsi_above"
  | "rsi_below"
  | "insti_buy_streak"
  | "margin_surge"
  | "stop_loss"
  | "etf_premium";

/** 盤中型：台股盤中每 5 分鐘檢查；盤後型：法人（約 16:00 後）或融資（約 21:30 後）資料公布後檢查 */
export type AlertTiming = "intraday" | "insti" | "margin";

export const TIMING_LABEL: Record<AlertTiming, string> = {
  intraday: "盤中每 5 分鐘檢查",
  insti: "法人資料公布後檢查（16:00 起，一天一次）",
  margin: "融資資料公布後檢查（21:30 起，一天一次）",
};

export type AlertParamDef =
  | { key: string; label: string; type: "number"; default: number; min: number; max: number; step?: number; unit?: string; required?: boolean }
  | { key: string; label: string; type: "select"; default: string; options: Array<{ value: string; label: string }> };

export interface AlertKindDef {
  kind: ServerAlertKind;
  label: string;
  timing: AlertTiming;
  params: AlertParamDef[];
  /** 依參數組出規則的一句話（不含代號），例如「跌破 20 日均線」 */
  describe(p: AlertParams): string;
}

export type AlertParams = Record<string, number | string>;

/** 融資餘額只有最近 6 天有逐日資料（chipsHistory.ts RATIO_DAYS），N 日增幅最多看 5 日 */
export const MARGIN_MAX_DAYS = 5;

const num = (p: AlertParams, k: string, d: number) => {
  const v = Number(p[k]);
  return Number.isFinite(v) ? v : d;
};

export const ALERT_KINDS: AlertKindDef[] = [
  {
    kind: "price_above",
    label: "股價漲到（≥）",
    timing: "intraday",
    params: [{ key: "price", label: "價位", type: "number", default: 100, min: 0.01, max: 100000, step: 0.01, unit: "元", required: true }],
    describe: (p) => `股價漲到 ${num(p, "price", 100)} 元以上`,
  },
  {
    kind: "price_below",
    label: "股價跌到（≤）",
    timing: "intraday",
    params: [{ key: "price", label: "價位", type: "number", default: 100, min: 0.01, max: 100000, step: 0.01, unit: "元", required: true }],
    describe: (p) => `股價跌到 ${num(p, "price", 100)} 元以下`,
  },
  {
    kind: "change_above",
    label: "當日漲幅達",
    timing: "intraday",
    params: [{ key: "pct", label: "漲幅", type: "number", default: 5, min: 0.1, max: 100, step: 0.1, unit: "%" }],
    describe: (p) => `當日漲幅達 ${num(p, "pct", 5)}%`,
  },
  {
    kind: "change_below",
    label: "當日跌幅達",
    timing: "intraday",
    params: [{ key: "pct", label: "跌幅", type: "number", default: 5, min: 0.1, max: 100, step: 0.1, unit: "%" }],
    describe: (p) => `當日跌幅達 ${num(p, "pct", 5)}%`,
  },
  {
    kind: "ma_cross_up",
    label: "股價站上均線",
    timing: "intraday",
    params: [{ key: "period", label: "均線天數", type: "number", default: 20, min: 2, max: 240, unit: "日" }],
    describe: (p) => `股價由下往上站上 ${num(p, "period", 20)} 日均線`,
  },
  {
    kind: "ma_cross_down",
    label: "股價跌破均線",
    timing: "intraday",
    params: [{ key: "period", label: "均線天數", type: "number", default: 20, min: 2, max: 240, unit: "日" }],
    describe: (p) => `股價由上往下跌破 ${num(p, "period", 20)} 日均線`,
  },
  {
    kind: "rsi_above",
    label: "RSI 高於",
    timing: "intraday",
    params: [
      { key: "period", label: "RSI 天數", type: "number", default: 14, min: 2, max: 60, unit: "日" },
      { key: "value", label: "門檻", type: "number", default: 70, min: 1, max: 99 },
    ],
    describe: (p) => `RSI(${num(p, "period", 14)}) 高於 ${num(p, "value", 70)}`,
  },
  {
    kind: "rsi_below",
    label: "RSI 低於",
    timing: "intraday",
    params: [
      { key: "period", label: "RSI 天數", type: "number", default: 14, min: 2, max: 60, unit: "日" },
      { key: "value", label: "門檻", type: "number", default: 30, min: 1, max: 99 },
    ],
    describe: (p) => `RSI(${num(p, "period", 14)}) 低於 ${num(p, "value", 30)}`,
  },
  {
    kind: "insti_buy_streak",
    label: "法人連續買超",
    timing: "insti",
    params: [
      { key: "who", label: "法人", type: "select", default: "total", options: WHO_OPTIONS },
      { key: "days", label: "連買天數", type: "number", default: 3, min: 1, max: 20, unit: "日" },
    ],
    describe: (p) => `${whoText(p.who)}連續買超 ${num(p, "days", 3)} 日以上`,
  },
  {
    kind: "margin_surge",
    label: "融資餘額暴增",
    timing: "margin",
    params: [
      { key: "days", label: "比較天數", type: "number", default: 5, min: 1, max: MARGIN_MAX_DAYS, unit: "日" },
      { key: "pct", label: "增幅", type: "number", default: 10, min: 1, max: 500, step: 0.5, unit: "%" },
    ],
    describe: (p) => `融資餘額 ${num(p, "days", 5)} 日增加 ${num(p, "pct", 10)}% 以上`,
  },
  {
    kind: "stop_loss",
    label: "跌破持股成本（停損）",
    timing: "intraday",
    params: [{ key: "pct", label: "低於成本", type: "number", default: 10, min: 0.5, max: 90, step: 0.5, unit: "%" }],
    describe: (p) => `現價低於關注清單持股成本 ${num(p, "pct", 10)}% 以上`,
  },
  {
    kind: "etf_premium",
    label: "ETF 溢價／折價",
    timing: "intraday",
    params: [
      { key: "pct", label: "幅度", type: "number", default: ETF_PREMIUM_WARN_PCT, min: 0.1, max: 50, step: 0.1, unit: "%" },
      {
        key: "dir",
        label: "方向",
        type: "select",
        default: "both",
        options: [
          { value: "both", label: "溢價或折價" },
          { value: "premium", label: "只看溢價" },
          { value: "discount", label: "只看折價" },
        ],
      },
    ],
    describe: (p) => {
      const pct = num(p, "pct", ETF_PREMIUM_WARN_PCT);
      return p.dir === "premium" ? `ETF 溢價 ${pct}% 以上` : p.dir === "discount" ? `ETF 折價 ${pct}% 以上` : `ETF 溢價或折價 ${pct}% 以上`;
    },
  },
];

export const ALERT_KIND_MAP = new Map(ALERT_KINDS.map((k) => [k.kind, k]));

/** 每個帳號最多幾條規則、同一條規則同一天最多觸發幾次（開了「重新武裝」才會超過 1 次） */
export const SERVER_ALERT_LIMITS = { maxRules: 30, maxFiresPerDay: 3, noteMax: 100 } as const;

/** 停損規則的代號可以填這個：檢查關注清單裡所有填了成本的持股 */
export const ALL_HOLDINGS = "*";

export interface ServerAlertRule {
  id: string;
  symbol: string;
  name: string;
  kind: ServerAlertKind;
  params: AlertParams;
  enabled: boolean;
  /**
   * 重新武裝（只對盤中型有意義）：觸發後，之後某次檢查條件不再成立就重新武裝，再次成立會再通知；
   * 同一天最多 SERVER_ALERT_LIMITS.maxFiresPerDay 次。沒開＝同一個交易日只通知一次。
   */
  rearm: boolean;
  note: string;
  createdAt: string;
  updatedAt: string;
}

/** 參數依清單夾到合法範圍、補預設值（API 與畫面送來的都走這裡） */
export function normalizeAlertParams(kind: ServerAlertKind, raw: unknown): AlertParams {
  const def = ALERT_KIND_MAP.get(kind);
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: AlertParams = {};
  for (const p of def?.params ?? []) {
    if (p.type === "select") {
      const v = String(src[p.key] ?? "");
      out[p.key] = p.options.some((o) => o.value === v) ? v : p.default;
    } else {
      const v = Number(src[p.key]);
      const x = Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : p.default;
      out[p.key] = Math.round(x * 100) / 100;
    }
  }
  return out;
}

/** 使用者送來的參數有沒有問題（缺必填、不是數字、超出範圍）；沒問題回 null。寧可擋下來講清楚，不要默默改成別的數字 */
export function alertParamsError(kind: ServerAlertKind, raw: unknown): string | null {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const p of ALERT_KIND_MAP.get(kind)?.params ?? []) {
    const v = src[p.key];
    const empty = v === undefined || v === null || v === "";
    if (p.type === "select") {
      if (!empty && !p.options.some((o) => o.value === v)) return `「${p.label}」只能是 ${p.options.map((o) => `${o.value}（${o.label}）`).join("、")}`;
      continue;
    }
    if (empty) {
      if (p.required) return `請填「${p.label}」`;
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < p.min || n > p.max) return `「${p.label}」要在 ${p.min}～${p.max}${p.unit ?? ""} 之間`;
  }
  return null;
}

/** 規則條件的指紋：條件改了（代號、種類、參數、重新武裝）就重新計算觸發狀態；只改備註或開關不會重新通知 */
export function alertRuleSignature(r: Pick<ServerAlertRule, "symbol" | "kind" | "params" | "rearm">): string {
  return JSON.stringify([r.symbol, r.kind, Object.entries(r.params).sort(([a], [b]) => a.localeCompare(b)), r.rearm]);
}

/** 規則的一句話說明（含代號），列表與觸發紀錄共用 */
export function describeAlertRule(r: Pick<ServerAlertRule, "symbol" | "name" | "kind" | "params">): string {
  const def = ALERT_KIND_MAP.get(r.kind);
  const who = r.symbol === ALL_HOLDINGS ? "所有持股" : `${r.symbol}${r.name && r.name !== r.symbol ? ` ${r.name}` : ""}`;
  return `${who}：${def ? def.describe(r.params) : r.kind}`;
}

export function isAlertKind(v: unknown): v is ServerAlertKind {
  return typeof v === "string" && ALERT_KIND_MAP.has(v as ServerAlertKind);
}
