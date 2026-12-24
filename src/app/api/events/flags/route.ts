import { NextRequest, NextResponse } from "next/server";
import { getStockRiskFlags, taipeiTodayIso } from "@/lib/data/events";

/** 最多一次查幾檔（清單卡片用，名單通常 10～30 檔）。 */
const MAX_SYMBOLS = 100;

/** 清單警示標籤批次查詢：?symbols=2330,1795 → 只回有處置／注意的那幾檔（lib/data/events getStockRiskFlags）。 */
export async function GET(req: NextRequest) {
  const symbols = (req.nextUrl.searchParams.get("symbols") ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^\d{4,6}[A-Z]?$/.test(s));
  if (symbols.length === 0) return NextResponse.json({ error: "symbols 要帶台股代號，用逗號分隔" }, { status: 400 });
  if (symbols.length > MAX_SYMBOLS) return NextResponse.json({ error: `一次最多 ${MAX_SYMBOLS} 檔` }, { status: 400 });
  try {
    const flags = await getStockRiskFlags(symbols);
    return NextResponse.json({ today: taipeiTodayIso(), flags: Object.fromEntries(flags) });
  } catch (err) {
    console.error("[events] getStockRiskFlags failed:", err);
    return NextResponse.json({ error: "取得處置／注意股標記時發生錯誤" }, { status: 500 });
  }
}
