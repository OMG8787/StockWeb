import type { Metadata } from "next";
import MarketHeatClient from "@/components/market/MarketHeatClient";

export const metadata: Metadata = { title: "市場熱度" };

export default function Page() {
  return <MarketHeatClient />;
}
