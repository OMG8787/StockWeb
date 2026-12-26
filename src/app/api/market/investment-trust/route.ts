import { NextRequest, NextResponse } from "next/server";
import { getTrustFlow, getTrustFlowForSymbol, TRUST_FLOW_LIST_LIMIT } from "@/lib/data/investmentTrust";

/**
 * 投信每日動向（lib/data/investmentTrust.ts）：投信連買／連賣、近 5／20 日累計買賣超（張、估算金額）、占量比、占股本比。
 * ?symbol=2330 → 單一檔；否則回各種名單（buy5／sell5／streakBuy／streakSell／turnToBuy），?limit=1～50（預設 30）。
 * 權限：投信動向（permissions.ts PERM.TRUST_FLOW）。
 */
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = sp.get("symbol")?.trim().toUpperCase();
  try {
    if (symbol) {
      if (!/^[0-9A-Z]{4,6}$/.test(symbol)) return NextResponse.json({ error: "symbol 格式不正確（台股代號，例如 2330）" }, { status: 400 });
      return NextResponse.json({ symbol, ...(await getTrustFlowForSymbol(symbol)) });
    }
    const limitRaw = sp.get("limit");
    const limit = limitRaw == null ? TRUST_FLOW_LIST_LIMIT : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) return NextResponse.json({ error: "limit 只能是 1～50 的整數" }, { status: 400 });
    return NextResponse.json(await getTrustFlow(limit));
  } catch (err) {
    console.error("[market] investment-trust failed:", err);
    return NextResponse.json({ error: "取得投信動向時發生錯誤" }, { status: 500 });
  }
}
