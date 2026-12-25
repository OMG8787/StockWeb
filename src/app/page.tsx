import Link from "next/link";
import { Suspense } from "react";
import MarketTabs from "@/components/MarketTabs";
import MacroCard from "@/components/MacroCard";
import WatchlistSection from "@/components/WatchlistSection";
import DailyBriefCard from "@/components/DailyBriefCard";
import RequirePerm from "@/components/RequirePerm";
import { PERM, hasPerm } from "@/lib/auth/permissions";
import { pageSession } from "@/lib/auth/pageSession";
import SimPortfolioCard from "@/components/simPortfolio/SimPortfolioCard";
import LiveIndices from "@/components/LiveIndices";
import LiveMoversBoard from "@/components/LiveMoversBoard";
import TaifexFuturesCard from "@/components/TaifexFuturesCard";
import RadarMascot from "@/components/mascot/RadarMascot";
import MarketDashboardSection from "@/components/gauges/MarketDashboardSection";
import { FundFlowSection, GlobalStripSection } from "@/components/global/GlobalHomeSections";
import { DashboardSkeleton } from "@/components/gauges/MarketDashboardView";
import { getIndices, getTaifexDayFutures, getTaifexNightFutures, isMacroConfigured, searchStocks } from "@/lib/data";

export const revalidate = 0;

// 2026-10-04「各頁 5 秒內完整顯示」：原本整頁 await 指數＋台指期＋台美兩份全市場
// 排行四項全部到齊才送出任何內容（期間只看到 loading.tsx 的骨架），最慢那一項
// （全市場報價表冷快取時）拖住整頁，連不需要資料的標題區、快報、關注清單都出不來。
// 改成大盤指數、焦點排行各自用 Suspense 串流：首屏先出，兩塊資料各自到齊就各自補上。
async function HomeIndices() {
  const [indices, taifexNight, taifexDay] = await Promise.all([
    getIndices(),
    getTaifexNightFutures(),
    getTaifexDayFutures().catch(() => null),
  ]);
  const twIndices = indices.filter((i) => i.market === "TW");
  const usIndices = indices.filter((i) => i.market === "US");
  return (
    <MarketTabs
      tw={
        <div className="space-y-3">
          <LiveIndices market="TW" initialIndices={twIndices} />
          <TaifexFuturesCard initialNight={taifexNight} initialDay={taifexDay} />
        </div>
      }
      us={<LiveIndices market="US" initialIndices={usIndices} />}
    />
  );
}

async function HomeMovers() {
  const [twMovers, usMovers] = await Promise.all([
    searchStocks({ market: "TW", sortBy: "changePercent", sortDir: "desc" }),
    searchStocks({ market: "US", sortBy: "changePercent", sortDir: "desc" }),
  ]);
  return (
    <MarketTabs
      tw={<LiveMoversBoard market="TW" initialItems={twMovers.slice(0, 8)} />}
      us={<LiveMoversBoard market="US" initialItems={usMovers.slice(0, 8)} />}
    />
  );
}

function BlockSkeleton({ height }: { height: string }) {
  return <div className={`${height} animate-pulse rounded-lg border border-(--gridline) bg-(--surface-1)`} aria-hidden />;
}

