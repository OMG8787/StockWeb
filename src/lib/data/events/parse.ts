/**
 * 事件資料的純解析函式（無 I/O，單元測試用存下來的真實樣本：src/__tests__/fixtures/events/）。
 *
 * 官方來源（2026-12-24 實際抓取確認格式）：
 * - 證交所 處置股：https://www.twse.com.tw/rwd/zh/announcement/punish?response=json&startDate=&endDate=
 * - 證交所 注意股：https://www.twse.com.tw/rwd/zh/announcement/notice?response=json&startDate=&endDate=
 * - 證交所 除權除息預告：https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL
 * - 證交所 當沖標的及成交量值：https://www.twse.com.tw/rwd/zh/dayTrading/TWTB4U?response=json&date=&selectType=All
 * - 證交所 融券借券賣出餘額：https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U?response=json&date=
 * - 櫃買 處置／注意／除權息預告／借券：https://www.tpex.org.tw/openapi/v1/ 的 tpex_disposal_information、
 *   tpex_trading_warning_information、tpex_exright_prepost、tpex_margin_sbl
 * - 櫃買 當沖統計（個股）：https://www.tpex.org.tw/www/zh-tw/intraday/stat?type=Daily&response=json
 * - 公開資訊觀測站 法說會：https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1（POST TYPEK=sii|otc、year、month）
 */
import type {
  AttentionStock,
  DayTradeStat,
  DisposalMeasures,
  DisposalStock,
  ExDividendEvent,
  InvestorConference,
  SblShortStat,
  TwBoard,
} from "./types";

/**
 * 官方公告文字轉純文字：證交所注意股原因會夾 HTML（例如 `<font color='#FF0000'>`），直接顯示在頁面、API、每日布告欄都會出現標籤
 * （2026-12-29 每日布告欄實測）。去掉標籤、常見實體、多餘空白。
 */
