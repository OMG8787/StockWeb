import { NextResponse, type NextRequest } from "next/server";
import { getLinkageForecastView } from "@/lib/global/linkageForecastView";

export const maxDuration = 60;

/**
 * 跨指數連動預測：關係庫（兩兩相關、領先天數、同源標示）、已收盤資料的今日異動與牽動清單、全部規則。
 * ?asset=<資產 key>&dir=up|down&type=bigMove|maBreak：模擬「這個資產出現這種異動」會牽動誰（含回測命中率）。
 */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  try {
    return NextResponse.json(await getLinkageForecastView({ asset: p.get("asset") ?? undefined, dir: p.get("dir") ?? undefined, type: p.get("type") ?? undefined }));
  } catch (err) {
    console.error("[global] linkage-forecast failed:", err);
    return NextResponse.json({ error: "連動預測暫時算不出來，請稍後再試" }, { status: 503 });
  }
}
