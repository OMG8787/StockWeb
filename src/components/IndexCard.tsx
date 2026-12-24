import type { IndexQuote } from "@/lib/data";
import { formatPercent, formatPrice, priceDirectionClass } from "@/lib/format";
import CountUpNumber from "./gauges/CountUpNumber";

export default function IndexCard({ index }: { index: IndexQuote }) {
  return (
    <div className="candy-lift rounded-xl border border-(--gridline) bg-(--surface-1) p-4">
      <p className="text-sm text-(--text-secondary)">{index.name}</p>
      {/* 輪詢拿到新點位時數字跳動到新值（第一次顯示不跳，from＝目前值）；最後文字一律是 formatPrice 的結果。 */}
      <p className="mt-1 text-2xl font-semibold tabular-nums">
        <CountUpNumber value={index.price} from={index.price} decimals={2} flash finalText={formatPrice(index.price, "USD")} />
      </p>
      <p className={`mt-1 text-sm font-medium tabular-nums ${priceDirectionClass(index.change)}`}>
        {index.change > 0 ? "▲" : index.change < 0 ? "▼" : "–"} {formatPrice(Math.abs(index.change), "USD")} (
        {formatPercent(index.changePercent)})
      </p>
    </div>
  );
}
