import { NextResponse } from "next/server";
import { getGlobalLinkage } from "@/lib/global";

export const maxDuration = 60;

/** 跨資產連動判斷：誰動了、連鎖反應這週有沒有出現、對誰利多利空 */
export async function GET() {
  try {
    return NextResponse.json(await getGlobalLinkage());
  } catch (err) {
    console.error("[global] getGlobalLinkage failed:", err);
    return NextResponse.json({ error: "連動判斷暫時算不出來，請稍後再試" }, { status: 503 });
  }
}
