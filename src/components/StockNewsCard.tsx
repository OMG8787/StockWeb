import { getStockNewsItems } from "@/lib/newsExtras";
import { formatTaipeiDateTime } from "@/lib/format";
import NewsOriginBadges from "@/components/NewsOriginBadges";

const SHELL = "rounded-lg border border-(--gridline) bg-(--surface-1) p-4 sm:p-6";

function Header({ market }: { market: "TW" | "US" }) {
  return (
    <div className="mb-3">
      <h2 className="text-lg font-semibold">相關新聞</h2>
      <p className="mt-1 text-xs text-(--text-muted)">
        來源：{market === "TW" ? "官方重大訊息、Google 新聞、鉅亨網、Yahoo 股市" : "Google 新聞（中英文）、Finnhub"}，以及 Muse 寫入的新聞與社群貼文。標「⚠️ 社群／未經證實」的是社群消息，請勿當成事實。
      </p>
    </div>
  );
}

/** 個股頁「相關新聞」（伺服器元件，放在 Suspense 裡串流，抓新聞較慢時不拖住整頁）。 */
export default async function StockNewsCard({ symbol, market, name }: { symbol: string; market: "TW" | "US"; name: string }) {
  const items = await getStockNewsItems(symbol, market, name).catch(() => []);
  return (
    <section className={SHELL}>
      <Header market={market} />
      {items.length === 0 ? (
        <p className="text-sm text-(--text-secondary)">近兩週沒有找到這檔的相關新聞，或新聞來源暫時無法連線。</p>
      ) : (
        <ul className="divide-y divide-(--gridline)">
          {items.map((item) => (
            <li key={item.id} className="py-2">
              {item.link ? (
                <a href={item.link} target="_blank" rel="noopener noreferrer" className="text-sm font-medium hover:underline">
                  {item.title}
                </a>
              ) : (
                <span className="text-sm font-medium">{item.title}</span>
              )}
              <p className="mt-0.5 text-xs text-(--text-muted)">
                {item.source}
                {item.pubDate && ` · ${formatTaipeiDateTime(item.pubDate).slice(0, -3)}`}
                {item.origin && item.origin.label !== item.source && <NewsOriginBadges origin={item.origin} />}
              </p>
              {item.summary && item.origin?.label === "Muse 寫入" && <p className="mt-1 text-xs text-(--text-secondary)">{item.summary}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StockNewsCardSkeleton({ market }: { market: "TW" | "US" }) {
  return (
    <section className={SHELL}>
      <Header market={market} />
      <div className="h-24 animate-pulse rounded bg-(--page-plane)" />
    </section>
  );
}
