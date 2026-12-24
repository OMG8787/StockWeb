import { NextRequest, NextResponse } from "next/server";
import { ETF_DISCOUNT_NOTE_PCT, ETF_PREMIUM_NOTE, ETF_PREMIUM_WARN_PCT, classifyEtfPremium, etfPremiumMessage, getEtfPremiumMap } from "@/lib/data/etfPremium";

/** ETF 即時折溢價：?symbols=0050,00878（不帶＝全部，依折溢價絕對值由大到小）。資料來源證交所 all_etf。 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("symbols");
  const want = raw
    ? new Set(
        raw
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
          .slice(0, 100)
      )
    : null;
  const all = await getEtfPremiumMap();
  if (all.length === 0) return NextResponse.json({ error: "ETF 折溢價資料暫時取不到，請稍後再試。" }, { status: 503 });
  const items = (want ? all.filter((r) => want.has(r.symbol.toUpperCase())) : [...all])
    .sort((a, b) => Math.abs(b.premiumPct) - Math.abs(a.premiumPct))
    .map((r) => ({ ...r, level: classifyEtfPremium(r.premiumPct), message: etfPremiumMessage(r.premiumPct) }));
  return NextResponse.json(
    { warnPct: ETF_PREMIUM_WARN_PCT, discountPct: ETF_DISCOUNT_NOTE_PCT, count: items.length, items, note: ETF_PREMIUM_NOTE },
    { headers: { "Cache-Control": "private, max-age=20" } }
  );
}
