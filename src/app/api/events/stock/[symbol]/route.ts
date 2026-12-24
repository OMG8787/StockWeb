import { NextRequest, NextResponse } from "next/server";
import { detectMarket, normalizeSymbol } from "@/lib/data";
import { getStockEvents } from "@/lib/data/events";

/** 個股事件與風險：注意／處置（起訖、措施）、即將除權息、法說會、財報／月營收期限、當沖比、借券賣出、warnings（lib/data/events）。限台股。 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  const { symbol } = await params;
  if (!symbol) return NextResponse.json({ error: "Missing symbol" }, { status: 400 });
  if (detectMarket(normalizeSymbol(symbol)) !== "TW") {
    return NextResponse.json({ error: "事件與風險目前只支援台股" }, { status: 400 });
  }
  try {
    return NextResponse.json(await getStockEvents(symbol));
  } catch (err) {
    console.error("[events] getStockEvents failed:", err);
    return NextResponse.json({ error: "取得個股事件時發生錯誤" }, { status: 500 });
  }
}
