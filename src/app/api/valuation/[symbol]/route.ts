import { NextRequest, NextResponse } from "next/server";
import { detectMarket, normalizeSymbol } from "@/lib/data";
import { getValuation } from "@/lib/data/valuationHistory";
import { privateCache } from "@/lib/apiCache";

/** 個股本益比／殖利率河流圖：近 5 年估值帶、每月點、目前百分位與一句話結論（lib/valuation/river.ts）。限台股個股，ETF 沒有。 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  if (!symbol) return NextResponse.json({ error: "Missing symbol" }, { status: 400 });
  if (detectMarket(normalizeSymbol(symbol)) !== "TW") {
    return NextResponse.json({ error: "估值河流圖目前只支援台股" }, { status: 400 });
  }
  try {
    const result = await getValuation(symbol);
    if ("error" in result) {
      const status = result.error === "unavailable" ? 503 : result.error === "not-found" ? 404 : 400;
      return NextResponse.json({ error: result.message, code: result.error }, { status });
    }
    return NextResponse.json(result, { headers: privateCache(600, 3600) });
  } catch (err) {
    console.error("[valuation] getValuation failed:", err);
    return NextResponse.json({ error: "取得估值河流圖時發生錯誤" }, { status: 500 });
  }
}
