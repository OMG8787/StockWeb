import { cached } from "./cache";
import { getRecentInstiTables } from "./institutionalRank";
import { loadSectorStocks } from "./sectorHeatmap";
import { sumInstiNetShares } from "@/lib/market/instiRank";
import { RRG_SUMMARY_RULES, aggregateSectorFunds, type SectorFunds } from "@/lib/market/rrgSummary";

/**
 * 各類股的資金佐證：成交比重（熱力圖同一份個股輸入）＋近 N 日三大法人買賣超估算金額（法人雙榜同一份整包表）。
 * 任一來源取不到就回 null（統整結論改成只看相對強弱），不快取失敗結果。
 */
const TTL_MS = 10 * 60_000;

export async function getSectorFunds(exchange: "TWSE" | "TPEX"): Promise<SectorFunds | null> {
  try {
    return await cached(`sector-funds:${exchange}:v1`, TTL_MS, async () => {
      const days = RRG_SUMMARY_RULES.flowDays;
      const [{ inputs, tradeDate, eligible }, tables] = await Promise.all([loadSectorStocks(exchange), getRecentInstiTables(exchange, days)]);
      // 報價只抓到不到一半時金額會嚴重偏低（同熱力圖的覆蓋率門檻）
      if (tables.length === 0 || inputs.length * 2 < eligible) throw new Error(`insufficient data: tables=${tables.length} quotes=${inputs.length}/${eligible}`);
      return {
        days: tables.length,
        instiDate: tables[0].date,
        tradeDate,
        sectors: aggregateSectorFunds(inputs, sumInstiNetShares(tables, "total", days)),
      };
    });
  } catch (err) {
    console.warn("[market] sector funds unavailable:", err instanceof Error ? err.message : err);
    return null;
  }
}
