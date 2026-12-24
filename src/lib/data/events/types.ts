/**
 * 事件與風險資料型別（注意股／處置股、除權息、財報與月營收期限、法說會、當沖比、借券賣出）。
 * 純型別檔，解析在 parse.ts、規則與門檻在 risk.ts、抓取與快取在 fetch.ts、對外入口在 index.ts。
 */

/** 上市（證交所）或上櫃（櫃買中心）。 */
export type TwBoard = "TWSE" | "TPEx";

/** 處置措施摘要（從官方「處置內容」文字萃取，原文另存 detail）。 */
export interface DisposalMeasures {
  /** 人工管制撮合的間隔（分鐘），例如 5、20、25；找不到就沒有。 */
  matchIntervalMin?: number;
  /** 預收款券：all＝每筆委託都要；threshold＝單筆或累計達一定張數才要。 */
  prepay?: "all" | "threshold";
  /** threshold 時的門檻文字，例如「單筆 10 張或累計 30 張以上」。 */
  prepayThreshold?: string;
  /** 信用交易要收足融資自備款／融券保證金。 */
  creditFullMargin?: boolean;
}

export interface DisposalStock {
  symbol: string;
  name: string;
  board: TwBoard;
  /** 公告日 YYYY-MM-DD */
  announcedDate: string;
  /** 處置起日 YYYY-MM-DD */
  startDate: string;
  /** 處置迄日 YYYY-MM-DD */
  endDate: string;
  /** 處置原因（官方原文短句，例如「連續三次」「連續3個營業日」） */
  reason: string;
  /** 第幾次處置（官方有寫才有）；第二次處置的管制較嚴（約每 20～25 分鐘撮合一次）。 */
  round?: number;
  measures: DisposalMeasures;
  /** 給畫面用的一句話措施摘要，例如「約每 5 分鐘撮合一次、單筆 10 張或累計 30 張以上預收款券」。 */
  measuresText: string;
}

export interface AttentionStock {
  symbol: string;
  name: string;
  board: TwBoard;
  /** 公布日 YYYY-MM-DD */
  date: string;
  /** 注意交易資訊（官方原文） */
  reason: string;
  /** 累計次數（證交所有提供） */
  count?: number;
}

export interface ExDividendEvent {
  symbol: string;
  name: string;
  board: TwBoard;
  /** 除權息交易日 YYYY-MM-DD */
  date: string;
  /** 除權／除息／除權息 */
  kind: "除權" | "除息" | "除權息";
  /** 每股現金股利（元）；尚未公告或不適用就沒有 */
  cashDividend?: number;
  /** 每股配股數（股，例如 0.1＝每千股配 100 股）；沒有就沒有 */
  stockDividendRatio?: number;
}

export interface InvestorConference {
  symbol: string;
  name: string;
  board: TwBoard;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm（官方有寫才有） */
  time?: string;
  place?: string;
  summary?: string;
}

export interface DayTradeStat {
  symbol: string;
  board: TwBoard;
  /** 資料日 YYYY-MM-DD */
  date: string;
  /** 當日沖銷成交股數 */
  dayTradeShares: number;
  /** 當沖比（0～100，％）＝當沖成交股數÷當日成交股數；成交量取不到或日期不一致就沒有 */
  ratioPct?: number;
  /** 若官方暫停「先賣後買」當沖，這裡是官方註記文字 */
  suspension?: string;
}

export interface SblShortStat {
  symbol: string;
  board: TwBoard;
  /** 資料日 YYYY-MM-DD */
  date: string;
  /** 借券賣出前日餘額（股） */
  prevBalance: number;
  /** 借券賣出當日餘額（股） */
  balance: number;
  /** 當日借券賣出（股） */
  sold: number;
  /** 當日還券（股） */
  returned: number;
}

/** 依法最晚公布期限（財報或月營收）。 */
export interface FilingDeadline {
  kind: "monthlyRevenue" | "financialReport";
  /** YYYY-MM-DD */
  date: string;
  /** 例如「115年11月營收」「115年度年報」 */
  period: string;
  /** 畫面用：「依法最晚 2027/01/11 前公布（115年12月營收）」 */
  label: string;
}

export type RiskLevel = "danger" | "warn" | "info";

export interface EventWarning {
  level: RiskLevel;
  code: "disposal" | "disposalUpcoming" | "attention" | "dayTradeHot" | "dayTradeHigh" | "sblSurge" | "exDividendSoon";
  text: string;
}

/** 清單卡片用的精簡風險旗標（建議清單、模擬組合共用）。 */
export interface StockRiskFlag {
  symbol: string;
  disposal?: Pick<DisposalStock, "startDate" | "endDate" | "measuresText" | "round"> & { upcoming: boolean };
  attention?: Pick<AttentionStock, "date" | "reason">;
}
