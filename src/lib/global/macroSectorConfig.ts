/**
 * 唯一設定（回測腳本 scripts/backtest/macroSector 與正式站 macroSector.ts 共用）。
 * 「總經／跨資產數據變化 → 台股產業相對表現」回測設定（2026-12-25 使用者要求：
 * 「AI也可以自動判斷算出一套標準，當哪個數據有哪些變化時會造成哪個產業或哪些造成甚麼方向流動，可以回測後就推估未來」）。
 * 所有參數事先定好，不依結果調整。
 *
 * - 產業籃子：各產業選 2～6 檔長期上市、流動性好的代表股，等權（Yahoo 還原權息日K）。
 *   限制：用「現在」還存在的大型股＝有存活者偏差；所以只比較「條件期間 vs 該產業平常」的差，不看絕對報酬。
 * - 驅動因子：只用當時已公布的值（Yahoo 市場價落後 1 天、FRED 日資料 2 天、週資料 7 天、月資料 45 天，同 scripts/backtest/macro）。
 * - 訊號：驅動因子近 SIGNAL_DAYS 個交易日的變化，落在「訓練期分布」前 20％＝大漲、後 20％＝大跌。
 * - 結果：產業籃子未來 HORIZON 個交易日報酬減加權指數報酬（超額），再減「該產業整段訓練期的平均超額」（＝異常超額）。
 * - walk-forward：門檻與挑規則只用 TRAIN_END 以前；TEST_START 起只套用、不重估。
 * - 採用標準：訓練期 |t|≥2 且 |平均異常超額|≥1％；樣本外同方向且 |t|≥1.5 才算「已驗證」。
 *   t 用重疊修正（有效樣本＝樣本數 ÷ HORIZON）。
 */
export const SIGNAL_DAYS = 20;
export const HORIZON = 20;
export const TRAIN_START = "2010-01-01";
export const TRAIN_END = "2018-12-31";
export const TEST_START = "2019-01-01";
export const BUCKET_PCT = 0.2;
export const MIN_TRAIN_T = 2;
export const MIN_EFFECT_PCT = 1;
export const MIN_TEST_T = 1.5;

export interface SectorDef {
  id: string;
  name: string;
  symbols: string[];
}

export const SECTORS: SectorDef[] = [
  { id: "semi", name: "半導體", symbols: ["2330.TW", "2303.TW", "2454.TW", "2408.TW", "3034.TW", "2379.TW"] },
  { id: "computer", name: "電腦及週邊", symbols: ["2382.TW", "2357.TW", "2353.TW", "2324.TW", "3231.TW", "2301.TW"] },
  { id: "components", name: "電子零組件", symbols: ["2308.TW", "2327.TW", "3037.TW", "2383.TW", "2368.TW"] },
  { id: "opto", name: "光電", symbols: ["3008.TW", "2409.TW", "3481.TW"] },
  { id: "telecom", name: "電信", symbols: ["2412.TW", "3045.TW", "4904.TW"] },
  { id: "shipping", name: "航運（貨櫃）", symbols: ["2603.TW", "2609.TW", "2615.TW"] },
  { id: "airline", name: "航空", symbols: ["2610.TW", "2618.TW"] },
  { id: "plastics", name: "塑化", symbols: ["1301.TW", "1303.TW", "1326.TW", "6505.TW"] },
  { id: "steel", name: "鋼鐵", symbols: ["2002.TW", "2014.TW", "2027.TW", "2006.TW"] },
  { id: "cement", name: "水泥", symbols: ["1101.TW", "1102.TW"] },
  { id: "bank", name: "銀行", symbols: ["2884.TW", "2886.TW", "2892.TW", "2880.TW", "5880.TW"] },
  { id: "insurance", name: "壽險金控", symbols: ["2882.TW", "2881.TW", "2891.TW"] },
  { id: "cable", name: "電線電纜", symbols: ["1605.TW", "1608.TW", "1609.TW"] },
  { id: "food", name: "食品", symbols: ["1216.TW", "1210.TW", "1227.TW"] },
  { id: "construction", name: "營建", symbols: ["2542.TW", "2548.TW", "5534.TWO"] },
  { id: "textile", name: "紡織", symbols: ["1402.TW", "1476.TW", "1477.TW"] },
  { id: "auto", name: "汽車", symbols: ["2207.TW", "2201.TW", "1319.TW"] },
  { id: "utility", name: "油電燃氣", symbols: ["9908.TW", "8926.TW", "9918.TW", "2616.TW"] },
  { id: "biotech", name: "生技醫療", symbols: ["4105.TWO", "4123.TWO", "1707.TW"] },
  { id: "paper", name: "造紙", symbols: ["1907.TW", "1904.TW"] },
  { id: "tourism", name: "觀光", symbols: ["2707.TW", "2727.TW"] },
  { id: "rubber", name: "橡膠輪胎", symbols: ["2105.TW", "2106.TW"] },
];