export default async function HomePage() {
  // 沒有權限的區塊在伺服器端就不算、不送出（2026-12-25 使用者：「有權限的人才能看到自己可以使用的功能」）
  const perms = (await pageSession())?.perms ?? [];
  const can = (code: number) => hasPerm(perms, [code]);
  return (
    <div className="space-y-10">
      <section
        className="relative overflow-hidden rounded-2xl border border-(--gridline) bg-(--surface-1) p-6 sm:p-10"
        style={{
          backgroundImage:
            "radial-gradient(28rem 16rem at 100% 0%, var(--candy-lilac-soft), transparent 70%), radial-gradient(24rem 14rem at 0% 100%, var(--candy-mint-soft), transparent 70%)",
        }}
      >
        {/* 雷達小精靈（裝飾；沒有市場資料，固定平靜表情、不說話）。手機隱藏，避免擠壓標題。 */}
        <div className="absolute right-6 top-6 hidden sm:right-10 sm:top-8 sm:block">
          <RadarMascot mood="calm" size="lg" />
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight sm:pr-32">
          用最快的方式看懂台股與美股
        </h1>
        <p className="mt-2 max-w-2xl text-(--text-secondary) sm:pr-32">
          即時查詢個股報價、互動走勢圖表，搭配 AI 問答與篩選排行（可用功能依帳號權限而定）。
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            href="/stock/2330"
            className="rounded-full bg-(--accent) px-4 py-2 text-sm font-medium text-white shadow-sm transition-transform hover:-translate-y-0.5 hover:opacity-90"
          >
            試試看：台積電 2330
          </Link>
          <Link
            href="/stock/AAPL?market=US"
            className="rounded-full border border-(--gridline) bg-(--surface-2) px-4 py-2 text-sm font-medium transition-transform hover:-translate-y-0.5 hover:bg-(--page-plane)"
          >
            試試看：Apple AAPL
          </Link>
          <Link
            href="/search"
            className="rounded-full border border-(--gridline) bg-(--surface-2) px-4 py-2 text-sm font-medium transition-transform hover:-translate-y-0.5 hover:bg-(--page-plane)"
          >
            前往搜尋 / 篩選
          </Link>
          {can(PERM.HIGHLIGHTS) && (
            <Link
              href="/highlights"
              className="rounded-full border border-(--gridline) bg-(--surface-2) px-4 py-2 text-sm font-medium transition-transform hover:-translate-y-0.5 hover:bg-(--page-plane)"
            >
              每日焦點榜單
            </Link>
          )}
        </div>
      </section>

      <RequirePerm need={[PERM.ACTION]}>
        <DailyBriefCard />
      </RequirePerm>

      <section>
        <h2 className="mb-3 text-lg font-semibold">大盤指數</h2>
        <Suspense fallback={<BlockSkeleton height="h-44" />}>
          <HomeIndices />
        </Suspense>
        {/* 2026-12-24 市場儀表板（恐懼、散戶、主力、融資券使用率、大盤指數）：獨立 Suspense，
            資料慢時不拖住上方大盤指數與首屏。 */}
        <div className="mt-4">
          <Suspense fallback={<DashboardSkeleton />}>
            <MarketDashboardSection />
          </Suspense>
        </div>
        {can(PERM.MARKET_HEAT) && (
          <Suspense fallback={<div className="mt-4"><BlockSkeleton height="h-40" /></div>}>
            <FundFlowSection />
          </Suspense>
        )}
        {can(PERM.GLOBAL) && (
          <Suspense fallback={<div className="mt-4"><BlockSkeleton height="h-56" /></div>}>
            <GlobalStripSection />
          </Suspense>
        )}
        {/* 總經卡片放在分頁外面（台股/美股分頁都看得到），用 Suspense 串流、不擋首屏；
            沒有 FRED 金鑰時改用公開 CSV（fred.ts），一樣會顯示。 */}
        {isMacroConfigured() && can(PERM.GLOBAL) && (
          <Suspense
            fallback={<div className="mt-3 h-40 animate-pulse rounded-lg border border-(--gridline) bg-(--surface-1)" aria-hidden />}
          >
            <MacroCard />
          </Suspense>
        )}
      </section>

      {/* 2026-10-06 使用者：大盤指數移到快報下面、關注名單移到 AI 模擬上面。 */}
      <WatchlistSection />

      <RequirePerm need={[PERM.SIM_PORTFOLIO]}>
        <SimPortfolioCard />
      </RequirePerm>

      <section>
        <div className="rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
          <div className="flex items-center justify-between mb-1">
            <h2 className="font-semibold">焦點排行（市場資訊，不是推薦）</h2>
            <Link href="/search" className="text-sm text-(--accent) hover:underline">
              查看完整排行 →
            </Link>
          </div>
          <p className="mb-2 text-xs text-(--text-muted)">
            今天漲跌最多、成交最熱的股票{can(PERM.OVERVIEW) && <>；本站的推薦請看 <Link href="/overview" className="text-(--accent) underline">推薦總覽</Link>（以「本站建議」為準）</>}。
          </p>
          <Suspense fallback={<BlockSkeleton height="h-72" />}>
            <HomeMovers />
          </Suspense>
        </div>
      </section>

      <RequirePerm need={[PERM.AI_CHAT]}>
        <section className="rounded-lg border border-(--gridline) bg-(--surface-1) p-6 text-center">
          <h2 className="font-semibold">有問題想問？</h2>
          <p className="mt-1 text-sm text-(--text-secondary)">
            點右下角的 AI 問答，直接用中文問「2330 最近走勢如何？」或「AAPL 現在多少錢？」
          </p>
        </section>
      </RequirePerm>
    </div>
  );
}
