/**
 * 投信基金月前十大持股（純函式，2026-12-27）：解析 SITCA「基金投資明細-月前十大」查詢結果、彙整成「各投信持有哪些台股」、
 * 跟上個月比較（新增／加碼／減碼／剔除）、反查某檔股票被哪幾家投信列在基金前十大。
 * 取資料與快取在 data/trustHoldings.ts；公司清單是純資料 sitcaCompanies.ts。
 *
 * 限制（畫面與 API 都要寫明）：
 * - 公會只公布「每檔基金」的前十大，所以這是「各投信旗下基金前十大持股的合計」，不是該投信的完整持股；
 *   某檔不在前十大不代表沒持有。
 * - 金額是月底市值，增減同時含「加減碼」與「股價漲跌」，不是實際買賣張數。
 * - 每天是哪一家投信在買賣：只有券商分點資料（證交所查詢有驗證碼、禁止自動抓取），做不到。
 */
import { SITCA_COMPANIES } from "./sitcaCompanies";

export interface FundHolding {
  rank: number;
  code: string;
  name: string;
  market: "TWSE" | "TPEX";
  /** 金額（元，月底市值） */
  amount: number;
  /** 占基金淨資產比例(%) */
  pct: number;
}

export interface FundTop {
  fund: string;
  /** 基金類型代碼（AA1／AH11／AL11） */
  cls: string;
  /** 投信代碼；基金名稱對不到任何一家時 null */
  companyId: string | null;
  /** 只留台股（國內上市／上櫃）持股 */
  holdings: FundHolding[];
}

const PREFIXES = SITCA_COMPANIES.flatMap((c) => c.prefixes.map((p) => ({ p, id: c.id }))).sort((a, b) => b.p.length - a.p.length);

export function companyOfFund(fund: string): string | null {
  const name = fund.trim();
  return PREFIXES.find((x) => name.startsWith(x.p))?.id ?? null;
}

export function companyName(id: string | null): string {
  return SITCA_COMPANIES.find((c) => c.id === id)?.name ?? "其他";
}

const strip = (html: string) =>
  html
    .replace(/<br\s*\/?>[\s\S]*$/i, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
const num = (s: string) => {
  const n = parseFloat(s.replace(/[,\s]/g, ""));
  return Number.isFinite(n) ? n : NaN;
};

/** 解析一次類型查詢的結果頁（HTML）。表格每檔基金第一列有 rowspan 的基金名稱欄。 */
export function parseSitcaTop10(html: string, cls: string): FundTop[] {
  const out: FundTop[] = [];
  let cur: FundTop | null = null;
  const rowRe = /<tr>([\s\S]*?)<\/tr>/gi;
  for (const m of html.matchAll(rowRe)) {
    const row = m[1];
    if (!/class='DT(even|odd)'/.test(row)) continue;
    const cells = [...row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/gi)].map((c) => ({ attr: c[1], html: c[2] }));
    if (cells.length === 0) continue;
    if (/rowspan/i.test(cells[0].attr)) {
      cur = { fund: strip(cells[0].html), cls, companyId: null, holdings: [] };
      cur.companyId = companyOfFund(cur.fund);
      out.push(cur);
      cells.shift();
    }
    if (!cur || cells.length < 9) continue;
    const rank = num(strip(cells[0].html));
    const kind = strip(cells[1].html);
    if (!Number.isFinite(rank)) continue;
    const market = kind === "國內上市" ? "TWSE" : kind === "國內上櫃" ? "TPEX" : null;
    if (!market) continue;
    const code = strip(cells[2].html);
    if (!/^[0-9A-Z]{4,6}$/.test(code)) continue;
    cur.holdings.push({
      rank,
      code,
      name: strip(cells[3].html).replace(/\*+$/, ""),
      market,
      amount: num(strip(cells[4].html)) || 0,
      pct: num(strip(cells[cells.length - 1].html)) || 0,
    });
  }
  return out;
}

/** 查詢頁的年月下拉選單（新到舊，YYYYMM）與預設選取的最新月份 */
export function parseSitcaMonths(html: string): string[] {
  const i = html.indexOf('id="ctl00_ContentPlaceHolder1_ddlQ_YM"');
  if (i < 0) return [];
  const seg = html.slice(i, html.indexOf("</select>", i));
  return [...seg.matchAll(/value="(\d{6})"/g)].map((m) => m[1]).sort().reverse();
}

