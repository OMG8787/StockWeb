/**
 * 市場儀表板與個股儀表的共用資料格式（2026-12-24 使用者要求：主力動向、散戶指數、恐懼指數、大盤指數、
 * 比較指數、推薦度、融資融券使用率；畫面要動態可愛、API 要讓 Muse 撈得到）。
 *
 * 分工約定：資料層（src/lib/indicators/*、/api/indicators/*）只產生這些型別；畫面（components）只讀這些型別。
 * 所有分數、等級、解說句都由程式算好，畫面與 AI 只負責呈現，不自己重算（CLAUDE.md「程式決定、AI 只解說」）。
 */

/** 0～100 分數對應的五級；null＝資料暫缺。 */
export type GaugeLevel = "極低" | "偏低" | "中性" | "偏高" | "極高";

/** 吉祥物表情（畫面依此換表情；由資料層依整體分數決定，畫面不自己判斷）。 */
export type MascotMood = "panic" | "worried" | "calm" | "happy" | "excited";

export type GaugeKey =
  | "fear" // 恐懼指數（0＝極度恐懼、100＝極度貪婪）
  | "retail" // 散戶指數（越高＝散戶越積極做多／持股越多）
  | "mainForce" // 主力動向（越高＝法人＋大戶越偏買）
  | "marginUse" // 融資使用率（%）
  | "shortUse" // 融券使用率（%）／券資比
  | "index" // 大盤指數（加權）
  | "relStrength" // 比較指數：相對大盤強弱（50＝跟大盤一樣）
  | "recommend"; // 推薦度（本站評等換算）

export interface GaugeComponent {
  label: string;
  /** 0～100；null＝這個組成資料暫缺（不參與平均）。 */
  score: number | null;
  /** 給人看的原始數字，例如「Put/Call 112%」「近 5 日外資 +3.2 億」。 */
  text: string;
}

/** 這個儀表目前對什麼偏多或偏空（global/fundFlow.ts gaugeImpact，固定規則） */
export interface GaugeImpact {
  tone: "利多" | "利空" | "中性";
  target: string;
  text: string;
}

export interface Gauge {
  key: GaugeKey;
  /** 顯示名稱，例如「恐懼指數」。 */
  label: string;
  /** 0～100 標準化分數，畫面畫儀表指針用；null＝資料暫缺。 */
  score: number | null;
  level: GaugeLevel | null;
  /** 主要原始數字（例如 融資使用率 13.44%、加權 37,927.16），沒有就省略。 */
  raw?: { value: number; unit: string; text: string };
  /** 較上一期的變化（同單位），沒有就省略。 */
  change?: { value: number; text: string };
  /** 一句話解說（程式產生，繁中），例如「散戶偏多，反向指標偏空」。 */
  summary: string;
  /** 資料日期或時間（台北，YYYY-MM-DD 或 YYYY-MM-DD HH:mm）；null＝未知。 */
  asOf: string | null;
  frequency: "即時" | "每日" | "每週";
  /** 資料來源簡稱，例如「期交所」「集保結算所」「本站計算」。 */
  source: string;
  /** 利多利空（只有市場儀表板有） */
  impact?: GaugeImpact;
  /** 組成項目（合成指標才有）。 */
  components?: GaugeComponent[];
}

export interface MarketDashboard {
  market: "TW";
  /** 產生時間（ISO）。 */
  generatedAt: string;
  gauges: Gauge[];
  mascot: { mood: MascotMood; line: string };
}

export interface StockGauges {
  symbol: string;
  name: string;
  market: "TW" | "US";
  generatedAt: string;
  /** 美股沒有的指標（例如集保散戶、融資）直接不放，不用 null 充數。 */
  gauges: Gauge[];
  mascot: { mood: MascotMood; line: string };
}
