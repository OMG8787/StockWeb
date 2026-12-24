import type { StockRiskFlag } from "@/lib/data/events/types";
import { disposalLabel } from "@/lib/data/events/risk";

/**
 * 處置股／注意股警示標籤（清單卡片、個股頁共用）。只是標示，不影響選股、評等或排序。
 * 處置＝紅色（成交受限、回測與實際成交可能有落差），注意股＝橘色。
 */
export default function StockRiskBadge({ flag, today, className = "" }: { flag: StockRiskFlag | undefined; today: string; className?: string }) {
  if (!flag || (!flag.disposal && !flag.attention)) return null;
  return (
    <span className={`inline-flex flex-wrap gap-1 align-middle ${className}`}>
      {flag.disposal && (
        <span
          className="whitespace-nowrap rounded-full bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-red-500"
          title={`${disposalLabel(flag.disposal, today)}：${flag.disposal.measuresText}。處置期間成交受限，買賣前先確認能否成交。`}
        >
          ⚠ {disposalLabel(flag.disposal, today)}
        </span>
      )}
      {flag.attention && (
        <span
          className="whitespace-nowrap rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-amber-600"
          title={`${flag.attention.date.slice(5).replace("-", "/")} 列注意股：${flag.attention.reason}`}
        >
          注意股
        </span>
      )}
    </span>
  );
}
