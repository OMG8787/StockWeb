import { getMarketQuoteMapRetryOnce } from "./marketQuoteMap";
import { getTwUniverse } from "./universe";
import { getTwCompanyProfileMap, type TwCompanyProfile } from "./twCompanyProfile";
import { isTwQuoteWindow } from "@/lib/pollingSchedule";
import { buildSectorHeatmap, type HeatmapSector, type HeatmapSizeBy, type HeatmapStockInput } from "@/lib/market/heatmap";

/**
 * 類股熱力圖資料：全市場報價表（getMarketQuoteMap，整包、已快取，盤中約 25 秒更新）＋股票清單的產業別
 *（上市櫃共用官方產業分類）＋公司基本資料的已發行股數（算市值）。不另外打任何上游請求、不另外快取
 *（上面三份都已各自快取，這裡只是分組加總）。分組與加權規則見 lib/market/heatmap.ts。
 */

export type HeatmapExchange = "TWSE" | "TPEX" | "all";

export interface SectorHeatmap {
  exchange: HeatmapExchange;
  sizeBy: HeatmapSizeBy;
  /** 盤中＝true（漲跌幅為即時），否則為最近一個交易日收盤 */
  live: boolean;
  /** 報價所屬交易日（取最多股票的那一天） */
  tradeDate: string | null;
  stockCount: number;
  /** 符合條件的股票中，有取得報價（算進熱力圖）的比例(%)；全市場報價表部分失敗時會偏低 */
  quoteCoverage: number;
  sectors: HeatmapSector[];
  /** 報價覆蓋率不到一半時的說明（報價表暫時抓不到，數字不完整、請稍後再看）；正常時不出現 */
  note?: string;
  generatedAt: string;
}

/** 覆蓋率低於這個百分比就附 note（跟模擬倉「掃描覆蓋率不到一半不可靠」同一個門檻） */
const LOW_COVERAGE_PCT = 50;

/** 不放進熱力圖的產業別（不是一般產業） */
const SKIP_SECTORS = new Set(["未分類", "存託憑證", "ETF"]);

/** 熱力圖的個股輸入（全市場報價＋產業別；類股資金統整也用這份）。eligible＝符合條件的檔數。 */
export async function loadSectorStocks(exchange: HeatmapExchange): Promise<{ inputs: HeatmapStockInput[]; tradeDate: string | null; eligible: number }> {
  const [universe, quotes, profiles] = await Promise.all([
    getTwUniverse(),
    getMarketQuoteMapRetryOnce("TW"),
    getTwCompanyProfileMap().catch(() => new Map<string, TwCompanyProfile>()),
  ]);
  const inputs: HeatmapStockInput[] = [];
  const dateCount = new Map<string, number>();
  let eligible = 0;
  for (const e of universe) {
    if (e.kind === "etf" || SKIP_SECTORS.has(e.sector)) continue;
    const ex = e.exchange ?? "TWSE";
    if (ex === "Emerging") continue;
    if (exchange === "TWSE" && ex !== "TWSE") continue;
    if (exchange === "TPEX" && ex !== "TPEx") continue;
    eligible++;
    const q = quotes.get(e.symbol);
    if (!q || q.noTradeYet || q.delayedSource) continue;
    if (q.tradeDate) dateCount.set(q.tradeDate, (dateCount.get(q.tradeDate) ?? 0) + 1);
    inputs.push({
      symbol: e.symbol,
      name: e.name,
      sector: e.sector,
      price: q.price,
      prevClose: q.prevClose,
      volume: q.volume,
      sharesOutstanding: profiles.get(e.symbol)?.sharesOutstanding,
    });
  }
  const tradeDate = [...dateCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { inputs, tradeDate, eligible };
}

export async function getSectorHeatmap(exchange: HeatmapExchange = "all"): Promise<SectorHeatmap> {
  const { inputs, tradeDate, eligible } = await loadSectorStocks(exchange);
  const { sizeBy, sectors } = buildSectorHeatmap(inputs);
  const quoteCoverage = eligible > 0 ? Math.round((inputs.length / eligible) * 100) : 0;
  return {
    exchange,
    sizeBy,
    live: isTwQuoteWindow(),
    tradeDate,
    stockCount: sectors.reduce((s, x) => s + x.count, 0),
    quoteCoverage,
    sectors,
    ...(quoteCoverage < LOW_COVERAGE_PCT
      ? { note: `全市場報價暫時只抓到 ${quoteCoverage}%（證交所報價表抓取失敗），類股數字不完整，請稍後再看` }
      : {}),
    generatedAt: new Date().toISOString(),
  };
}
