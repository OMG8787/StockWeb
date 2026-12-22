import { NextResponse, type NextRequest } from "next/server";
import { checkSymbolData } from "@/lib/data/dataCheck";
import { readDiscrepancies } from "@/lib/data/discrepancyLog";
import { PERM, hasPerm } from "@/lib/auth/permissions";
import { sessionFrom } from "@/lib/auth/server";

/**
 * 多方比對（唯讀）：同一檔股票的現價、漲跌、昨收、成交量，各來源（官方即時 MIS、官方盤後日行情、Yahoo）的值、
 * 採用值與判斷（lib/data/consensus.ts），加上各來源資料時間距離現在多久（即時性量測，lib/data/freshness.ts）。
 * - GET ?symbol=2330：比對一檔（最多一次 3 檔：symbol=2330,2317,6488）；不一致會寫進當天的差異紀錄。
 * - GET ?discrepancies=YYYY-MM-DD：讀那天的差異紀錄（最多 200 筆）。
 * 要「行情瀏覽」權限；AI 代理（API 金鑰）與本機腳本也可以呼叫。
 */
export const maxDuration = 30;
const MAX_SYMBOLS = 3;

export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !hasPerm(s.perms, [PERM.MARKET])) return NextResponse.json({ error: "🔐 需要「行情瀏覽」權限" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  const day = p.get("discrepancies");
  if (day !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ error: "discrepancies 格式是 YYYY-MM-DD" }, { status: 400 });
    return NextResponse.json({ day, items: await readDiscrepancies(day) });
  }
  const symbols = (p.get("symbol") ?? "")
    .split(",")
    .map((x) => x.trim().toUpperCase())
    .filter((x) => /^[0-9A-Z.]{1,10}$/.test(x));
  if (symbols.length === 0) return NextResponse.json({ error: "缺少 symbol，例如 ?symbol=2330" }, { status: 400 });
  if (symbols.length > MAX_SYMBOLS) return NextResponse.json({ error: `一次最多 ${MAX_SYMBOLS} 檔` }, { status: 400 });
  const results = [];
  // 循序比對（不併發）：避免對上游一次打太多。
  for (const sym of symbols) results.push(await checkSymbolData(sym));
  return NextResponse.json(symbols.length === 1 ? results[0] : { results });
}
