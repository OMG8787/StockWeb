import { mapWithConcurrency } from "./cache";
import { getTwMarginMap } from "./companyData";
import { getForeignHoldingsBatch, type ForeignHolding } from "./foreignHoldings";
import { getMajorHolding, getMajorHoldingsBatch, type MajorHolding } from "./majorHolders";
import { detectMarket, normalizeSymbol } from "./symbols";
import type { Chips, ChipsRatios, Market } from "./types";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 使用率＝餘額 ÷ 限額 × 100（四捨五入到小數兩位）。融資、融券、個股、全市場加總都用這一個公式。 */
export function utilizationPercent(balance: number, quota: number): number {
  return round2((balance / quota) * 100);
}

/**
 * 三份來源的單檔資料 → ChipsRatios。個股頁（getChipsRatios）與股票列表（
 * getChipsRatiosBatch）共用這一個組裝函式，確保同一檔股票兩邊看到的數字相同。
 *
 * 融資使用率＝融資餘額 ÷ 融資限額（2026-09-30 對帳：6488 前日 16,064 ÷ 119,528
 * ＝ 13.44%，跟看盤軟體一致）。前一日使用率用「前日餘額 ÷ 同一個限額」——官方報表
 * 只給當日限額，而限額是依股本計算、只在增減資時才會變，不另外為了這個多抓一份
 * 前一日報表。
 */
function assembleRatios(
  margin: Chips | undefined,
  foreign: ForeignHolding | undefined,
  major: MajorHolding | undefined
): ChipsRatios | null {
  const result: ChipsRatios = {};
  if (margin?.marginBalance != null && margin.marginQuota != null && margin.marginQuota > 0) {
    const prevBalance = margin.marginBalanceChange != null ? margin.marginBalance - margin.marginBalanceChange : undefined;
    result.margin = {
      date: margin.marginDate,
      balance: margin.marginBalance,
      balanceChange: margin.marginBalanceChange,
      utilizationPercent: utilizationPercent(margin.marginBalance, margin.marginQuota),
      prevUtilizationPercent: prevBalance != null ? utilizationPercent(prevBalance, margin.marginQuota) : undefined,
    };
  }
  const short = shortUtilization(margin);
  if (short) result.short = short;
  if (foreign) result.foreign = foreign;
  if (major) result.majorHolders = major;
  return result.margin || result.short || result.foreign || result.majorHolders ? result : null;
}

/**
 * 融券使用率＝融券餘額 ÷ 融券限額 × 100，跟融資使用率同一套算法：前一交易日用
 * 「前日融券餘額 ÷ 同一個融券限額」——官方報表只給當日限額，限額依股本計算、只在
 * 增減資時才會變，不另外多抓一份前一日報表。融券限額查不到或為 0 → undefined
 * （不拿別的指標頂替）；查不到前日餘額時前期 undefined。export 給單元測試用。
 */
export function shortUtilization(margin: Chips | undefined): ChipsRatios["short"] {
  if (margin?.shortBalance == null || margin.shortQuota == null || margin.shortQuota <= 0) return undefined;
  const prevShort = margin.shortBalanceChange != null ? margin.shortBalance - margin.shortBalanceChange : undefined;
  return {
    date: margin.marginDate,
    balance: margin.shortBalance,
    balanceChange: margin.shortBalanceChange,
    utilizationPercent: utilizationPercent(margin.shortBalance, margin.shortQuota),
    prevUtilizationPercent: prevShort != null ? utilizationPercent(prevShort, margin.shortQuota) : undefined,
  };
}

/**
 * TW only — 個股頁最上方「籌碼比例」摘要的資料：融資使用率、融券使用率、外資持股比例、
 * 大戶持股比例，各自附上前一期（融資/融券/外資＝前一交易日；大戶＝上一週）。
 *
 * 三項各自獨立 fail open：哪一項抓不到就只有那一項是 undefined（UI 顯示「資料
 * 暫缺」），不會拖垮其他兩項。美股沒有這些公開資料，一律回 null。
 * 大戶上一週：本站週快照沒有時，會退回查集保官網個股頁（見 majorHolders.ts）。
 */
export async function getChipsRatios(symbolInput: string, marketHint?: Market): Promise<ChipsRatios | null> {
  const symbol = normalizeSymbol(symbolInput);
  const market = marketHint ?? detectMarket(symbol);
  if (market !== "TW") return null;

  const [marginMap, foreign, major] = await Promise.all([
    getTwMarginMap().catch(() => undefined),
    getForeignHoldingsBatch([symbol]).catch(() => undefined),
    getMajorHolding(symbol).catch(() => undefined),
  ]);
  return assembleRatios(marginMap?.get(symbol), foreign?.get(symbol), major);
}

/** 批次版開放「大戶上一週退回查集保官網」的最大檔數——每檔要對集保官網送 2 個請求
 *  （實測每檔約 1~2.5 秒），只給關注清單/焦點排行這種短清單用。 */
export const MAJOR_WEB_FALLBACK_MAX_SYMBOLS = 8;
const MAJOR_WEB_FALLBACK_CONCURRENCY = 2;

