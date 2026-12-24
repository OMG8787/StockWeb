import { NextRequest, NextResponse } from "next/server";
import { getInstitutionalRank, type InstiRankExchange } from "@/lib/data/institutionalRank";
import type { InstiInvestor, InstiSide } from "@/lib/market/instiRank";

const INVESTORS: readonly InstiInvestor[] = ["foreign", "trust", "dealer", "total"];

/**
 * 三大法人買賣超排行（前 20 名＋連續買賣超天數，lib/data/institutionalRank.ts）。
 * ?investor=foreign|trust|dealer|total（預設 total）&side=buy|sell（預設 buy）&days=1|5（預設 1）&exchange=TWSE|TPEX|all（預設 all）
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const investorRaw = sp.get("investor") ?? "total";
  if (!INVESTORS.includes(investorRaw as InstiInvestor)) {
    return NextResponse.json({ error: "investor 只能是 foreign、trust、dealer 或 total" }, { status: 400 });
  }
  const side: InstiSide = sp.get("side") === "sell" ? "sell" : "buy";
  const days = sp.get("days") === "5" ? 5 : 1;
  const exRaw = sp.get("exchange");
  const exchange: InstiRankExchange = exRaw === "TWSE" || exRaw === "TPEX" ? exRaw : "all";
  try {
    return NextResponse.json(await getInstitutionalRank(investorRaw as InstiInvestor, side, days, exchange));
  } catch (err) {
    console.error("[market] getInstitutionalRank failed:", err);
    return NextResponse.json({ error: "取得法人買賣超排行時發生錯誤" }, { status: 500 });
  }
}
