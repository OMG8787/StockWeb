import { LEVEL_CUTS } from "@/lib/indicators/score";
import type { Gauge, GaugeImpact, MarketDashboard } from "@/lib/indicators/types";
import type { SectorRrg } from "@/lib/data/sectorIndices";
import type { GlobalItem } from "./markets";

/**
 * 市場儀表板的「利多利空」與「資金往哪裡走」結論（純函式，固定規則、不用 AI）。
 * 部位建議以大盤閘門（weakMarketPauseText）為準：本站暫停新推薦時，這裡不可以叫人加碼，結論才會跟今日建議一致。
 */

/** 每個儀表對什麼偏多或偏空；分數切點跟儀表等級同一組常數 */
export function gaugeImpact(g: Gauge): GaugeImpact | null {
  if (g.score == null) return null;
  const s = g.score;
  const hi = s > LEVEL_CUTS.high;
  const lo = s < LEVEL_CUTS.low;
  switch (g.key) {
    case "fear":
      if (s < LEVEL_CUTS.veryLow) return { tone: "利多", target: "中長線分批", text: "極度恐懼時常接近賣壓末段，但要等止跌" };
      if (s >= LEVEL_CUTS.veryHigh) return { tone: "利空", target: "短線追高", text: "過度樂觀，容易拉回" };
      return { tone: "中性", target: "大盤", text: "情緒沒有到極端，不構成買賣理由" };
    case "retail":
      if (hi) return { tone: "利空", target: "短線追高", text: "散戶偏多是反向警訊，追高容易套牢" };
      if (lo) return { tone: "利多", target: "大盤籌碼", text: "散戶退場，籌碼較穩" };
      return { tone: "中性", target: "大盤籌碼", text: "散戶沒有明顯偏向" };
    case "mainForce":
      if (hi) return { tone: "利多", target: "權值股、法人買超族群", text: "法人偏買" };
      if (lo) return { tone: "利空", target: "權值股、法人賣超族群", text: "法人偏賣" };
      return { tone: "中性", target: "權值股", text: "法人沒有明顯方向" };
    case "marginUse":
      if (hi) return { tone: "利空", target: "融資高的中小型股", text: "借錢買股的多，下跌時容易引發斷頭賣壓" };
      if (lo) return { tone: "利多", target: "大盤籌碼", text: "槓桿不重，下跌時斷頭賣壓較小" };
      return { tone: "中性", target: "大盤籌碼", text: "槓桿在一般水準" };
    case "shortUse":
      if (hi) return { tone: "中性", target: "融券多的個股", text: "看空的人多，但也可能被迫回補而推升股價" };
      return { tone: "中性", target: "大盤", text: "放空不多，沒有明顯軋空力道" };
    case "index": {
      const c = g.change?.value;
      if (c == null || c === 0) return { tone: "中性", target: "大盤", text: "大盤持平" };
      return c > 0 ? { tone: "利多", target: "大盤短線", text: "今天上漲；一天的漲跌不代表趨勢" } : { tone: "利空", target: "大盤短線", text: "今天下跌；一天的漲跌不代表趨勢" };
    }
    default:
      return null;
  }
}

export interface FundFlow {
  generatedAt: string;
  stance: "保守" | "中性" | "偏積極";
  headline: string;
  /** 建議方向：類股／避險／現金 */
  directions: Array<{ kind: "現金" | "類股" | "避險"; text: string }>;
  reasons: string[];
  risks: string[];
  position: string;
  note: string;
}

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;

