import type { Gauge, StockGauges } from "@/lib/indicators/types";
import LiveMascot from "@/components/mascot/LiveMascot";
import GaugeCard from "./GaugeCard";
import { GaugeGrid, formatTaipeiTime } from "./MarketDashboardView";

/** 個股頁要帶出的大盤參考指標（台股才有）。 */
export const MARKET_REFERENCE_KEYS = ["fear", "index"] as const;

/** 從市場儀表板挑出參考指標；個股資料已經有同 key 的就不重複放。 */
export function pickMarketReference(stockGauges: Gauge[], marketGauges: Gauge[] | null | undefined): Gauge[] {
  if (!marketGauges) return [];
  const have = new Set(stockGauges.map((g) => g.key));
  return MARKET_REFERENCE_KEYS.flatMap((k) => {
    if (have.has(k)) return [];
    const g = marketGauges.find((m) => m.key === k);
    return g ? [g] : [];
  });
}

/**
 * 個股頁儀表列：散戶、主力、融資券使用率、比較指數、推薦度（資料層有什麼就顯示什麼；美股沒有的指標資料層不會放），
 * 台股另外帶出大盤恐懼指數與大盤指數當參考。
 */
export default function StockGaugesView({ data, marketReference = [] }: { data: StockGauges; marketReference?: Gauge[] }) {
  const time = formatTaipeiTime(data.generatedAt);
  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5" aria-labelledby="stock-gauges-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="stock-gauges-title" className="text-lg font-bold">
          個股儀表
        </h2>
        {time && <span className="text-xs text-(--text-muted)">更新於 {time}</span>}
      </div>
      <LiveMascot mood={data.mascot.mood} line={data.mascot.line} market={data.market} size="sm" className="mt-2" />
      <GaugeGrid gauges={data.gauges} wide={data.gauges.length === 5} />
      {marketReference.length > 0 && (
        <div className="mt-4">
          <h3 className="text-sm font-bold text-(--text-secondary)">大盤參考</h3>
          <div className="mt-2 grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 sm:gap-3 md:grid-cols-3 lg:grid-cols-4">
            {marketReference.map((g) => (
              <GaugeCard key={g.key} gauge={g} compact />
            ))}
          </div>
        </div>
      )}
      <p className="mt-3 text-xs text-(--text-muted)">
        各指標由公開資料以固定規則換算成 0～100 分，僅描述現況，不是買賣建議；「推薦度」來自本站評等。
      </p>
    </section>
  );
}
