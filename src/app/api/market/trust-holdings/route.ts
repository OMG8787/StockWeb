import { NextRequest, NextResponse } from "next/server";
import { getTrustHoldersOfSymbol, getTrustHoldingsByCompany, getTrustHoldingsSummary, isKnownTrustCompany } from "@/lib/data/trustHoldings";

/**
 * 投信基金月前十大持股（投信投顧公會，lib/data/trustHoldings.ts）。
 * ?month=YYYYMM（預設最新）；?company=A0005 → 單一投信持股與上月比較；?symbol=2330 → 反查被哪幾家投信列在前十大；都沒給 → 各投信概況。
 * 冷快取時要向公會抓（每月 3 次查詢、可能要數十秒），之後快取 40 天。權限：投信動向（PERM.TRUST_FLOW）。
 */
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const month = sp.get("month");
  if (month != null && !/^\d{6}$/.test(month)) return NextResponse.json({ error: "month 格式是 YYYYMM（例如 202611）" }, { status: 400 });
  const company = sp.get("company")?.trim().toUpperCase();
  const symbol = sp.get("symbol")?.trim().toUpperCase();
  try {
    if (company) {
      if (!isKnownTrustCompany(company)) return NextResponse.json({ error: "company 不是已知的投信代碼（例如 A0005 元大投信）" }, { status: 400 });
      return NextResponse.json(await getTrustHoldingsByCompany(company, month));
    }
    if (symbol) {
      if (!/^[0-9A-Z]{4,6}$/.test(symbol)) return NextResponse.json({ error: "symbol 格式不正確（台股代號，例如 2330）" }, { status: 400 });
      return NextResponse.json(await getTrustHoldersOfSymbol(symbol, month));
    }
    return NextResponse.json(await getTrustHoldingsSummary(month));
  } catch (err) {
    console.error("[market] trust-holdings failed:", err);
    return NextResponse.json({ error: "取得投信持股時發生錯誤（投信投顧公會網站可能暫時無法連線）" }, { status: 502 });
  }
}
