import { NextRequest, NextResponse } from "next/server";
import { withLivePollWait } from "@/lib/data/livePollContext";
import { getIndices } from "@/lib/data";
import { getGlobalMarkets } from "@/lib/global/markets";

export async function GET(req: NextRequest) {
  try {
    const indices = await withLivePollWait(req, () => getIndices());
    // ?scope=global：另外附各國指數（預設不附，首頁輪詢不用多抓）
    if (req.nextUrl.searchParams.get("scope") === "global") {
      const g = await getGlobalMarkets();
      return NextResponse.json({ indices, global: g.items.filter((i) => i.group === "equity"), missing: g.missing, note: g.note });
    }
    return NextResponse.json({ indices });
  } catch (err) {
    console.error("[indices] getIndices failed:", err);
    return NextResponse.json({ error: "取得指數時發生錯誤" }, { status: 500 });
  }
}
