import { NextResponse } from "next/server";
import { getSimCompare } from "@/lib/simPortfolio/compare";

/**
 * 四方比較：積極派、保守派、Muse 提案影子組合、Muse 自己的策略模擬倉（lib/simPortfolio/compare.ts）。
 * sinceShadowPct＝影子組合起跑以來同一段期間的報酬；adopt＝採用條件（回測＋同期實盤）。
 */
export async function GET() {
  try {
    return NextResponse.json(await getSimCompare());
  } catch (err) {
    console.error("[api] sim-portfolio/compare failed:", err);
    return NextResponse.json({ error: "模擬組合比較暫時無法取得" }, { status: 503 });
  }
}
