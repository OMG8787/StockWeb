/**
 * 類股輪動的白話結論、強弱排行、資金位置、布局分類與下週位置推估（純函式，有測試；不用 AI）。
 * 頁面、API（/api/market/sector-rrg 的 summary 欄位）與其他呼叫端都用 buildRrgSummary 這一份。
 */
import { RRG_QUADRANT_LABEL, RRG_QUADRANT_PLAIN, rrgQuadrant, type RrgPoint, type RrgQuadrant } from "./rrg";

export const RRG_SUMMARY_RULES = {
  /** 白話結論每類列幾名 */
  conclusionTop: 3,
  /** 強弱排行、資金流入流出各列幾名 */
  rankTop: 5,
  /** 布局每一組最多列幾名 */
  planTop: 5,
  /** 法人資金用最近幾個交易日合計 */
  flowDays: 5,
  /** 近 flowDays 日法人買賣超估算金額的絕對值要達到多少元，才算流入／流出（否則算持平） */
  flowMinAmount: { TWSE: 500_000_000, TPEX: 100_000_000 },
} as const;

/** 布局三組的規則文字（畫面與 rrgGuide.ts 共用） */
export const RRG_PLAN_RULES = [
  "優先布局：領先象限、尾跡往右上、而且法人資金流入。",
  "觀察等待：改善象限，或領先象限但尾跡沒有往右上／法人資金沒跟上，或轉弱／落後但法人在買。",
  "避開：轉弱或落後象限，而且法人資金流出。",
];

/**
 * 布局分組的回測結論（畫面、說明、手冊共用；docs/backtest/2026-12-rrg-layout.md）。
 * 2026-12-28 使用者決定：分組規則不動，只把這區標成「參考」並寫明回測結果。
 */
export const RRG_PLAN_BACKTEST_NOTE =
  "僅供參考：回測 2023～2026 上市類股，「優先布局」之後的表現跟「避開」沒有明顯差別，看起來的超額報酬主要來自名單偏向成交量大的大類股，不是分組本身有預測力。";

export const RRG_RISK_NOTES = [
  "RRG 是跟大盤比的相對強弱：大盤下跌時，「領先」的類股一樣可能下跌。",
  "用週收盤計算，屬於落後指標，轉折時會慢半拍。",
  "類股指數不代表個股；要買哪一檔請看個股頁的本站評等與出場價。",
  "法人金額是買賣超股數×現價的估算，不含散戶與大戶資金。",
];

/** 證交所／櫃買的類股指數名稱與公司產業別名稱不完全相同（例：水泥／水泥工業），對成同一個鍵 */
export function sectorKey(name: string): string {
  const n = name.trim().replace(/類指數$/, "");
  if (n === "觀光事業") return "觀光餐旅";
  return n.replace(/(工業|業)$/, "");
}

export interface SectorFundInput {
  symbol: string;
  /** 公司產業別 */
  sector: string;
  price: number;
  /** 成交股數 */
  volume: number;
}

export interface SectorFund {
  /** 近 flowDays 日三大法人買賣超估算金額（元） */
  netAmount: number;
  /** 最近一個交易日成交值占比(%) */
  turnoverShare: number;
}

export interface SectorFunds {
  days: number;
  /** 法人資料最新日 */
  instiDate: string;
  /** 成交值所屬交易日 */
  tradeDate: string | null;
  /** sectorKey → 資金 */
  sectors: Record<string, SectorFund>;
}

/** 個股成交值與法人買賣超股數 → 各類股的法人淨額與成交比重 */
export function aggregateSectorFunds(stocks: SectorFundInput[], netShares: Map<string, number>): Record<string, SectorFund> {
  const acc = new Map<string, { net: number; turnover: number }>();
  let total = 0;
  for (const s of stocks) {
    if (!(s.price > 0)) continue;
    const key = sectorKey(s.sector);
    const a = acc.get(key) ?? { net: 0, turnover: 0 };
    const turnover = s.price * Math.max(0, s.volume);
    a.turnover += turnover;
    a.net += (netShares.get(s.symbol) ?? 0) * s.price;
    total += turnover;
    acc.set(key, a);
  }
  const out: Record<string, SectorFund> = {};
  for (const [key, a] of acc) out[key] = { netAmount: Math.round(a.net), turnoverShare: total > 0 ? Math.round((a.turnover / total) * 1000) / 10 : 0 };
  return out;
}

