import { NextResponse } from "next/server";
import { privateCache } from "@/lib/apiCache";
import { getGlobalMacro } from "@/lib/global/macro";

export const maxDuration = 60;

/** 總經指標：通膨、央行利率、公債、就業、經濟成長（含歷史走勢） */
export async function GET() {
  try {
    return NextResponse.json(await getGlobalMacro(), { headers: privateCache(600, 3600) });
  } catch (err) {
    console.error("[global] getGlobalMacro failed:", err);
    return NextResponse.json({ error: "總經資料暫時抓不到，請稍後再試" }, { status: 503 });
  }
}
