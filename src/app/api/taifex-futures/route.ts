import { NextRequest, NextResponse } from "next/server";
import { withLivePollWait } from "@/lib/data/livePollContext";
import { getTaifexDayFutures, getTaifexNightFutures } from "@/lib/data";

/** 台指期近月：night＝夜盤、day＝日盤；quote 保留給舊呼叫端（＝夜盤）。 */
export async function GET(req: NextRequest) {
  try {
    const [night, day] = await withLivePollWait(req, () =>
      Promise.all([getTaifexNightFutures(), getTaifexDayFutures().catch(() => null)])
    );
    return NextResponse.json({ quote: night, night, day });
  } catch (err) {
    console.error("[taifex-futures] getTaifexFutures failed:", err);
    return NextResponse.json({ error: "取得台指期報價時發生錯誤" }, { status: 500 });
  }
}
