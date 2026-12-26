/**
 * 投信投顧公會（SITCA）「基金投資明細-月前十大」的投信公司清單（純資料，2026-12-27 從
 * https://www.sitca.org.tw/ROC/Industry/IN2629.aspx?pid=IN22601_04 的公司下拉選單抄錄，36 家）。
 * prefixes：基金名稱開頭（依類型查詢時表格只有基金名稱，用開頭判斷是哪一家；公會選單寫「滙豐」、基金名稱寫「匯豐」所以兩個都列）。
 * 比對時長的開頭優先（trustHoldings.ts companyOfFund 依長度排序），不靠這裡的順序。
 * 邏輯在 trustHoldings.ts。
 */
export interface SitcaCompany {
  id: string;
  name: string;
  prefixes: string[];
}

export const SITCA_COMPANIES: SitcaCompany[] = [
  { id: "A0001", name: "兆豐投信", prefixes: ["兆豐"] },
  { id: "A0003", name: "第一金投信", prefixes: ["第一金"] },
  { id: "A0004", name: "滙豐投信", prefixes: ["滙豐", "匯豐"] },
  { id: "A0005", name: "元大投信", prefixes: ["元大"] },
  { id: "A0006", name: "景順投信", prefixes: ["景順"] },
  { id: "A0007", name: "瀚亞投信", prefixes: ["瀚亞"] },
  { id: "A0008", name: "玉山投信", prefixes: ["玉山"] },
  { id: "A0009", name: "統一投信", prefixes: ["統一"] },
  { id: "A0010", name: "富邦投信", prefixes: ["富邦"] },
  { id: "A0011", name: "摩根投信", prefixes: ["摩根"] },
  { id: "A0012", name: "華南永昌投信", prefixes: ["華南永昌"] },
  { id: "A0015", name: "瑞銀投信", prefixes: ["瑞銀"] },
  { id: "A0016", name: "群益投信", prefixes: ["群益"] },
  { id: "A0017", name: "台中銀投信", prefixes: ["台中銀"] },
  { id: "A0018", name: "聯博投信", prefixes: ["聯博"] },
  { id: "A0021", name: "大都會投信", prefixes: ["大都會"] },
  { id: "A0022", name: "復華投信", prefixes: ["復華"] },
  { id: "A0025", name: "永豐投信", prefixes: ["永豐"] },
  { id: "A0026", name: "中國信託投信", prefixes: ["中國信託", "中信"] },
  { id: "A0027", name: "宏利投信", prefixes: ["宏利"] },
  { id: "A0031", name: "貝萊德投信", prefixes: ["貝萊德"] },
  { id: "A0032", name: "野村投信", prefixes: ["野村"] },
  { id: "A0033", name: "聯邦投信", prefixes: ["聯邦"] },
  { id: "A0035", name: "東方匯理投信", prefixes: ["東方匯理"] },
  { id: "A0036", name: "安聯投信", prefixes: ["安聯"] },
  { id: "A0037", name: "國泰投信", prefixes: ["國泰"] },
  { id: "A0038", name: "富達投信", prefixes: ["富達"] },
  { id: "A0040", name: "德銀遠東投信", prefixes: ["德銀遠東"] },
  { id: "A0041", name: "凱基投信", prefixes: ["凱基"] },
  { id: "A0042", name: "施羅德投信", prefixes: ["施羅德"] },
  { id: "A0043", name: "街口投信", prefixes: ["街口"] },
  { id: "A0045", name: "富蘭克林華美投信", prefixes: ["富蘭克林華美", "富蘭克林"] },
  { id: "A0047", name: "台新投信", prefixes: ["台新"] },
  { id: "A0048", name: "合庫投信", prefixes: ["合庫"] },
  { id: "A0049", name: "大華銀投信", prefixes: ["大華銀"] },
  { id: "A0050", name: "路博邁投信", prefixes: ["路博邁"] },
];

/**
 * 只查國內投資的股票型基金（台股持股才有意義）：國內股票型、國內指數股票型 ETF（股票型）、國內主動式 ETF（股票型）。
 * 依類型查一次就涵蓋所有投信（每月共 3 次請求），比逐家查（36 次）省很多。
 */
export const SITCA_FUND_CLASSES: Array<{ id: string; label: string }> = [
  { id: "AA1", label: "國內股票型基金" },
  { id: "AH11", label: "國內股票型 ETF" },
  { id: "AL11", label: "國內主動式股票 ETF" },
];