export type FlowDirection = "inflow" | "outflow" | "flat" | "unknown";
export type RrgHeading = "右上" | "右下" | "左上" | "左下";

export interface RrgSummaryItem {
  name: string;
  quadrant: RrgQuadrant;
  weekChangePercent?: number;
  tail: RrgPoint[];
}

export interface RrgSector {
  name: string;
  quadrant: RrgQuadrant;
  ratio: number;
  momentum: number;
  /** RS-Ratio、RS-Momentum 跟前一週的差 */
  ratioChange: number;
  momentumChange: number;
  /** 尾跡最近一週的方向 */
  heading: RrgHeading;
  weekChangePercent?: number;
  flow: FlowDirection;
  netAmount?: number;
  turnoverShare?: number;
}

export interface RrgConclusion {
  key: "strongest" | "rising" | "fading" | "weakest";
  title: string;
  /** 這一類的一句理由 */
  reason: string;
  items: RrgSector[];
}

export interface RrgPlanItem extends RrgSector {
  reason: string;
}

export interface RrgOutlookItem {
  name: string;
  from: RrgQuadrant;
  /** 依最近一週尾跡直線推估的下週位置 */
  ratio: number;
  momentum: number;
}

export interface RrgOutlook {
  toLeading: RrgOutlookItem[];
  toWeakening: RrgOutlookItem[];
}

