import { getValuation } from "@/lib/data/valuationHistory";
import ValuationRiverChart from "./ValuationRiverChart";

/** 個股頁「本益比／殖利率河流圖」（伺服器元件，Suspense 串流；資料與結論句來自 lib/data/valuationHistory 與 lib/valuation/river）。 */
export default async function ValuationRiverCard({ symbol }: { symbol: string }) {
  const v = await getValuation(symbol).catch(() => null);
  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5" aria-labelledby="valuation-river-title">
      <h2 id="valuation-river-title" className="mb-2 text-base font-semibold">
        📈 本益比／殖利率河流圖
      </h2>
      {!v || "error" in v ? (
        <p className="text-sm text-(--text-muted)">{v && "error" in v ? v.message : "估值資料暫時取不到，請稍後再試。"}</p>
      ) : (
        <div className="space-y-3">
          <p className="rounded-xl bg-(--page-plane) px-3 py-2 text-sm">{v.conclusion}</p>
          <ValuationRiverChart per={v.per} yld={v.yield} asOf={v.asOf} />
          {v.notes.map((n) => (
            <p key={n} className="text-xs text-amber-700">
              {n}
            </p>
          ))}
          <p className="text-xs text-(--text-muted)">
            資料至 {v.asOf}（{v.source === "finmind" ? "FinMind 公開資料，本益比與殖利率來自證交所／櫃買" : "證交所／櫃買"}），歷史 {v.historyStart} 起共 {v.historyDays} 個交易日。
            估值位置只是跟自己的過去比，景氣與獲利轉折時可能長期偏離，僅供參考。
          </p>
        </div>
      )}
    </section>
  );
}
