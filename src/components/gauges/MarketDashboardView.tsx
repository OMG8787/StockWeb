import type { Gauge, MarketDashboard } from "@/lib/indicators/types";
import LiveMascot from "@/components/mascot/LiveMascot";
import GaugeCard from "./GaugeCard";

/** 把 ISO 時間轉成台北「MM/DD HH:mm」（產生時間小字用）。 */
export function formatTaipeiTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

/**
 * 首頁「市場儀表板」：吉祥物＋台詞、各項儀表卡。資料全部來自 MarketDashboard（資料層算好），這裡只排版。
 */
export default function MarketDashboardView({ data }: { data: MarketDashboard }) {
  const time = formatTaipeiTime(data.generatedAt);
  return (
    <section
      className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5"
      aria-labelledby="market-dashboard-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="market-dashboard-title" className="text-lg font-bold">
          台股市場儀表板
          {/* 2026-12-25 使用者：「台股、美股都是相同的嗎?現在好像都一樣」——儀表板在台股／美股分頁外面、只用台股資料，標題要講清楚 */}
          <span className="ml-2 text-xs font-normal text-(--text-muted)">依台股資料計算，切換上方台股／美股分頁不會改變</span>
        </h2>
        {time && <span className="text-xs text-(--text-muted)">更新於 {time}</span>}
      </div>
      <LiveMascot mood={data.mascot.mood} line={data.mascot.line} market="TW" size="md" className="mt-2" />
      <GaugeGrid gauges={data.gauges} />
      <p className="mt-3 text-xs text-(--text-muted)">
        各指標由公開資料以固定規則換算成 0～100 分，僅描述市場現況，不是買賣建議；「主力動向」是用免費公開資料推估，不是券商分點進出資料。
      </p>
    </section>
  );
}

export function GaugeGrid({ gauges, wide = false }: { gauges: Gauge[]; wide?: boolean }) {
  if (gauges.length === 0) return <p className="mt-3 text-sm text-(--text-muted)">指標資料暫缺，請稍後再試。</p>;
  return (
    <div className={`mt-3 grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 sm:gap-3 md:grid-cols-3 ${wide ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
      {gauges.map((g) => (
        <GaugeCard key={g.key} gauge={g} />
      ))}
    </div>
  );
}

export function DashboardSkeleton({ label = "台股市場儀表板" }: { label?: string }) {
  return (
    <div className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5" aria-busy="true" aria-label={`${label}載入中`}>
      <div className="h-6 w-32 animate-pulse rounded-lg bg-(--gridline)" />
      <div className="mt-3 h-16 w-64 max-w-full animate-pulse rounded-2xl bg-(--gridline)" />
      <div className="mt-3 grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 sm:gap-3 md:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-52 animate-pulse rounded-xl bg-(--gridline) opacity-60" />
        ))}
      </div>
    </div>
  );
}
