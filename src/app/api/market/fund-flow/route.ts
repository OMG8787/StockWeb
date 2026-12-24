import { NextResponse } from "next/server";
import { getFundFlow } from "@/lib/global";

export const maxDuration = 60;

/** 資金流向結論：方向、理由、風險、部位（跟今日建議同一個大盤條件） */
export async function GET() {
  try {
    return NextResponse.json(await getFundFlow());
  } catch (err) {
    console.error("[global] getFundFlow failed:", err);
    return NextResponse.json({ error: "資金流向結論暫時算不出來，請稍後再試" }, { status: 503 });
  }
}