export function plainText(v: unknown): string {
  return String(v ?? "")
    .replace(/<[^>]*>?/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** 「1151223」「115/12/23」「115.12.23」「115年12月23日」→ 2026-12-23；認不得回 undefined。 */
export function rocToIso(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  let m = s.match(/^(\d{2,3})(\d{2})(\d{2})$/);
  if (!m) m = s.match(/^(\d{2,3})\s*[/.年-]\s*(\d{1,2})\s*[/.月-]\s*(\d{1,2})/);
  if (!m) return undefined;
  const y = Number(m[1]) + 1911;
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return undefined;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

/** 處置期間「115/12/21～115/12/28」「1151224~1151231」→ [起, 迄]。 */
export function parseRocPeriod(raw: string | undefined): [string, string] | undefined {
  if (!raw) return undefined;
  const parts = raw.split(/[～~]/).map((p) => rocToIso(p));
  if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined;
  return [parts[0], parts[1]];
}

const CN_DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 「二」「十」「二十五」「25」→ 數字（處置文字裡的分鐘數、張數）。 */
export function parseCnNumber(raw: string): number | undefined {
  const s = raw.trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (!/^[零〇一二兩三四五六七八九十百]+$/.test(s)) return undefined;
  let total = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === "百") {
      total += (cur || 1) * 100;
      cur = 0;
    } else if (ch === "十") {
      total += (cur || 1) * 10;
      cur = 0;
    } else {
      cur = CN_DIGITS[ch];
    }
  }
  return total + cur;
}

/** 從官方處置內容文字萃取措施（撮合間隔、預收款券、信用交易）。 */
export function parseDisposalMeasures(detail: string): DisposalMeasures {
  const text = detail.replace(/\s+/g, "");
  const out: DisposalMeasures = {};
  const interval = text.match(/約每([0-9零〇一二兩三四五六七八九十]+)分鐘撮合一次/);
  if (interval) out.matchIntervalMin = parseCnNumber(interval[1]);
  if (/收取全部之買進價金或賣出證券/.test(text)) {
    const th = text.match(/單筆達([0-9零〇一二兩三四五六七八九十百]+)交易單位.*?累積達([0-9零〇一二兩三四五六七八九十百]+)交易單位/);
    if (th) {
      out.prepay = "threshold";
      out.prepayThreshold = `單筆 ${parseCnNumber(th[1])} 張或累計 ${parseCnNumber(th[2])} 張以上`;
    } else {
      out.prepay = "all";
    }
  }
  if (/融資自備款或融券保證金/.test(text)) out.creditFullMargin = true;
  return out;
}

/** 措施摘要一句話（畫面、API 共用；唯一來源）。 */
export function disposalMeasuresText(m: DisposalMeasures): string {
  const parts: string[] = [];
  if (m.matchIntervalMin) parts.push(`約每 ${m.matchIntervalMin} 分鐘撮合一次`);
  if (m.prepay === "all") parts.push("每筆委託都要預收款券");
  else if (m.prepay === "threshold") parts.push(`${m.prepayThreshold ?? "達一定張數"}要預收款券`);
  if (m.creditFullMargin) parts.push("信用交易收足自備款／保證金");
  return parts.length ? parts.join("、") : "詳見交易所公告";
}

const ROUND_CN: Record<string, number> = { 一: 1, 二: 2, 三: 3 };

/** 一般股票、ETF、TDR 才列入（排除權證 03～08 開頭 6 碼、可轉債 5 碼等）。 */
export function isEquityLikeCode(code: string): boolean {
  return /^\d{4}$/.test(code) || /^00\d{2,4}[A-Z]?$/.test(code) || /^91\d{4}$/.test(code);
}

interface TwseTableResponse {
  stat?: string;
  fields?: string[];
  data?: Array<Array<string | number>>;
}

/** 證交所 rwd announcement/punish → 處置股（原始全部，不過濾日期）。 */
export function parseTwsePunish(json: TwseTableResponse): DisposalStock[] {
  if (json.stat !== "OK" || !Array.isArray(json.data)) return [];
  const out: DisposalStock[] = [];
  for (const r of json.data) {
    // 欄位：編號、公布日期、證券代號、證券名稱、累計、處置條件、處置起迄時間、處置措施、處置內容、備註
    const code = String(r[2] ?? "").trim();
    const period = parseRocPeriod(String(r[6] ?? ""));
    const announced = rocToIso(String(r[1] ?? ""));
    if (!code || !period || !announced) continue;
    const detail = String(r[8] ?? "");
    const measures = parseDisposalMeasures(detail);
    const roundMatch = String(r[7] ?? "").match(/第([一二三])次處置/);
    out.push({
      symbol: code,
      name: String(r[3] ?? "").trim(),
      board: "TWSE",
      announcedDate: announced,
      startDate: period[0],
      endDate: period[1],
      reason: plainText(r[5]),
      ...(roundMatch ? { round: ROUND_CN[roundMatch[1]] } : {}),
      measures,
      measuresText: disposalMeasuresText(measures),
    });
  }
  return out;
}

interface TpexDisposalRow {
  Date?: string;
  SecuritiesCompanyCode?: string;
  CompanyName?: string;
  DispositionPeriod?: string;
  DispositionReasons?: string;
  DisposalCondition?: string;
}

/** 櫃買 OpenAPI tpex_disposal_information → 處置股。櫃買沒有「第幾次」欄位，第二次處置以撮合間隔較長辨識（≥20 分鐘）。 */
export function parseTpexDisposal(rows: TpexDisposalRow[]): DisposalStock[] {
  if (!Array.isArray(rows)) return [];
  const out: DisposalStock[] = [];
  for (const r of rows) {
    const code = (r.SecuritiesCompanyCode ?? "").trim();
    const period = parseRocPeriod(r.DispositionPeriod);
    const announced = rocToIso(r.Date);
    if (!code || !period || !announced) continue;
    const measures = parseDisposalMeasures(r.DisposalCondition ?? "");
    out.push({
      symbol: code,
      name: (r.CompanyName ?? "").trim(),
      board: "TPEx",
      announcedDate: announced,
      startDate: period[0],
      endDate: period[1],
      reason: plainText(r.DispositionReasons),
      measures,
      measuresText: disposalMeasuresText(measures),
    });
  }
  return out;
}

/**
 * 只留「今天仍有效或尚未開始」的處置（迄日 ≥ 今天），同一檔有多筆時取迄日最晚的那筆
 * （櫃買會在舊處置期間內再公告新的一筆延長）。也排除權證、可轉債。
 */
export function activeDisposals(list: DisposalStock[], today: string): DisposalStock[] {
  const best = new Map<string, DisposalStock>();
  for (const d of list) {
    if (d.endDate < today || !isEquityLikeCode(d.symbol)) continue;
    const prev = best.get(d.symbol);
    if (!prev || d.endDate > prev.endDate || (d.endDate === prev.endDate && d.announcedDate > prev.announcedDate)) best.set(d.symbol, d);
  }
  return [...best.values()].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.symbol.localeCompare(b.symbol));
}

/** 證交所 rwd announcement/notice → 注意股。 */
export function parseTwseNotice(json: TwseTableResponse): AttentionStock[] {
  if (json.stat !== "OK" || !Array.isArray(json.data)) return [];
  const out: AttentionStock[] = [];
  for (const r of json.data) {
    // 欄位：編號、證券代號、證券名稱、累計次數、注意交易資訊、日期、收盤價、本益比
    const code = String(r[1] ?? "").trim();
    const date = rocToIso(String(r[5] ?? ""));
    if (!code || !date) continue;
    const count = Number(r[3]);
    out.push({
      symbol: code,
      name: String(r[2] ?? "").trim(),
      board: "TWSE",
      date,
      reason: plainText(r[4]),
      ...(Number.isFinite(count) && count > 0 ? { count } : {}),
    });
  }
  return out;
}