export interface CompanyHolding {
  code: string;
  name: string;
  market: "TWSE" | "TPEX";
  /** 旗下基金前十大合計金額（元） */
  amount: number;
  /** 幾檔基金把它列在前十大 */
  fundCount: number;
  /** 單一基金最高占比(%) */
  maxPct: number;
}

export function companyHoldings(funds: FundTop[], companyId: string): CompanyHolding[] {
  const by = new Map<string, CompanyHolding>();
  for (const f of funds) {
    if (f.companyId !== companyId) continue;
    for (const h of f.holdings) {
      const e = by.get(h.code) ?? { code: h.code, name: h.name, market: h.market, amount: 0, fundCount: 0, maxPct: 0 };
      e.amount += h.amount;
      e.fundCount += 1;
      e.maxPct = Math.max(e.maxPct, h.pct);
      by.set(h.code, e);
    }
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount || (a.code < b.code ? -1 : 1));
}

export type HoldingChange = "新增" | "加碼" | "減碼" | "持平" | "剔除";

export interface CompanyHoldingDiff extends CompanyHolding {
  change: HoldingChange;
  /** 上月金額（新增＝0） */
  prevAmount: number;
  /** 金額增減（元；含股價漲跌） */
  amountChange: number;
}

/** 金額變動在 ±1% 內算持平 */
const FLAT_PCT = 1;

export function diffCompanyHoldings(cur: CompanyHolding[], prev: CompanyHolding[] | null): CompanyHoldingDiff[] {
  const prevBy = new Map((prev ?? []).map((h) => [h.code, h]));
  const out: CompanyHoldingDiff[] = cur.map((h) => {
    const p = prevBy.get(h.code);
    if (!p) return { ...h, change: prev ? "新增" : "持平", prevAmount: 0, amountChange: prev ? h.amount : 0 };
    const d = h.amount - p.amount;
    const change: HoldingChange = Math.abs(d) <= p.amount * (FLAT_PCT / 100) ? "持平" : d > 0 ? "加碼" : "減碼";
    return { ...h, change, prevAmount: p.amount, amountChange: d };
  });
  if (prev) {
    const curCodes = new Set(cur.map((h) => h.code));
    for (const p of prev) if (!curCodes.has(p.code)) out.push({ ...p, amount: 0, fundCount: 0, maxPct: 0, change: "剔除", prevAmount: p.amount, amountChange: -p.amount });
  }
  return out;
}

export interface SymbolHolder {
  companyId: string | null;
  companyName: string;
  amount: number;
  prevAmount: number | null;
  change: HoldingChange;
  funds: Array<{ fund: string; rank: number; pct: number }>;
}

/** 反查：某檔股票被哪幾家投信的基金列在前十大（含上月剔除的） */
export function symbolHolders(funds: FundTop[], prev: FundTop[] | null, code: string): SymbolHolder[] {
  const agg = (list: FundTop[]) => {
    const by = new Map<string, { companyId: string | null; amount: number; funds: Array<{ fund: string; rank: number; pct: number }> }>();
    for (const f of list) {
      const h = f.holdings.find((x) => x.code === code);
      if (!h) continue;
      const k = f.companyId ?? `?${f.fund}`;
      const e = by.get(k) ?? { companyId: f.companyId, amount: 0, funds: [] };
      e.amount += h.amount;
      e.funds.push({ fund: f.fund, rank: h.rank, pct: h.pct });
      by.set(k, e);
    }
    return by;
  };
  const cur = agg(funds);
  const old = prev ? agg(prev) : null;
  const out: SymbolHolder[] = [];
  for (const [k, e] of cur) {
    const p = old?.get(k);
    const change: HoldingChange = !old ? "持平" : !p ? "新增" : Math.abs(e.amount - p.amount) <= p.amount * (FLAT_PCT / 100) ? "持平" : e.amount > p.amount ? "加碼" : "減碼";
    out.push({ companyId: e.companyId, companyName: companyName(e.companyId), amount: e.amount, prevAmount: p ? p.amount : old ? 0 : null, change, funds: e.funds.sort((a, b) => a.rank - b.rank) });
  }
  if (old) for (const [k, p] of old) if (!cur.has(k)) out.push({ companyId: p.companyId, companyName: companyName(p.companyId), amount: 0, prevAmount: p.amount, change: "剔除", funds: [] });
  return out.sort((a, b) => b.amount - a.amount || (b.prevAmount ?? 0) - (a.prevAmount ?? 0));
}

/** 上一個月 YYYYMM */
export function prevMonth(ym: string): string {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(4, 6));
  return m === 1 ? `${y - 1}12` : `${y}${String(m - 1).padStart(2, "0")}`;
}
