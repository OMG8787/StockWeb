import { NextResponse, type NextRequest } from "next/server";
import { getGlobalSeries, MAX_SERIES } from "@/lib/global/markets";
import { ASSET_BY_KEY } from "@/lib/global/assets";
import { RANGE_DAYS, type GlobalRange } from "@/lib/global/calc";

export const maxDuration = 60;

/** 走勢疊圖：?keys=btc,taiex（最多 6 個）&range=1m|3m|6m|1y；數值是區間起點以來的漲跌幅（殖利率是百分點） */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const range = q.get("range") ?? "3m";
  const keys = (q.get("keys") ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  if (!(range in RANGE_DAYS)) return NextResponse.json({ error: "range 只能是 1m、3m、6m、1y" }, { status: 400 });
  if (keys.length === 0 || keys.length > MAX_SERIES) return NextResponse.json({ error: `keys 要給 1～${MAX_SERIES} 個，用逗號分開` }, { status: 400 });
  const bad = keys.filter((k) => !ASSET_BY_KEY.has(k));
  if (bad.length) return NextResponse.json({ error: `沒有這個市場：${bad.join("、")}（可用的 key 見 /api/global/markets）` }, { status: 400 });
  try {
    return NextResponse.json(await getGlobalSeries(keys, range as GlobalRange));
  } catch (err) {
    console.error("[global] getGlobalSeries failed:", err);
    return NextResponse.json({ error: "走勢資料暫時抓不到，請稍後再試" }, { status: 503 });
  }
}
