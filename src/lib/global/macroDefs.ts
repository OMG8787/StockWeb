/**
 * 總經指標清單（純資料）。美國與歐日利率來自 FRED（免費金鑰已設定），台灣 GDP 來自主計總處、PMI 來自國發會開放資料。
 * 沒有免費來源、照實列在 MACRO_UNAVAILABLE：美國 ISM PMI（需授權）、市場預期值。
 */
export const MACRO_GROUPS = { inflation: "通膨", rate: "央行利率", bond: "公債", job: "就業", growth: "經濟成長" } as const;
export type MacroGroup = keyof typeof MACRO_GROUPS;

export interface GlobalMacroDef {
  key: string;
  seriesId: string;
  name: string;
  group: MacroGroup;
  frequency: "每日" | "每週" | "每月" | "每季";
  unit: "%" | "萬人";
  /** yoy＝較去年同月 %；mom＝較上月 %；diff＝較上期增減；level＝原值 */
  transform: "yoy" | "mom" | "diff" | "level";
  /** 原值乘上這個倍數（例如千人 → 萬人） */
  scale?: number;
  /** 上升時的一般解讀 */
  upMeans: string;
  downMeans: string;
  /** 數值本身是負的時候的解讀（例如就業人數減少） */
  negativeMeans?: string;
}

const INFLATION = { upMeans: "通膨升溫，降息空間變小，成長股評價受壓", downMeans: "通膨降溫，降息空間變大，有利股市與債市" };

// CPI 年增率用未經季節調整的指數：勞工統計局公布、新聞報導的年增率都是這個（2026-11：3.68%；季調算出來是 3.73%）
export const GLOBAL_MACRO: GlobalMacroDef[] = [
  { key: "cpi", seriesId: "CPIAUCNS", name: "美國 CPI 年增率", group: "inflation", frequency: "每月", unit: "%", transform: "yoy", ...INFLATION },
  { key: "coreCpi", seriesId: "CPILFENS", name: "美國核心 CPI 年增率", group: "inflation", frequency: "每月", unit: "%", transform: "yoy", ...INFLATION },
  { key: "pce", seriesId: "PCEPI", name: "美國 PCE 年增率", group: "inflation", frequency: "每月", unit: "%", transform: "yoy", ...INFLATION },
  { key: "corePce", seriesId: "PCEPILFE", name: "美國核心 PCE 年增率（聯準會最看重）", group: "inflation", frequency: "每月", unit: "%", transform: "yoy", ...INFLATION },
  { key: "fed", seriesId: "DFEDTARU", name: "美國聯準會利率上限", group: "rate", frequency: "每日", unit: "%", transform: "level", upMeans: "升息，資金成本上升", downMeans: "降息，資金較寬鬆" },
  { key: "ecb", seriesId: "ECBDFR", name: "歐洲央行存款利率", group: "rate", frequency: "每日", unit: "%", transform: "level", upMeans: "升息，歐元偏強", downMeans: "降息，歐元偏弱" },
  { key: "boj", seriesId: "IRSTCI01JPM156N", name: "日本隔夜拆款利率（月平均）", group: "rate", frequency: "每月", unit: "%", transform: "level", upMeans: "升息，日圓偏強，借日圓投資的資金可能撤回", downMeans: "利率下降，日圓偏弱" },
  { key: "us2yFred", seriesId: "DGS2", name: "美國 2 年期公債殖利率", group: "bond", frequency: "每日", unit: "%", transform: "level", upMeans: "市場預期利率較高", downMeans: "市場預期降息" },
  { key: "us10yFred", seriesId: "DGS10", name: "美國 10 年期公債殖利率", group: "bond", frequency: "每日", unit: "%", transform: "level", upMeans: "長期資金成本上升，成長股受壓", downMeans: "長期資金成本下降，成長股有支撐" },
  { key: "curve", seriesId: "T10Y2Y", name: "美債殖利率曲線（10 年減 2 年）", group: "bond", frequency: "每日", unit: "%", transform: "level", upMeans: "曲線變陡", downMeans: "曲線變平；低於 0 是倒掛，過去常出現在衰退之前" },
  { key: "unemployment", seriesId: "UNRATE", name: "美國失業率", group: "job", frequency: "每月", unit: "%", transform: "level", upMeans: "就業轉弱，降息機會增加，但景氣有疑慮", downMeans: "就業仍強，降息較不急" },
  { key: "payrolls", seriesId: "PAYEMS", name: "美國非農新增就業", group: "job", frequency: "每月", unit: "萬人", transform: "diff", scale: 0.1, upMeans: "就業增加較多，景氣較強、降息較不急", downMeans: "就業增加較少，降息機會增加", negativeMeans: "就業人數減少，就業轉弱，降息機會增加" },
  { key: "claims", seriesId: "ICSA", name: "美國初領失業金人數", group: "job", frequency: "每週", unit: "萬人", transform: "level", scale: 0.0001, upMeans: "裁員增加，就業轉弱", downMeans: "裁員減少，就業穩定" },
  { key: "usGdp", seriesId: "A191RL1Q225SBEA", name: "美國實質 GDP 成長（季增年率）", group: "growth", frequency: "每季", unit: "%", transform: "level", upMeans: "經濟成長加快", downMeans: "經濟成長放慢" },
  { key: "retail", seriesId: "RSAFS", name: "美國零售銷售月增率", group: "growth", frequency: "每月", unit: "%", transform: "mom", upMeans: "消費較強", downMeans: "消費轉弱" },
];

export const MACRO_UNAVAILABLE = [
  "美國 ISM 製造業／服務業 PMI：需付費授權，沒有免費來源",
  "市場預期值：沒有免費來源，行事曆改跟前一期比較",
];

/**
 * 台灣央行重貼現率：沒有免費的即時 API，照央行公告手動更新。
 * 來源：中央銀行 115.12.17 公告（https://www.cbc.gov.tw/tw/cp-459-197371-069c9-1.html）。
 * 下次會議過後沒有更新時，畫面會自動標示「可能已調整」。
 */
export const TW_POLICY_RATE = { value: 2.125, prev: 2, since: "2026-12-18", nextReview: "2027-03-18" };
