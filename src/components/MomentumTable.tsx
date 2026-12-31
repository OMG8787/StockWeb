import Link from "next/link";
import { momentumTone } from "@/lib/momentumTone";
import WatchlistButton from "./WatchlistButton";
import SignalTags from "./SignalTags";
import { formatPercent, formatPrice, priceDirectionClass } from "@/lib/format";
import type { MomentumItem } from "@/lib/data";
import { AdviceBadge } from "./WatchAdviceContext";

/** showAdvice：每檔右側顯示「本站建議」（要包在 WatchAdviceProvider 裡；只有台股） */
export default function MomentumTable({ items, showAdvice = false }: { items: MomentumItem[]; showAdvice?: boolean }) {
  if (items.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-(--text-muted)">目前沒有同時符合多個技術訊號的股票</p>
    );
  }

  return (
    <div className="space-y-2">
      {items.map((item) => (
        <div
          key={`${item.market}:${item.symbol}`}
          className="flex items-center justify-between gap-3 rounded-md border border-(--gridline) p-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <WatchlistButton symbol={item.symbol} market={item.market} name={item.name} />
            <div className="min-w-0 flex-1">
              <Link href={`/stock/${item.symbol}?market=${item.market}`} prefetch={false} className="font-medium hover:text-(--accent)">
                {item.name}
                <span className="ml-1.5 text-(--text-muted) tabular-nums">{item.symbol}</span>
              </Link>
              <div className="mt-1">
                {momentumTone(item.signals) === "bear" && (
                  <span className="mr-1 rounded bg-(--price-down)/12 px-1.5 py-0.5 text-[11px] font-medium text-(--price-down)" title="空方訊號多於多方（跌破均線、連跌等），是轉弱警訊，不是買進候選">
                    空方訊號
                  </span>
                )}
                <SignalTags signals={item.signals} />
              </div>
            </div>
          </div>
          <div className="shrink-0 text-right">
            {showAdvice && item.market === "TW" && (
              <div className="mb-0.5 text-[11px] text-(--text-muted)" title="本站綜合評等的結論（要不要買以這個為準）">
                本站建議 <AdviceBadge market="TW" symbol={item.symbol} />
              </div>
            )}
            <div className="tabular-nums font-medium">{formatPrice(item.price, item.market === "TW" ? "TWD" : "USD")}</div>
            <div className={`text-sm tabular-nums ${priceDirectionClass(item.changePercent)}`}>
              {formatPercent(item.changePercent)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
