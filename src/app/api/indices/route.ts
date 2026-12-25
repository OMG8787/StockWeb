import { NextRequest, NextResponse } from "next/server";
import { withLivePollWait } from "@/lib/data/livePollContext";
import { getIndices } from "@/lib/data";
import { getGlobalMarkets } from "@/lib/global/markets";
import { PERM, hasPerm } from "@/lib/auth/permissions";
import { sessionFrom } from "@/lib/auth/server";

export async function GET(req: NextRequest) {
  try {
    const indices = await withLivePollWait(req, () => getIndices());
    // ?scope=global：另外附各國指數（預設不附，首頁輪詢不用多抓）
    // 各國指數屬於「全球市場」權限（沒有登入身分＝本機服務金鑰，不限制）
    const session = sessionFrom(req);
    if (req.nextUrl.searchParams.get("scope") === "global") {
      if (session && !hasPerm(session.perms, [PERM.GLOBAL])) return NextResponse.json({ error: "🔐 各國指數需要「全球市場」權限" }, { status: 403 });
      const g = await getGlobalMarkets();
      return NextResponse.json({ indices, global: g.items.filter((i) => i.group === "equity"), missing: g.missing, note: g.note });
    }
    return NextResponse.json({ indices });
  } catch (err) {
    console.error("[indices] getIndices failed:", err);
    return NextResponse.json({ error: "取得指數時發生錯誤" }, { status: 500 });
  }
}
