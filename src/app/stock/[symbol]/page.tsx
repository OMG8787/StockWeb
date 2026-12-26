import { Suspense } from "react";
import { notFound } from "next/navigation";
import ChipsRatioSummary, { ChipsRatioSummarySkeleton } from "@/components/ChipsRatioSummary";
import type { Metadata } from "next";
import StockChart from "@/components/StockChartLazy";
import AskAboutButton from "@/components/AskAboutButton";
import RequirePerm from "@/components/RequirePerm";
import { PERM } from "@/lib/auth/permissions";
import WatchlistButton from "@/components/WatchlistButton";
import FundamentalsCard from "@/components/FundamentalsCard";
import EarningsCard from "@/components/EarningsCard";
import ChipsCard from "@/components/ChipsCard";
import TrustStockCard from "@/components/TrustStockCard";
import SocialSentimentCard from "@/components/SocialSentimentCard";
import StockNewsCard, { StockNewsCardSkeleton } from "@/components/StockNewsCard";
import MarketDepthCard from "@/components/MarketDepthCard";
import LiveQuoteHeader from "@/components/LiveQuoteHeader";
import PriceAlertForm from "@/components/PriceAlertForm";
import StockGaugesSection from "@/components/gauges/StockGaugesSection";
import StockEventsCard from "@/components/StockEventsCard";
import ValuationRiverCard from "@/components/ValuationRiverCard";
import ExplainCard from "@/components/ExplainCard";
import EtfPremiumCard from "@/components/EtfPremiumCard";
import { ensureTwUniverseWarm, findInUniverse } from "@/lib/data/universe";
import { DashboardSkeleton } from "@/components/gauges/MarketDashboardView";
import { getQuote, getFundamentals, getEarnings, getChips, getMarketDepth, getMaterialAnnouncements, detectMarket, normalizeSymbol } from "@/lib/data";
import type { Market } from "@/lib/data";
import { formatPercent, formatPrice } from "@/lib/format";

export const revalidate = 0;

interface PageProps {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<{ market?: string }>;
}

export async function generateMetadata({ params, searchParams }: PageProps): Promise<Metadata> {
  const { symbol } = await params;
  const { market } = await searchParams;
  const marketHint = market === "TW" || market === "US" ? (market as Market) : undefined;
  const resolvedSymbol = normalizeSymbol(symbol);
  const resolvedMarket = marketHint ?? detectMarket(resolvedSymbol);
  const marketLabel = resolvedMarket === "TW" ? "台股" : "美股";

  const quote = await getQuote(symbol, marketHint);
  if (!quote) {
    return {
      title: `${resolvedSymbol}（${marketLabel}）`,
      description: `查詢 ${resolvedSymbol}（${marketLabel}）即時報價、K 線圖與技術訊號。`,
      alternates: { canonical: `/stock/${resolvedSymbol}?market=${resolvedMarket}` },
    };
  }

  const title = `${quote.name}（${quote.symbol}）${marketLabel}即時報價`;
  const description = `${quote.name}（${quote.symbol}）${marketLabel}目前 ${formatPrice(quote.price, quote.currency)} ${quote.currency}，${
    quote.change >= 0 ? "上漲" : "下跌"
  } ${formatPercent(quote.changePercent)}。查看即時報價、K 線圖、成交量與客觀技術訊號。`;

  return {
    title,
    description,
    alternates: { canonical: `/stock/${quote.symbol}?market=${quote.market}` },
    openGraph: { title, description },
    twitter: { title, description },
  };
}

