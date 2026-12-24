import type { Gauge, GaugeComponent, GaugeLevel, MascotMood } from "./types";

/**
 * 儀表分數的純函式（市場儀表板 market.ts、個股儀表 stock.ts 共用；全部有單元測試）。
 * 所有刻度常數集中在這裡，改刻度只改這一份。
 */

export function clamp(n: number, lo = 0, hi = 100): number {
  return Math.min(hi, Math.max(lo, n));
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 五級切點：<20 極低、<40 偏低、≤60 中性、<80 偏高、其餘極高。 */
export const LEVEL_CUTS = { veryLow: 20, low: 40, high: 60, veryHigh: 80 } as const;

export function scoreLevel(score: number | null): GaugeLevel | null {
  if (score == null || !Number.isFinite(score)) return null;
  if (score < LEVEL_CUTS.veryLow) return "極低";
  if (score < LEVEL_CUTS.low) return "偏低";
  if (score <= LEVEL_CUTS.high) return "中性";
  if (score < LEVEL_CUTS.veryHigh) return "偏高";
  return "極高";
}

/** x 在 values 中的百分位（0～100；同值算一半）。樣本少於 minSamples 回 null。 */
export function percentileRank(values: number[], x: number, minSamples = 20): number | null {
  const v = values.filter((n) => Number.isFinite(n));
  if (v.length < minSamples || !Number.isFinite(x)) return null;
  let below = 0, equal = 0;
  for (const n of v) {
    if (n < x) below++;
    else if (n === x) equal++;
  }
  return round1(((below + equal / 2) / v.length) * 100);
}

/** 線性刻度：value＝0 → 50，value＝±fullScale → 100／0（超過截斷）。 */
export function linearScore(value: number, fullScale: number): number {
  return round1(clamp(50 + (50 * value) / fullScale));
}

/** 組成平均：score 為 null 的組成不參與平均；全部 null 回 null。 */
export function averageScores(components: Array<Pick<GaugeComponent, "score">>): number | null {
  const ok = components.map((c) => c.score).filter((s): s is number => s != null && Number.isFinite(s));
  return ok.length ? round1(ok.reduce((a, b) => a + b, 0) / ok.length) : null;
}

/**
 * 散戶多空比（%）＝ −（三大法人淨未平倉）÷ 契約總未平倉 × 100。
 * 期貨多空口數相等，法人以外的部位就是散戶（自然人＋一般法人）：法人淨空 → 散戶淨多 → 正值。
 * 總未平倉 ≤ 0 或缺資料回 null。
 */
export function retailLongShortRatio(institutionalNetOI: number, totalOI: number | null): number | null {
  if (totalOI == null || !(totalOI > 0) || !Number.isFinite(institutionalNetOI)) return null;
  return Math.round((-institutionalNetOI / totalOI) * 10000) / 100;
}

/** 散戶多空比 → 0～100 分（50＝多空相當；+50% 以上＝100、−50% 以下＝0）。 */
export const RETAIL_RATIO_FULL_SCALE = 50;

// ---------- 個股刻度 ----------

/** 個股融資使用率：分數＝使用率 × 2（50% 以上算極高；20%→40 分、30%→60 分）。 */
export const MARGIN_USE_SCORE_PER_PCT = 2;
/** 個股融券使用率同一套刻度。 */
export const SHORT_USE_SCORE_PER_PCT = 2;
/**
 * 全市場融資使用率遠低於個股（大型權值股限額大、使用率低；2026-12-23 實測 3.23%），用 10 倍：
 * 4%→40 分、6%→60 分、8% 以上極高（本站自訂刻度，尚無多年歷史可校準）。
 */
export const MARKET_MARGIN_USE_SCORE_PER_PCT = 10;
/**
 * 全市場融券使用率極低（2026-12-23 實測 0.08%，當儀表沒有鑑別度），大盤改用券資比（融券÷融資）當分數：
 * 5 倍＝10%→50 分、20% 以上極高（本站自訂刻度）。
 */
export const MARKET_SHORT_TO_MARGIN_SCORE_PER_PCT = 5;

export function usageScore(percent: number, scorePerPct: number): number {
  return round1(clamp(percent * scorePerPct));
}

/** 相對強弱：個股報酬 − 大盤報酬（百分點），±20 個百分點到頂。 */
export const REL_STRENGTH_FULL_SCALE_PP = 20;
/** 法人買賣超占成交量比（%），±20% 到頂。 */
export const INSTITUTIONAL_VOLUME_FULL_SCALE_PCT = 20;
/** 大戶／散戶持股比例的週變化（百分點），±2 到頂。 */
export const HOLDING_WEEK_CHANGE_FULL_SCALE_PP = 2;
/** 融資餘額日增減（%），±5% 到頂。 */
export const MARGIN_DAY_CHANGE_FULL_SCALE_PCT = 5;

// ---------- 大盤刻度 ----------

/** 三大法人現貨買賣超：單日 ±300 億、5 日合計 ±1,000 億到頂。 */
export const MARKET_INST_DAY_FULL_SCALE_YI = 300;
export const MARKET_INST_5D_FULL_SCALE_YI = 1000;
/**
 * 外資台指期淨未平倉單日變化 ±8,000 口到頂。淨未平倉「水位」不計分（外資長期偏空、水位會隨年份漂移，
 * 2026-12-23 為 −98,603 口），只寫在文字裡。
 */
export const FOREIGN_TX_CHANGE_FULL_SCALE = 8_000;
/** 全市場融資餘額近 5 日變化 ±3% 到頂（恐懼指數組成；尚無 1 年歷史，用固定刻度）。 */
export const MARKET_MARGIN_5D_FULL_SCALE_PCT = 3;
/** 指數動能分數與市場寬度分數相差這麼多以上，恐懼指數 summary 點出背離。 */
export const BREADTH_DIVERGENCE_GAP = 25;
/** 加權指數漲跌幅 ±5% 到頂（大盤指數儀表指針）。 */
export const INDEX_CHANGE_FULL_SCALE_PCT = 5;

// ---------- 推薦度 ----------

/**
 * 本站評等 → 推薦度（0～100）。只做換算，評等本身一律來自 getStockRating()（唯一來源）。
 * - 建議買進：依本站把握程度 高 90／中 78／低 66
 * - 舊紀錄「等回檔再買」：55
 * - 先不要買：15 ＋ 5×支持面向 − 3×不支持面向，限制在 5～40（越接近改判越高）
 */
export const RECOMMEND_SCORE = { buyHigh: 90, buyMid: 78, buyLow: 66, pullback: 55, avoidBase: 15, avoidMin: 5, avoidMax: 40 } as const;

export function recommendScore(input: {
  code: "buy" | "buy-on-pullback" | "avoid";
  confidence: "高" | "中" | "低" | null;
  supportCount: number;
  againstCount: number;
}): number {
  if (input.code === "buy") {
    return input.confidence === "高" ? RECOMMEND_SCORE.buyHigh : input.confidence === "低" ? RECOMMEND_SCORE.buyLow : RECOMMEND_SCORE.buyMid;
  }
  if (input.code === "buy-on-pullback") return RECOMMEND_SCORE.pullback;
  return clamp(RECOMMEND_SCORE.avoidBase + 5 * input.supportCount - 3 * input.againstCount, RECOMMEND_SCORE.avoidMin, RECOMMEND_SCORE.avoidMax);
}

// ---------- 吉祥物 ----------

const MOODS: MascotMood[] = ["panic", "worried", "calm", "happy", "excited"];

export function moodFromScore(score: number | null): MascotMood {
  if (score == null) return "calm";
  if (score < LEVEL_CUTS.veryLow) return "panic";
  if (score < LEVEL_CUTS.low) return "worried";
  if (score <= LEVEL_CUTS.high) return "calm";
  if (score < LEVEL_CUTS.veryHigh) return "happy";
  return "excited";
}

/** 大盤單日漲跌 ±2% 以上，表情往同方向移一級。 */
export const MASCOT_INDEX_SHIFT_PCT = 2;

const MARKET_LINES: Record<MascotMood, string> = {
  panic: "大家嚇壞了～先抱緊現金，別急著接刀喔！",
  worried: "大家有點怕怕的，先別追高喔～",
  calm: "市場心情普普，照自己的計畫慢慢來就好～",
  happy: "氣氛不錯唷！記得分批進場，別一次衝太滿～",
  excited: "大家超嗨的！越熱越要記得設好停利喔～",
};

export function marketMascot(fearScore: number | null, indexChangePct: number | null): { mood: MascotMood; line: string } {
  let i = MOODS.indexOf(moodFromScore(fearScore));
  if (indexChangePct != null && indexChangePct <= -MASCOT_INDEX_SHIFT_PCT) i = Math.max(0, i - 1);
  if (indexChangePct != null && indexChangePct >= MASCOT_INDEX_SHIFT_PCT) i = Math.min(MOODS.length - 1, i + 1);
  const mood = MOODS[i];
  return { mood, line: MARKET_LINES[mood] };
}

const STOCK_LINES: Record<MascotMood, string> = {
  panic: "這檔現在狀況不太妙，先站旁邊看看比較安心～",
  worried: "這檔有點弱弱的，先別急著買喔～",
  calm: "這檔表現普普，耐心等更好的訊號吧～",
  happy: "這檔看起來不錯唷！記得照價位分批來～",
  excited: "這檔超有精神！但追高前先想好停損喔～",
};

/** 個股吉祥物：推薦度（權重 2）＋相對強弱（權重 1）的加權平均；都沒有時用 calm。 */
export function stockMascot(recommend: number | null, relStrength: number | null): { mood: MascotMood; line: string } {
  const parts: Array<[number, number]> = [];
  if (recommend != null) parts.push([recommend, 2]);
  if (relStrength != null) parts.push([relStrength, 1]);
  const score = parts.length ? parts.reduce((s, [v, w]) => s + v * w, 0) / parts.reduce((s, [, w]) => s + w, 0) : null;
  const mood = moodFromScore(score);
  return { mood, line: STOCK_LINES[mood] };
}

// ---------- 組裝 ----------

/** 台北時間 YYYY-MM-DD HH:mm。 */
export function taipeiStamp(date = new Date()): string {
  return new Date(date.getTime() + 8 * 60 * 60_000).toISOString().slice(0, 16).replace("T", " ");
}

export function fmtNum(n: number, digits = 0): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function signed(n: number, digits = 0): string {
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtNum(Math.abs(n), digits)}`;
}

/** 依分數補上 level；score 為 null 時 level 也是 null。 */
export function makeGauge(g: Omit<Gauge, "level">): Gauge {
  return { ...g, level: scoreLevel(g.score) };
}
