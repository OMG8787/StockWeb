import { NextResponse } from "next/server";
import { getSectorRrg } from "@/lib/data/sectorIndices";
import { privateCache } from "@/lib/apiCache";

/** 類股相對輪動圖（RRG，?exchange=TWSE 上市（預設）|TPEX 上櫃）：各類股 RS-Ratio／RS-Momentum 與近 6 週尾跡（lib/data/sectorIndices.ts）。週資料，一天變一次。 */
export async function GET(request: Request) {
  const exchange = new URL(request.url).searchParams.get("exchange")?.toUpperCase() === "TPEX" ? "TPEX" : "TWSE";
  try {
    const rrg = await getSectorRrg(exchange);
    // 資料補齊中（partial）不讓瀏覽器快取，下次重新整理就能拿到更完整的結果
    return NextResponse.json(rrg, rrg.partial ? undefined : { headers: privateCache(600, 3600) });
  } catch (err) {
    console.error("[market] getSectorRrg failed:", err);
    return NextResponse.json({ error: "取得類股輪動圖時發生錯誤" }, { status: 500 });
  }
}
