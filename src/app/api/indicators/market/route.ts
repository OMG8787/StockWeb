import { NextResponse } from "next/server";
import { getMarketDashboard } from "@/lib/indicators/market";

/** 市場儀表板：恐懼指數、散戶指數、主力動向、融資／融券使用率、大盤指數＋吉祥物（lib/indicators/market.ts）。 */
export async function GET() {
  try {
    return NextResponse.json(await getMarketDashboard());
  } catch (err) {
    console.error("[indicators] getMarketDashboard failed:", err);
    return NextResponse.json({ error: "取得市場儀表板時發生錯誤" }, { status: 500 });
  }
}
