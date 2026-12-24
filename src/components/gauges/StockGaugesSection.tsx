import { getMarketDashboard } from "@/lib/indicators/market";
import { getStockGauges } from "@/lib/indicators/stock";
import StockGaugesView, { pickMarketReference } from "./StockGaugesView";
import { DashboardUnavailable } from "./MarketDashboardSection";

/** 個股頁儀表列（伺服器元件，Suspense 串流）。台股另外帶大盤恐懼指數與大盤指數當參考。 */
export default async function StockGaugesSection({ symbol, market }: { symbol: string; market: "TW" | "US" }) {
  const [data, dashboard] = await Promise.all([
    getStockGauges(symbol, market).catch(() => null),
    market === "TW" ? getMarketDashboard().catch(() => null) : Promise.resolve(null),
  ]);
  if (!data) return <DashboardUnavailable title="個股儀表" />;
  return <StockGaugesView data={data} marketReference={pickMarketReference(data.gauges, dashboard?.gauges)} />;
}
