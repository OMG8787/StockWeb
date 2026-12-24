import { NextResponse, type NextRequest } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getExplanation } from "@/lib/ai/explainData";

export const maxDuration = 60;

/** 為什麼這樣判斷：一檔股票目前結論的完整依據（跟今日建議、AI 問答同一個評等） */
export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  const m = req.nextUrl.searchParams.get("market");
  try {
    const e = await getExplanation(symbol, m === "TW" || m === "US" ? m : undefined);
    return e
      ? NextResponse.json(e)
      : NextResponse.json({ error: `${symbol} 的日K或法人資料暫時抓不到，算不出判斷；請確認代號，或稍後再試` }, { status: 404 });
  } catch (err) {
    console.error("[explain] failed:", err);
    return NextResponse.json({ error: "判斷依據暫時算不出來，請稍後再試" }, { status: 503 });
  }
}
