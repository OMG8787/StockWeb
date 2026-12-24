import { NextRequest, NextResponse } from "next/server";
import { getSectorHeatmap, type HeatmapExchange } from "@/lib/data/sectorHeatmap";

/** 類股熱力圖：依產業分組、大小＝市值、顏色＝當日漲跌幅（lib/data/sectorHeatmap.ts）。?exchange=TWSE|TPEX|all（預設 all）。 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("exchange");
  const exchange: HeatmapExchange = raw === "TWSE" || raw === "TPEX" ? raw : "all";
  try {
    return NextResponse.json(await getSectorHeatmap(exchange));
  } catch (err) {
    console.error("[market] getSectorHeatmap failed:", err);
    return NextResponse.json({ error: "取得類股熱力圖時發生錯誤" }, { status: 500 });
  }
}
