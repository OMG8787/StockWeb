import { NextRequest, NextResponse } from "next/server";
import type { Market } from "@/lib/data";
import { getStockGauges } from "@/lib/indicators/stock";

/** 個股儀表：散戶指數、主力動向、融資／融券使用率、比較指數、推薦度（lib/indicators/stock.ts）。 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  const marketParam = req.nextUrl.searchParams.get("market");
  // 不認得的 market 值當作沒給（由代號自動判斷），同 /api/quote。
  const market: Market | undefined = marketParam === "TW" || marketParam === "US" ? marketParam : undefined;
  if (!symbol) return NextResponse.json({ error: "Missing symbol" }, { status: 400 });
  try {
    const gauges = await getStockGauges(symbol, market);
    if (!gauges) return NextResponse.json({ error: "目前無法取得這檔股票的資料" }, { status: 503 });
    return NextResponse.json(gauges);
  } catch (err) {
    console.error("[indicators] getStockGauges failed:", err);
    return NextResponse.json({ error: "取得個股儀表時發生錯誤" }, { status: 500 });
  }
}