/**
 * 股票列表（搜尋篩選／焦點排行／榜單／關注清單）的籌碼比例欄位：多檔一次查。
 * 三份資料都是「全市場整包快取」，這裡只在記憶體裡查表，不會對每檔各打一次上游。
 *
 * 大戶上一週預設只用本站週快照（不打集保官網）；`majorPrevFromWeb` 只在檔數
 * ≤ MAJOR_WEB_FALLBACK_MAX_SYMBOLS 時生效，對週快照沒有上一週的那幾檔改走跟個股
 * 頁相同的 getMajorHolding()（有「代號＋週別」長效快取、並行上限 2）。
 * 回傳 Map 的 key 一定涵蓋輸入的每一檔：非台股或三項都查不到的是 null。
 */
export async function getChipsRatiosBatch(
  symbols: string[],
  opts: { majorPrevFromWeb?: boolean } = {}
): Promise<Map<string, ChipsRatios | null>> {
  const twSymbols = symbols.filter((s) => detectMarket(s) === "TW");
  const twSet = new Set(twSymbols);
  const [marginMap, foreignMap, majorMap] = await Promise.all([
    getTwMarginMap().catch(() => undefined),
    getForeignHoldingsBatch(twSymbols).catch(() => undefined),
    getMajorHoldingsBatch(twSymbols).catch(() => undefined),
  ]);

  const majors = new Map(majorMap ?? []);
  if (opts.majorPrevFromWeb && twSymbols.length <= MAJOR_WEB_FALLBACK_MAX_SYMBOLS) {
    const missingPrev = twSymbols.filter((s) => majors.get(s) && majors.get(s)!.prevHoldingPercent == null);
    const filled = await mapWithConcurrency(missingPrev, MAJOR_WEB_FALLBACK_CONCURRENCY, (s) =>
      getMajorHolding(s).catch(() => undefined)
    );
    missingPrev.forEach((s, i) => {
      if (filled[i]) majors.set(s, filled[i]!);
    });
  }

  const out = new Map<string, ChipsRatios | null>();
  for (const symbol of symbols) {
    out.set(
      symbol,
      twSet.has(symbol) ? assembleRatios(marginMap?.get(symbol), foreignMap?.get(symbol), majors.get(symbol)) : null
    );
  }
  return out;
}

/** 全市場（上市＋上櫃）融資融券加總後的使用率與券資比（市場儀表板用）。 */
export interface MarketMarginTotals {
  /** 最多檔數共同的資料交易日（YYYY-MM-DD） */
  date?: string;
  /** 納入計算的檔數（融資限額 > 0 的股票／ETF） */
  count: number;
  marginBalance: number;
  marginQuota: number;
  marginUtilizationPercent: number;
  prevMarginUtilizationPercent?: number;
  shortBalance: number;
  shortQuota: number;
  shortUtilizationPercent: number | null;
  prevShortUtilizationPercent?: number;
  /** 券資比＝融券餘額 ÷ 融資餘額 × 100 */
  shortToMarginPercent: number | null;
}

/**
 * 全市場加總（純函式，有測試）：Σ餘額 ÷ Σ限額，跟個股融資／融券使用率同一個公式（utilizationPercent），
 * 只納入限額 > 0 的檔；前一日用「Σ(餘額 − 增減) ÷ 同一組限額」（同個股的作法）。沒有任何可算的檔回 null。
 */
export function aggregateMarginTotals(rows: Iterable<Chips>): MarketMarginTotals | null {
  let count = 0;
  let mBal = 0, mQuota = 0, mPrev = 0, mPrevOk = true;
  let sBal = 0, sQuota = 0, sPrev = 0, sPrevOk = true;
  const dates = new Map<string, number>();
  for (const r of rows) {
    if (r.marginBalance == null || r.marginQuota == null || r.marginQuota <= 0) continue;
    count++;
    mBal += r.marginBalance;
    mQuota += r.marginQuota;
    if (r.marginBalanceChange == null) mPrevOk = false;
    else mPrev += r.marginBalance - r.marginBalanceChange;
    if (r.shortBalance != null && r.shortQuota != null && r.shortQuota > 0) {
      sBal += r.shortBalance;
      sQuota += r.shortQuota;
      if (r.shortBalanceChange == null) sPrevOk = false;
      else sPrev += r.shortBalance - r.shortBalanceChange;
    }
    if (r.marginDate) dates.set(r.marginDate, (dates.get(r.marginDate) ?? 0) + 1);
  }
  if (count === 0 || mQuota <= 0) return null;
  const date = [...dates.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return {
    date,
    count,
    marginBalance: mBal,
    marginQuota: mQuota,
    marginUtilizationPercent: utilizationPercent(mBal, mQuota),
    prevMarginUtilizationPercent: mPrevOk ? utilizationPercent(mPrev, mQuota) : undefined,
    shortBalance: sBal,
    shortQuota: sQuota,
    shortUtilizationPercent: sQuota > 0 ? utilizationPercent(sBal, sQuota) : null,
    prevShortUtilizationPercent: sQuota > 0 && sPrevOk ? utilizationPercent(sPrev, sQuota) : undefined,
    shortToMarginPercent: mBal > 0 ? utilizationPercent(sBal, mBal) : null,
  };
}

/** 全市場融資融券加總（跟個股籌碼比例同一份 getTwMarginMap 整包快取，不另打上游）。抓不到回 null。 */
export async function getMarketMarginTotals(): Promise<MarketMarginTotals | null> {
  const map = await getTwMarginMap().catch(() => undefined);
  return map ? aggregateMarginTotals(map.values()) : null;
}
