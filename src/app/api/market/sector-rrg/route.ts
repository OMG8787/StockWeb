import { NextResponse } from "next/server";
import { getSectorFunds } from "@/lib/data/sectorFunds";
import { buildRrgSummary } from "@/lib/market/rrgSummary";
import { getSectorRrg } from "@/lib/data/sectorIndices";
import { privateCache } from "@/lib/apiCache";

/** 類股相對輪動圖（RRG，?exchange=TWSE 上市（預設）|TPEX 上櫃）：各類股 RS-Ratio／RS-Momentum 與近 6 週尾跡（lib/data/sectorIndices.ts）。週資料，一天變一次。
 * summary＝白話結論、強弱排行、資金流向、布局分類（lib/market/rrgSummary.ts，程式依固定規則算）。 */
export const maxDuration = 60;

export async function GET(request: Request) {
  const exchange = new URL(request.url).searchParams.get("exchange")?.toUpperCase() === "TPEX" ? "TPEX" : "TWSE";
  try {
    const rrg = await getSectorRrg(exchange);
    const funds = rrg.items.length > 0 ? await getSectorFunds(exchange) : null;
    const summary = buildRrgSummary(rrg.items, funds, exchange);
    // 資料補齊中（partial）或資金資料暫缺不讓瀏覽器快取，下次重新整理就能拿到更完整的結果
    return NextResponse.json({ ...rrg, summary }, rrg.partial || !funds ? undefined : { headers: privateCache(600, 3600) });
  } catch (err) {
    console.error("[market] getSectorRrg failed:", err);
    return NextResponse.json({ error: "取得類股輪動圖時發生錯誤" }, { status: 500 });
  }
}