export interface RrgSummary {
  /** 吉祥物的一句話判讀 */
  headline: string;
  conclusions: RrgConclusion[];
  strong: RrgSector[];
  weak: RrgSector[];
  funds: { available: boolean; days: number; instiDate: string | null; tradeDate: string | null; inflow: RrgSector[]; outflow: RrgSector[]; note: string };
  plan: { priority: RrgPlanItem[]; watch: RrgPlanItem[]; avoid: RrgPlanItem[]; rules: string[] };
  outlook: RrgOutlook;
  risks: string[];
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const signed = (x: number, digits = 2) => `${x > 0 ? "+" : ""}${x.toFixed(digits)}`;

/** 元 → 「+12.3 億」 */
export function fmtFlowAmount(x: number): string {
  return `${signed(x / 1e8, 1)} 億`;
}

function heading(ratioChange: number, momentumChange: number): RrgHeading {
  return `${ratioChange >= 0 ? "右" : "左"}${momentumChange >= 0 ? "上" : "下"}`;
}

function toSector(it: RrgSummaryItem, funds: SectorFunds | null, minAmount: number): RrgSector {
  const head = it.tail[it.tail.length - 1];
  const prev = it.tail[it.tail.length - 2] ?? head;
  const ratioChange = round2(head.ratio - prev.ratio);
  const momentumChange = round2(head.momentum - prev.momentum);
  const fund = funds?.sectors[sectorKey(it.name)];
  const flow: FlowDirection = !fund ? "unknown" : fund.netAmount >= minAmount ? "inflow" : fund.netAmount <= -minAmount ? "outflow" : "flat";
  return {
    name: it.name,
    quadrant: it.quadrant,
    ratio: head.ratio,
    momentum: head.momentum,
    ratioChange,
    momentumChange,
    heading: heading(ratioChange, momentumChange),
    ...(it.weekChangePercent == null ? {} : { weekChangePercent: it.weekChangePercent }),
    flow,
    ...(fund ? { netAmount: fund.netAmount, turnoverShare: fund.turnoverShare } : {}),
  };
}

/** 依尾跡方向推估下週可能進入「領先」／「轉弱」的類股（目前不在該象限、照最近一週的位移直線外推會進去） */
export function rrgOutlook(items: RrgSummaryItem[]): RrgOutlook {
  const out: RrgOutlook = { toLeading: [], toWeakening: [] };
  for (const it of items) {
    if (it.tail.length < 2) continue;
    const head = it.tail[it.tail.length - 1];
    const prev = it.tail[it.tail.length - 2];
    const next = { ratio: round2(head.ratio * 2 - prev.ratio), momentum: round2(head.momentum * 2 - prev.momentum) };
    const q = rrgQuadrant(next);
    if (q === it.quadrant) continue;
    if (q === "leading") out.toLeading.push({ name: it.name, from: it.quadrant, ...next });
    else if (q === "weakening") out.toWeakening.push({ name: it.name, from: it.quadrant, ...next });
  }
  return out;
}

function flowText(s: RrgSector, days: number): string {
  if (s.netAmount == null) return "法人資金資料暫缺";
  const amount = `近 ${days} 日法人 ${fmtFlowAmount(s.netAmount)}`;
  if (s.flow === "inflow") return `${amount}（流入）`;
  if (s.flow === "outflow") return `${amount}（流出）`;
  return `${amount}（不明顯）`;
}

function positionText(s: RrgSector): string {
  return `${RRG_QUADRANT_LABEL[s.quadrant]}象限（${RRG_QUADRANT_PLAIN[s.quadrant]}）、尾跡往${s.heading}`;
}

function buildPlan(sectors: RrgSector[], days: number): RrgSummary["plan"] {
  const item = (s: RrgSector, why: string): RrgPlanItem => ({ ...s, reason: `${positionText(s)}，${flowText(s, days)}。${why}` });
  const priority: RrgPlanItem[] = [];
  const watch: RrgPlanItem[] = [];
  const avoid: RrgPlanItem[] = [];
  for (const s of sectors) {
    if (s.quadrant === "leading" && s.heading === "右上" && s.flow === "inflow") {
      priority.push(item(s, "強度、動能、資金三者同向；仍要分批、不追高。"));
    } else if (s.quadrant === "leading") {
      const why = s.heading !== "右上" ? "尾跡已不是往右上，等重新轉強。" : s.flow === "unknown" ? "資金面無法確認。" : "法人資金還沒跟上。";
      watch.push(item(s, why));
    } else if (s.quadrant === "improving") {
      watch.push(item(s, s.flow === "outflow" ? "還在相對大盤走弱且法人在賣，等資金轉買。" : "轉強中但相對強度還沒回到 100 以上，等進入領先象限。"));
    } else if (s.flow === "outflow") {
      avoid.push(item(s, "走勢轉差且法人在賣。"));
    } else if (s.flow === "inflow") {
      // 轉弱／落後但法人在買（例：資金流入最多的類股剛好在轉弱象限）：不追，也不列避開，等走勢止穩
      watch.push(item(s, "走勢還在轉差但法人在買，等相對強弱止穩、尾跡轉向右上再考慮。"));
    }
  }
  const top = RRG_SUMMARY_RULES.planTop;
  const amount = (s: RrgSector) => s.netAmount ?? 0;
  return {
    priority: priority.sort((a, b) => b.ratio - a.ratio).slice(0, top),
    // 法人流入的先列（金額大的在前，讓一句話結論點名的類股一定看得到怎麼處理），其餘依動能
    watch: watch.sort((a, b) => (b.flow === "inflow" ? amount(b) : -Infinity) - (a.flow === "inflow" ? amount(a) : -Infinity) || b.momentum - a.momentum).slice(0, top),
    // 先列賣最多的
    avoid: avoid.sort((a, b) => amount(a) - amount(b)).slice(0, top),
    rules: RRG_PLAN_RULES,
  };
}

export function buildRrgSummary(items: RrgSummaryItem[], funds: SectorFunds | null, exchange: "TWSE" | "TPEX" = "TWSE"): RrgSummary {
  const minAmount = RRG_SUMMARY_RULES.flowMinAmount[exchange];
  const sectors = items.filter((i) => i.tail.length > 0).map((i) => toSector(i, funds, minAmount));
  const days = funds?.days ?? 0;
  const n = RRG_SUMMARY_RULES.conclusionTop;
  const by = (q: RrgQuadrant, cmp: (a: RrgSector, b: RrgSector) => number) => sectors.filter((s) => s.quadrant === q).sort(cmp).slice(0, n);
  const conclusions: RrgConclusion[] = [
    { key: "strongest", title: "現在最強", reason: "相對大盤走強而且還在變強（領先象限），依相對強度排序", items: by("leading", (a, b) => b.ratio - a.ratio) },
    { key: "rising", title: "正在轉強", reason: "還在相對大盤走弱，但力道回升中（改善象限、這週動能仍在上升），依相對動能排序", items: sectors.filter((s) => s.quadrant === "improving" && s.momentumChange >= 0).sort((a, b) => b.momentum - a.momentum).slice(0, n) },
    { key: "fading", title: "正在轉弱", reason: "還在相對大盤走強，但力道在退（轉弱象限），動能掉最多的排前面", items: by("weakening", (a, b) => a.momentum - b.momentum) },
    { key: "weakest", title: "最弱", reason: "相對大盤走弱而且還在變弱（落後象限），依相對強度由弱排起", items: by("lagging", (a, b) => a.ratio - b.ratio) },
  ];

  const byRatio = [...sectors].sort((a, b) => b.ratio - a.ratio);
  const strong = byRatio.filter((s) => s.ratio >= 100).slice(0, RRG_SUMMARY_RULES.rankTop);
  const weak = byRatio.filter((s) => s.ratio < 100).reverse().slice(0, RRG_SUMMARY_RULES.rankTop);

  const inflow = sectors.filter((s) => s.flow === "inflow").sort((a, b) => b.netAmount! - a.netAmount!).slice(0, RRG_SUMMARY_RULES.rankTop);
  const outflow = sectors.filter((s) => s.flow === "outflow").sort((a, b) => a.netAmount! - b.netAmount!).slice(0, RRG_SUMMARY_RULES.rankTop);
  const available = sectors.some((s) => s.netAmount != null);

  const names = (list: Array<{ name: string }>) => list.slice(0, 2).map((s) => s.name).join("、");
  let headline: string;
  if (inflow.length && outflow.length) headline = `近 ${days} 日法人資金正從${names(outflow)}轉向${names(inflow)}。`;
  else if (inflow.length) headline = `近 ${days} 日法人資金主要流入${names(inflow)}。`;
  else if (outflow.length) headline = `近 ${days} 日法人資金主要流出${names(outflow)}，還沒看到明顯接手的類股。`;
  else {
    const up = conclusions[0].items.length ? conclusions[0].items : conclusions[1].items;
    const down = conclusions[3].items.length ? conclusions[3].items : conclusions[2].items;
    headline = up.length || down.length ? `相對強勢在${names(up) || "（沒有明顯的）"}，偏弱的是${names(down) || "（沒有明顯的）"}。` : "類股資料還不夠，暫時看不出方向。";
  }

  return {
    headline,
    conclusions,
    strong,
    weak,
    funds: {
      available,
      days,
      instiDate: funds?.instiDate ?? null,
      tradeDate: funds?.tradeDate ?? null,
      inflow,
      outflow,
      note: available
        ? `法人＝近 ${days} 個交易日三大法人買賣超股數×現價的估算（超過 ${minAmount / 1e8} 億才算流入／流出）；成交比重＝最近一個交易日各類股成交值占比。`
        : "法人與成交資料暫時取不到，這次只能看相對強弱，不判斷資金流向。",
    },
    plan: buildPlan(sectors, days),
    outlook: rrgOutlook(items),
    risks: RRG_RISK_NOTES,
  };
}
