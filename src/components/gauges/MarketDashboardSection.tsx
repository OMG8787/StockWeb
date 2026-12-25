import { getMarketDashboard } from "@/lib/indicators/market";
import MarketDashboardView from "./MarketDashboardView";

/** 首頁市場儀表板（伺服器元件，放在 Suspense 裡串流，不拖慢首屏）。抓不到就顯示「資料暫缺」，不用假數字頂替。 */
export default async function MarketDashboardSection() {
  const data = await getMarketDashboard().catch(() => null);
  if (!data) return <DashboardUnavailable title="台股市場儀表板" />;
  return <MarketDashboardView data={data} />;
}

export function DashboardUnavailable({ title }: { title: string }) {
  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5">
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mt-2 text-sm text-(--text-muted)">資料暫缺，請稍後再試。</p>
    </section>
  );
}