export function buildFundFlow(input: { dashboard: MarketDashboard; pause: string | null; rrg: SectorRrg | null; global: GlobalItem[] }): FundFlow {
  const { dashboard, pause, rrg, global } = input;
  const g = new Map(dashboard.gauges.map((x) => [x.key, x]));
  const score = (k: "fear" | "retail" | "mainForce" | "marginUse") => g.get(k)?.score ?? null;
  const by = new Map(global.map((x) => [x.key, x]));
  const reasons: string[] = [];
  const risks: string[] = [];
  const directions: FundFlow["directions"] = [];

  if (pause) reasons.push(pause);
  for (const k of ["mainForce", "retail", "marginUse", "fear"] as const) {
    const x = g.get(k);
    const im = x && gaugeImpact(x);
    if (x && im && x.score != null) reasons.push(`${x.label} ${Math.round(x.score)}（${x.level}）：${im.text}`);
  }

  // 積極度：法人方向為主，散戶過熱與極度樂觀扣分；閘門關閉時一律保守
  const main = score("mainForce");
  const retail = score("retail");
  const fear = score("fear");
  let points = 0;
  if (main != null) points += main > LEVEL_CUTS.high ? 1 : main < LEVEL_CUTS.low ? -1 : 0;
  if (retail != null && retail > LEVEL_CUTS.high) points -= 1;
  if (fear != null && fear >= LEVEL_CUTS.veryHigh) points -= 1;
  if (fear != null && fear < LEVEL_CUTS.veryLow) points -= 1;
  const known = main != null;
  const stance: FundFlow["stance"] = pause || points < 0 ? "保守" : known && points > 0 ? "偏積極" : "中性";

  const strong = (rrg?.items ?? []).filter((i) => i.quadrant === "leading");
  const rising = (rrg?.items ?? []).filter((i) => i.quadrant === "improving");
  const top = (list: typeof strong) =>
    [...list].sort((a, b) => (b.weekChangePercent ?? 0) - (a.weekChangePercent ?? 0)).slice(0, 4)
      .map((i) => (i.weekChangePercent == null ? i.name : `${i.name}（週 ${pct(i.weekChangePercent)}）`)).join("、");
  if (stance === "保守") directions.push({ kind: "現金", text: pause ? "先保留現金，等加權指數站回 60 日均線" : "先保留較多現金，等訊號轉好" });
  if (strong.length) directions.push({ kind: "類股", text: `比大盤強且還在變強：${top(strong)}${pause ? "。先列入觀察，還不是買進時機" : ""}` });
  if (rising.length) directions.push({ kind: "類股", text: `比大盤弱但正在轉強：${top(rising)}` });

  const vix = by.get("vix");
  const gold = by.get("gold");
  if (vix?.change != null && vix.twImpact?.tone === "利空") risks.push(`VIX ${vix.price}，今天 ${pct(vix.change)}：美股避險情緒升高`);
  if (gold?.changes.m1 != null && gold.changes.m1 > 0 && stance === "保守") directions.push({ kind: "避險", text: `黃金近 1 個月 ${pct(gold.changes.m1)}，避險資產相對有撐` });
  for (const k of ["sox", "us10y", "dxy", "brent"]) {
    const x = by.get(k);
    if (x?.twImpact?.tone === "利空" && x.change != null) risks.push(`${x.name}今天 ${x.isRate ? `${x.change > 0 ? "+" : ""}${x.change.toFixed(2)} 個百分點` : pct(x.change)}：${x.twImpact.text}`);
  }
  if (retail != null && retail > LEVEL_CUTS.high) risks.push("散戶偏多時追高，拉回幅度常較大");
  if (!risks.length) risks.push("目前沒有特別突出的外部風險，但盤勢可能隨時改變");
  if (!known) risks.push("主力動向資料暫缺，這份結論的把握較低");

  return {
    generatedAt: new Date().toISOString(),
    stance,
    headline: pause
      ? "資金先留在手上：大盤還在季線之下，等站回再進場"
      : stance === "保守" ? "偏保守：追高風險大於機會" : stance === "偏積極" ? "法人偏買、散戶不過熱：可以順著強勢類股分批布局" : "方向不明：挑強勢類股、小量分批",
    directions,
    reasons,
    risks,
    position: pause
      ? "不新增買進；手上持股照各自的出場價處理"
      : stance === "保守" ? "新買進減量、分批，不追高" : stance === "偏積極" ? "可分批買進本站「建議買進」的股票，不追高、先設好出場價" : "小量分批，不追高、先設好出場價",
    note: "依固定規則由程式計算，跟今日建議用同一個大盤條件；這是方向參考，個股買賣以本站評等為準。",
  };
}
