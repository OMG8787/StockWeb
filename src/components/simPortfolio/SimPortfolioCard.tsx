"use client";

import Link from "next/link";
import { useState } from "react";
import type { SimProfileId } from "@/lib/simPortfolio/profiles";
import SimProfileTabs from "./SimProfileTabs";
import AllocationBar from "./AllocationBar";
import SimLoadState from "./SimLoadState";
import { fmtTime, ntd, pct, simDisclaimer, tone, useSimPortfolio } from "./useSimPortfolio";

/** 首頁卡片顯示的持股與交易筆數。 */
const CARD_HOLDINGS = 4;
const CARD_TRADES = 3;

/**
 * 首頁「AI 模擬投資組合」卡：淨值、今日／累計報酬、對照 0050、持股前幾檔、最近交易；點進 /portfolio 看完整。
 * 2026-10-06 使用者：「一樣要顯示在首頁讓人能直接看到AI的成效表現。」
 * 2026-12-28：積極派／保守派／Muse 提案三條路線，卡片上方切換（並列太擠，手機放不下多份持股）。
 */
export default function SimPortfolioCard() {
  const [profile, setProfile] = useState<SimProfileId>("aggressive");
  const { data, failed, retry } = useSimPortfolio(CARD_TRADES, profile);
  const perf = data?.perf;
  return (
    <section className="rounded-lg border border-(--gridline) bg-(--surface-1) p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">🤖 AI 模擬投資組合</h2>
          <SimProfileTabs value={profile} onChange={setProfile} />
        </div>
        <Link href={profile !== "aggressive" ? `/portfolio?profile=${profile}` : "/portfolio"} className="text-sm text-(--accent) hover:underline">
          查看完整持股與交易 →
        </Link>
      </div>
      {!data ? (
        <SimLoadState failed={failed} onRetry={retry} />
      ) : !data.started || !perf ? (
        <p className="mt-2 text-sm text-(--text-secondary)">
          {data.profileSummary ? <span className="mb-1 block text-[12px] text-(--text-muted)">{data.profileLabel}：{data.profileSummary}</span> : null}
          {!data.enabled ? "這個環境沒有設定資料庫，模擬投資組合未啟用。" : data.profile === "muse" && !data.proposal ? "目前沒有提案，影子組合暫停。" : "下一個重點時點（09:30／11:00／12:30）開始自動建倉，之後盤中每 30 分鐘連續檢查。"}
        </p>
      ) : (
        <>
          {data.profileSummary && <p className="mt-2 text-[12px] text-(--text-muted)">{data.profileLabel}：{data.profileSummary}</p>}
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Stat label="目前淨值" value={`${ntd(perf.nav)} 元`} />
            <Stat label="今日" value={pct(perf.dayReturnPct)} cls={tone(perf.dayReturnPct)} />
            <Stat label={`累計（${data.startDay} 起）`} value={pct(perf.totalReturnPct)} cls={tone(perf.totalReturnPct)} />
            <Stat
              label={`vs 0050（同期 0050 ${pct(perf.etfReturnPct)}，自建倉當下價格起算、非今日漲跌）`}
              value={perf.vsEtfPct == null ? "—" : `${perf.vsEtfPct > 0 ? "+" : ""}${perf.vsEtfPct.toFixed(2)} 點`}
              cls={tone(perf.vsEtfPct)}
            />
            <Stat
              label={`vs 00631L（2 倍槓桿，同期 ${pct(perf.levReturnPct)}${data.base?.levFromDay && data.base.levFromDay !== data.startDay ? `，${data.base.levFromDay} 起算` : ""}）`}
              value={perf.vsLevPct == null ? "—" : `${perf.vsLevPct > 0 ? "+" : ""}${perf.vsLevPct.toFixed(2)} 點`}
              cls={tone(perf.vsLevPct)}
            />
          </div>
          <AllocationBar holdings={data.holdings ?? []} cash={data.cash ?? 0} nav={perf.nav} />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <h3 className="text-[13px] font-medium text-(--text-muted)">持股（{data.holdings?.length ?? 0} 檔，現金 {ntd(data.cash ?? 0)} 元）</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {(data.holdings ?? []).slice(0, CARD_HOLDINGS).map((h) => (
                  <li key={h.symbol} className="flex items-baseline justify-between gap-2">
                    <Link href={`/stock/${h.symbol}?market=TW`} className="truncate hover:text-(--accent)">
                      {h.name} <span className="text-(--text-muted) tabular-nums">{h.symbol}</span>
                      <span className="ml-1 text-[12px] text-(--text-muted)" title="占組合淨值的比例（持股市值 ÷ 目前淨值）">
                        占{h.weightPct}%
                      </span>
                    </Link>
                    <span
                      className={`tabular-nums whitespace-nowrap ${tone(h.pnlPct)}`}
                      title={`未實現損益：現價相對平均成本 ${h.avgCost} 的漲跌（已扣假設賣出成本），不是今日漲跌幅`}
                    >
                      {h.pnl > 0 ? "+" : ""}
                      {ntd(h.pnl)} 元 <span className="text-[12px]">({pct(h.pnlPct)})</span>
                    </span>
                  </li>
                ))}
                {(data.holdings?.length ?? 0) > CARD_HOLDINGS && (
                  <li className="text-[12px] text-(--text-muted)">另有 {(data.holdings?.length ?? 0) - CARD_HOLDINGS} 檔，見「查看完整持股與交易」</li>
                )}
                {(data.holdings?.length ?? 0) === 0 && <li className="text-(--text-muted)">目前空手</li>}
              </ul>
            </div>
            <div className="min-w-0">
              <h3 className="text-[13px] font-medium text-(--text-muted)">
                最近交易{(data.pending?.length ?? 0) > 0 && `（另有 ${data.pending!.length} 筆盤後定價委託，${data.rules.fixedFillTime} 成交）`}
              </h3>
              <ul className="mt-1 space-y-1 text-sm">
                {(data.trades ?? []).map((t, i) => (
                  <li key={`${t.at}-${t.symbol}-${i}`} className="flex items-baseline gap-2">
                    <span
                      className={`shrink-0 rounded px-1.5 text-[12px] ${
                        t.status === "rejected" ? "bg-(--page-plane) text-(--text-muted)" : t.side === "buy" ? "bg-(--price-up)/10 text-(--price-up)" : "bg-(--price-down)/10 text-(--price-down)"
                      }`}
                    >
                      {t.status === "rejected" ? "未成交" : t.side === "buy" ? "買" : "賣"}
                    </span>
                    <span className="truncate">
                      {t.name} {t.status === "rejected" ? (t.rejectReason ?? "").replace(/^未成交：/, "") : `${t.shares.toLocaleString("en-US")} 股 @ ${t.price}`}
                    </span>
                    <span className="ml-auto shrink-0 text-[12px] text-(--text-muted) tabular-nums">{fmtTime(t.at)}</span>
                  </li>
                ))}
                {(data.trades?.length ?? 0) === 0 && <li className="text-(--text-muted)">還沒有交易</li>}
              </ul>
            </div>
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-(--text-muted)">{simDisclaimer(profile)}</p>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, cls = "" }: { label: string; value: string; cls?: string }) {
  return (
    <div className="rounded-md bg-(--page-plane) px-3 py-2">
      <div className="text-[12px] text-(--text-muted)">{label}</div>
      <div className={`mt-0.5 text-[15px] font-semibold tabular-nums sm:text-base ${cls}`}>{value}</div>
    </div>
  );
}