interface TpexWarningRow {
  Date?: string;
  SecuritiesCompanyCode?: string;
  CompanyName?: string;
  TradingInformation?: string;
}

/** 櫃買 OpenAPI tpex_trading_warning_information → 注意股。 */
export function parseTpexWarning(rows: TpexWarningRow[]): AttentionStock[] {
  if (!Array.isArray(rows)) return [];
  const out: AttentionStock[] = [];
  for (const r of rows) {
    const code = (r.SecuritiesCompanyCode ?? "").trim();
    const date = rocToIso(r.Date);
    if (!code || !date) continue;
    out.push({ symbol: code, name: (r.CompanyName ?? "").trim(), board: "TPEx", date, reason: plainText(r.TradingInformation) });
  }
  return out;
}

/** 注意股只看「最近一個公布日」的名單（注意股是單日公告，不像處置有期間），排除權證；同一檔多筆理由合併。 */
export function latestAttention(list: AttentionStock[]): AttentionStock[] {
  const equity = list.filter((a) => isEquityLikeCode(a.symbol));
  const latest = equity.reduce((max, a) => (a.date > max ? a.date : max), "");
  const map = new Map<string, AttentionStock>();
  for (const a of equity) {
    if (a.date !== latest) continue;
    const prev = map.get(a.symbol);
    map.set(a.symbol, prev ? { ...prev, reason: `${prev.reason}；${a.reason}` } : a);
  }
  return [...map.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
}

function positiveNumber(raw: string | undefined): number | undefined {
  const n = Number(String(raw ?? "").replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function toKind(raw: string | undefined): ExDividendEvent["kind"] | undefined {
  const s = (raw ?? "").replace("除", "").trim();
  if (s === "權息") return "除權息";
  if (s === "權") return "除權";
  if (s === "息") return "除息";
  return undefined;
}

interface TwseExRow {
  Date?: string;
  Code?: string;
  Name?: string;
  Exdividend?: string;
  StockDividendRatio?: string;
  CashDividend?: string;
}

/** 證交所 OpenAPI TWT48U_ALL（除權除息預告表）。 */
export function parseTwseExDividend(rows: TwseExRow[]): ExDividendEvent[] {
  if (!Array.isArray(rows)) return [];
  const out: ExDividendEvent[] = [];
  for (const r of rows) {
    const code = (r.Code ?? "").trim();
    const date = rocToIso(r.Date);
    const kind = toKind(r.Exdividend);
    if (!code || !date || !kind) continue;
    const cash = positiveNumber(r.CashDividend);
    const stock = positiveNumber(r.StockDividendRatio);
    out.push({
      symbol: code,
      name: (r.Name ?? "").trim(),
      board: "TWSE",
      date,
      kind,
      ...(cash ? { cashDividend: cash } : {}),
      ...(stock ? { stockDividendRatio: stock } : {}),
    });
  }
  return out;
}

interface TpexExRow {
  ExRrightsExDividendDate?: string;
  SecuritiesCompanyCode?: string;
  CompanyName?: string;
  ExRrightsExDividend?: string;
  StockDividendRatio?: string;
  CashDividend?: string;
}

/** 櫃買 OpenAPI tpex_exright_prepost（除權除息預告表；含近幾天已過的，呼叫端再依日期篩）。 */
export function parseTpexExDividend(rows: TpexExRow[]): ExDividendEvent[] {
  if (!Array.isArray(rows)) return [];
  const out: ExDividendEvent[] = [];
  for (const r of rows) {
    const code = (r.SecuritiesCompanyCode ?? "").trim();
    const date = rocToIso(r.ExRrightsExDividendDate);
    const kind = toKind(r.ExRrightsExDividend);
    if (!code || !date || !kind) continue;
    const cash = positiveNumber(r.CashDividend);
    const stock = positiveNumber(r.StockDividendRatio);
    out.push({
      symbol: code,
      name: (r.CompanyName ?? "").trim(),
      board: "TPEx",
      date,
      kind,
      ...(cash ? { cashDividend: cash } : {}),
      ...(stock ? { stockDividendRatio: stock } : {}),
    });
  }
  return out;
}

interface DayTradeTablesResponse {
  date?: string;
  stat?: string;
  tables?: Array<{ fields?: string[]; data?: string[][] }>;
}

/** 證交所 TWTB4U／櫃買 intraday/stat（兩邊表格格式相同）→ 個股當沖成交股數（比率另由成交量算）。 */
export function parseDayTradeTables(json: DayTradeTablesResponse, board: TwBoard): { date: string; rows: DayTradeStat[] } | null {
  const date = json.date && /^\d{8}$/.test(json.date) ? `${json.date.slice(0, 4)}-${json.date.slice(4, 6)}-${json.date.slice(6, 8)}` : undefined;
  const table = json.tables?.find((t) => t.fields?.some((f) => f.includes("當日沖銷交易成交股數")));
  if (!date || !table?.data?.length) return null;
  const rows: DayTradeStat[] = [];
  for (const r of table.data) {
    const code = (r[0] ?? "").trim();
    const shares = Number((r[3] ?? "").replace(/,/g, ""));
    if (!code || !Number.isFinite(shares)) continue;
    const suspension = (r[2] ?? "").trim();
    rows.push({ symbol: code, board, date, dayTradeShares: shares, ...(suspension ? { suspension } : {}) });
  }
  return { date, rows };
}

/** 當沖比（％，四捨五入到小數 1 位）；成交量為 0 或缺就 undefined。 */
export function dayTradeRatioPct(dayTradeShares: number, volumeShares: number | undefined): number | undefined {
  if (!volumeShares || volumeShares <= 0) return undefined;
  return Math.round((dayTradeShares / volumeShares) * 1000) / 10;
}

function intOf(raw: string | number | undefined): number {
  const n = Number(String(raw ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** 證交所 rwd TWT93U（融券借券賣出餘額）→ 借券賣出。欄 8～12：借券前日餘額、當日賣出、當日還券、當日調整、當日餘額。 */
export function parseTwseSbl(json: TwseTableResponse & { date?: string }): SblShortStat[] {
  if (json.stat !== "OK" || !Array.isArray(json.data) || !json.date || !/^\d{8}$/.test(json.date)) return [];
  const date = `${json.date.slice(0, 4)}-${json.date.slice(4, 6)}-${json.date.slice(6, 8)}`;
  return json.data
    .filter((r) => String(r[0] ?? "").trim())
    .map((r) => ({
      symbol: String(r[0]).trim(),
      board: "TWSE" as const,
      date,
      prevBalance: intOf(r[8]),
      sold: intOf(r[9]),
      returned: intOf(r[10]),
      balance: intOf(r[12]),
    }));
}

interface TpexSblRow {
  Date?: string;
  SecuritiesCompanyCode?: string;
  SecuritiesBorrowingBalancePreviousDay?: string;
  SecuritiesBorrowingSale?: string;
  SecuritiesBorrowingReturn?: string;
  SecuritiesBorrowingBalanceOfTheMarketDay?: string;
}

/** 櫃買 OpenAPI tpex_margin_sbl → 借券賣出。 */
export function parseTpexSbl(rows: TpexSblRow[]): SblShortStat[] {
  if (!Array.isArray(rows)) return [];
  const out: SblShortStat[] = [];
  for (const r of rows) {
    const code = (r.SecuritiesCompanyCode ?? "").trim();
    const date = rocToIso(r.Date);
    if (!code || !date) continue;
    out.push({
      symbol: code,
      board: "TPEx",
      date,
      prevBalance: intOf(r.SecuritiesBorrowingBalancePreviousDay),
      sold: intOf(r.SecuritiesBorrowingSale),
      returned: intOf(r.SecuritiesBorrowingReturn),
      balance: intOf(r.SecuritiesBorrowingBalanceOfTheMarketDay),
    });
  }
  return out;
}

function stripTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** 公開資訊觀測站 t100sb02_1（法人說明會一覽）HTML → 法說會。欄位：公司代號、名稱、日期、時間、地點、擇要訊息…… */
export function parseMopsInvestorConferences(html: string, board: TwBoard): InvestorConference[] {
  const start = html.indexOf("myTable");
  if (start < 0) return [];
  const body = html.slice(start);
  const out: InvestorConference[] = [];
  for (const tr of body.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = (tr.match(/<td[^>]*>[\s\S]*?<\/td>/gi) ?? []).map(stripTags);
    if (cells.length < 6) continue;
    const code = cells[0];
    const date = rocToIso(cells[2]);
    if (!/^\d{4,6}[A-Z]?$/.test(code) || !date) continue;
    const time = cells[3].match(/\d{1,2}:\d{2}/)?.[0];
    out.push({
      symbol: code,
      name: cells[1],
      board,
      date,
      ...(time ? { time } : {}),
      ...(cells[4] ? { place: cells[4].slice(0, 60) } : {}),
      ...(cells[5] ? { summary: cells[5].slice(0, 80) } : {}),
    });
  }
  return out;
}