export default async function StockDetailPage({ params, searchParams }: PageProps) {
  const { symbol } = await params;
  const { market } = await searchParams;
  if (!symbol) notFound();

  const marketHint = market === "TW" || market === "US" ? (market as Market) : undefined;
  const [quote, fundamentals, earnings, chips, marketDepth, announcements] = await Promise.all([
    getQuote(symbol, marketHint),
    getFundamentals(symbol, marketHint),
    getEarnings(symbol, marketHint),
    getChips(symbol, marketHint),
    getMarketDepth(symbol, marketHint),
    getMaterialAnnouncements(symbol, marketHint),
  ]);

  if (!quote) {
    const resolvedSymbol = normalizeSymbol(symbol);
    const resolvedMarket = marketHint ?? detectMarket(resolvedSymbol);
    return (
      <div className="rounded-lg border border-(--gridline) bg-(--surface-1) p-6 text-center">
        <h1 className="text-lg font-semibold">
          {resolvedSymbol}（{resolvedMarket === "TW" ? "台股" : "美股"}）目前無法取得即時資料
        </h1>
        <p className="mt-2 text-sm text-(--text-secondary)">
          可能是資料來源暫時無法連線或代碼不存在，請稍後再試一次。
        </p>
      </div>
    );
  }

  if (quote.market === "TW") await ensureTwUniverseWarm();
  const isEtf = quote.market === "TW" && findInUniverse(quote.symbol, "TW")?.kind === "etf";

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <WatchlistButton symbol={quote.symbol} market={quote.market} name={quote.name} size="md" />
              <h1 className="text-2xl font-bold" data-no-gloss>{quote.name}</h1>
              <span className="rounded bg-(--page-plane) px-2 py-0.5 text-xs text-(--text-muted)">
                {quote.symbol} · {quote.market === "TW" ? "台股" : "美股"}
              </span>
            </div>
          </div>
          <RequirePerm need={[PERM.AI_CHAT]}>
            <AskAboutButton symbol={quote.symbol} market={quote.market} name={quote.name} />
          </RequirePerm>
        </div>

        {/* 融資使用率／外資持股比例／大戶持股比例：放在價格正下方、開高低收格子之前，
            手機第一屏就能看完三項（使用者要求不用往下捲、不用點開）。Suspense 串流：
            集保 CSV 冷啟動較慢時不會拖住上方報價與整頁渲染。 */}
        <LiveQuoteHeader
          initialQuote={quote}
          afterPrice={
            quote.market === "TW" ? (
              <Suspense fallback={<ChipsRatioSummarySkeleton />}>
                <ChipsRatioSummary symbol={quote.symbol} emerging={quote.board === "emerging"} />
              </Suspense>
            ) : undefined
          }
        />
      </section>

      {/* 2026-12-24 個股儀表列（散戶、主力、融資券使用率、比較指數、推薦度＋大盤參考）：Suspense 串流不拖住報價。 */}
      <Suspense fallback={<DashboardSkeleton label="個股儀表" />}>
        <StockGaugesSection symbol={quote.symbol} market={quote.market} />
      </Suspense>

      {/* 2026-12-25 為什麼這樣判斷：點開才讀，內容跟今日建議、AI 問答同一個評等 */}
      <ExplainCard symbol={quote.symbol} market={quote.market} />

      {/* 2026-12-24 事件與風險（處置／注意股、除權息、法說、財報與月營收期限、當沖比、借券賣出）：限台股，Suspense 串流。 */}
      {quote.market === "TW" && quote.board !== "emerging" && (
        <Suspense fallback={<DashboardSkeleton label="事件與風險" />}>
          <StockEventsCard symbol={quote.symbol} />
        </Suspense>
      )}

      {/* 2026-12-24 ETF 估計淨值與折溢價；個股則是本益比／殖利率河流圖（貴不貴的歷史錨），兩者都 Suspense 串流。 */}
      {isEtf && (
        <Suspense fallback={<DashboardSkeleton label="估計淨值與折溢價" />}>
          <EtfPremiumCard symbol={quote.symbol} />
        </Suspense>
      )}
      {quote.market === "TW" && !isEtf && quote.board !== "emerging" && (
        <Suspense fallback={<DashboardSkeleton label="本益比／殖利率河流圖" />}>
          <ValuationRiverCard symbol={quote.symbol} />
        </Suspense>
      )}

      <FundamentalsCard fundamentals={fundamentals} currency={quote.currency} price={quote.price} />

      <EarningsCard earnings={earnings} currency={quote.currency} market={quote.market} />

      {/* 美股限定：Reddit／X／新聞社群情緒（額度極少，只讀批次快照，見 lib/data/sentiment.ts） */}
      {quote.market === "US" && (
        <Suspense fallback={null}>
          <SocialSentimentCard symbol={quote.symbol} />
        </Suspense>
      )}

      {quote.market === "TW" && <MarketDepthCard depth={marketDepth} />}

      {quote.market === "TW" && <ChipsCard chips={chips} announcements={announcements} />}

      {quote.market === "TW" && quote.board !== "emerging" && (
        <RequirePerm need={[PERM.TRUST_FLOW]}>
          <TrustStockCard symbol={quote.symbol} />
        </RequirePerm>
      )}

      {/* 相關新聞：多來源＋Muse 寫入（Suspense 串流，抓新聞慢時不拖住整頁） */}
      <Suspense fallback={<StockNewsCardSkeleton market={quote.market} />}>
        <StockNewsCard symbol={quote.symbol} market={quote.market} name={quote.name} />
      </Suspense>

      <PriceAlertForm symbol={quote.symbol} market={quote.market} name={quote.name} currency={quote.currency} />

      <StockChart symbol={quote.symbol} market={quote.market} currentPrice={quote.price} />
      <p className="text-xs text-(--text-muted)">
        圖表上方標籤為根據歷史價量計算出的客觀技術訊號（例如成交量、均線、區間高低），僅描述數據現況，不是買賣建議。
      </p>
    </div>
  );
}