export type DriverKind = "ret" | "diff";

export interface DriverDef {
  id: string;
  name: string;
  /** 對應 scripts/backtest/macro 的快取序列 id，或本回測自己抓的 FRED 代碼 */
  series: string;
  source: "yahoo" | "fred";
  freq: "D" | "W" | "M";
  /** ret＝報酬率％；diff＝差值（殖利率、利差、VIX 用點或百分點） */
  kind: DriverKind;
  /** 落後天數（日曆天）：只用 ≤ 決策日−lag 的資料 */
  lagDays: number;
  /** 月資料：用年增率的變化（加速／減速）；月增率類用本身的值 */
  monthly?: "yoyChange" | "level" | "momChange";
  unit: string;
  /** 正式站即時判斷用：Yahoo 代號或 FRED 代碼 */
  live: { kind: "yahoo" | "fred"; code: string };
}

export const DRIVERS: DriverDef[] = [
  { id: "oil", name: "原油（WTI）", series: "WTI", source: "fred", freq: "D", kind: "ret", lagDays: 2, unit: "%", live: { kind: "fred", code: "DCOILWTICO" } },
  { id: "copper", name: "銅", series: "COPPER", source: "yahoo", freq: "D", kind: "ret", lagDays: 1, unit: "%", live: { kind: "yahoo", code: "HG=F" } },
  { id: "gold", name: "黃金", series: "GOLD", source: "yahoo", freq: "D", kind: "ret", lagDays: 1, unit: "%", live: { kind: "yahoo", code: "GC=F" } },
  { id: "dollar", name: "美元指數（廣義）", series: "USD_BROAD", source: "fred", freq: "D", kind: "ret", lagDays: 2, unit: "%", live: { kind: "fred", code: "DTWEXBGS" } },
  { id: "us10y", name: "美國 10 年公債殖利率", series: "DGS10", source: "fred", freq: "D", kind: "diff", lagDays: 2, unit: "百分點", live: { kind: "fred", code: "DGS10" } },
  { id: "curve", name: "殖利率曲線（10 年減 2 年）", series: "T10Y2Y", source: "fred", freq: "D", kind: "diff", lagDays: 2, unit: "百分點", live: { kind: "fred", code: "T10Y2Y" } },
  { id: "vix", name: "VIX 恐慌指數", series: "VIX", source: "fred", freq: "D", kind: "diff", lagDays: 2, unit: "點", live: { kind: "fred", code: "VIXCLS" } },
  { id: "sox", name: "費城半導體", series: "SOX", source: "yahoo", freq: "D", kind: "ret", lagDays: 1, unit: "%", live: { kind: "yahoo", code: "^SOX" } },
  { id: "twd", name: "美元兌台幣（上升＝台幣貶）", series: "USDTWD", source: "fred", freq: "D", kind: "ret", lagDays: 2, unit: "%", live: { kind: "fred", code: "DEXTAUS" } },
  { id: "cpi", name: "美國 CPI 年增率", series: "CPIAUCSL", source: "fred", freq: "M", kind: "diff", lagDays: 45, monthly: "yoyChange", unit: "百分點", live: { kind: "fred", code: "CPIAUCSL" } },
  { id: "pce", name: "美國核心 PCE 年增率", series: "PCEPILFE", source: "fred", freq: "M", kind: "diff", lagDays: 45, monthly: "yoyChange", unit: "百分點", live: { kind: "fred", code: "PCEPILFE" } },
  { id: "unrate", name: "美國失業率", series: "UNRATE", source: "fred", freq: "M", kind: "diff", lagDays: 40, monthly: "momChange", unit: "百分點", live: { kind: "fred", code: "UNRATE" } },
  { id: "retail", name: "美國零售銷售年增率", series: "RSAFS", source: "fred", freq: "M", kind: "diff", lagDays: 45, monthly: "yoyChange", unit: "百分點", live: { kind: "fred", code: "RSAFS" } },
  { id: "claims", name: "美國初領失業金", series: "ICSA", source: "fred", freq: "W", kind: "ret", lagDays: 7, unit: "%", live: { kind: "fred", code: "ICSA" } },
];

/** 這個回測自己要抓、scripts/backtest/macro 沒有的 FRED 序列 */
export const EXTRA_FRED = ["CPIAUCSL", "PCEPILFE", "UNRATE", "RSAFS", "ICSA"];
