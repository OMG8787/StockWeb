import { NextResponse, type NextRequest } from "next/server";
import { PredictionError, predictionsReport } from "@/lib/predictions/ledger";

/** 預測帳本查詢（系統與 Muse 雙方預測、計分、比較摘要）：?from&to（YYYY-MM-DD，預設最近 14 天）&source（system|muse）&kind（linkage|rrg-rotation）&summaryDays */
export async function GET(req: NextRequest) {
  try {
    return NextResponse.json(await predictionsReport(req.nextUrl.searchParams));
  } catch (err) {
    if (err instanceof PredictionError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[global] predictions failed:", err);
    return NextResponse.json({ error: "預測帳本暫時讀不到，請稍後再試" }, { status: 503 });
  }
}
