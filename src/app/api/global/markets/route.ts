import { NextResponse } from "next/server";
import { getGlobalMarkets } from "@/lib/global/markets";

export const maxDuration = 60;

/** 各國股市、加密貨幣、原物料、匯率、殖利率、VIX：現價、漲跌、各期間變化、對台股的一般影響 */
export async function GET() {
  try {
    return NextResponse.json(await getGlobalMarkets());
  } catch (err) {
    console.error("[global] getGlobalMarkets failed:", err);
    return NextResponse.json({ error: "全球市場資料暫時抓不到，請稍後再試" }, { status: 503 });
  }
}
