"use client";

import { useState } from "react";
import type { TaifexFuturesQuote } from "@/lib/data";
import { formatPercent, formatPrice, priceDirectionClass } from "@/lib/format";
import { getPollDecision, getTaifexPollDecision, IDLE_CHECK_MS, mergePollDecisions } from "@/lib/pollingSchedule";
import { useLivePolling } from "@/lib/useLivePolling";
import { livePollInit } from "@/lib/livePoll";
import CountUpNumber from "./gauges/CountUpNumber";

/**
 * 首頁「大盤指數」下方的台指期（近月合約）小卡：日盤、夜盤各一列。刻意跟 LiveIndices/IndexCard
 * 分開一個元件，因為期貨每一列都要顯示「交易中」／「已收盤」徽章與資料時間，避免使用者
 * 在非交易時段誤以為看到的是即時報價。抓不到資料時顯示「資料暫缺」，絕不用其他數字頂替。
 *
 * 2026-12-24 使用者要求「需要加上夜盤」（原本只有夜盤一列，日盤 08:45~13:45 開盤時卡片仍顯示
 * 前一晚夜盤收盤）→ 加日盤列，輪詢改成台股盤中＋夜盤時段都刷新（其餘時間只在掛載時抓一次）。
 * 「交易中」/「已收盤」徽章完全依賴後端回傳的真實狀態，本站自己算的時段只用來決定要不要發請求。
 */
export default function TaifexFuturesCard({
  initialNight,
  initialDay,
}: {
  initialNight: TaifexFuturesQuote | null;
  initialDay: TaifexFuturesQuote | null;
}) {
  const [night, setNight] = useState(initialNight);
  const [day, setDay] = useState(initialDay);

  useLivePolling({
    fetchOnMount: true,
    // 兩列都沒資料（SSR 那次抓失敗）就每分鐘重試一次，不要讓使用者非得重新整理頁面才救得回來。
    decide: (now) => {
      if (night === null && day === null) return { fetch: true, settle: false, nextCheckMs: IDLE_CHECK_MS };
      const tw = getPollDecision("TW", now);
      return mergePollDecisions([getTaifexPollDecision(now), { ...tw, settle: false }]);
    },
    onFetch: async (ctx) => {
      const res = await fetch("/api/taifex-futures", livePollInit(ctx));
      if (!res.ok) return;
      const data = await res.json();
      setNight(data.night ?? data.quote ?? null);
      setDay(data.day ?? null);
    },
  });

  const label = (day ?? night)?.contractLabel ?? "台指期（近月）";

  return (
    <div className="candy-lift rounded-xl border border-(--gridline) bg-(--surface-1) p-4">
      <p className="text-sm text-(--text-secondary)">{label}</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <SessionRow name="日盤" quote={day} />
        <SessionRow name="夜盤" quote={night} />
      </div>
    </div>
  );
}

function SessionRow({ name, quote }: { name: "日盤" | "夜盤"; quote: TaifexFuturesQuote | null }) {
  if (!quote) {
    return (
      <div>
        <p className="text-[13px] font-medium text-(--text-secondary)">{name}</p>
        <p className="mt-1 text-sm text-(--text-muted)">資料暫缺</p>
      </div>
    );
  }
  const statusLabel = quote.status === "trading" ? `${name}交易中` : quote.status === "closed" ? "已收盤" : "特殊狀態";
  const statusClass =
    quote.status === "trading" ? "bg-(--accent-soft) text-(--accent)" : "bg-(--page-plane) text-(--text-muted)";
  return (
    <div>
      <div className="flex items-center gap-2">
        <p className="text-[13px] font-medium text-(--text-secondary)">{name}</p>
        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium ${statusClass}`}>
          <span
            className={`h-1.5 w-1.5 rounded-full ${quote.status === "trading" ? "bg-(--accent) animate-pulse" : "bg-(--text-muted)"}`}
            aria-hidden
          />
          {statusLabel}
        </span>
      </div>
      {/* formatPrice 的 "USD" 分支給 2 位小數，跟 IndexCard 對指數點位的用法一致（期貨點位不套用 TWD 股價規則）。 */}
      <p className="mt-1 text-2xl font-semibold tabular-nums">
        <CountUpNumber value={quote.price} from={quote.price} decimals={2} flash finalText={formatPrice(quote.price, "USD")} />
      </p>
      <p className={`mt-1 text-sm font-medium tabular-nums ${priceDirectionClass(quote.change)}`}>
        {quote.change > 0 ? "▲" : quote.change < 0 ? "▼" : "–"} {formatPrice(Math.abs(quote.change), "USD")} (
        {formatPercent(quote.changePercent)})
      </p>
      {quote.asOf && (
        <p className="mt-1 text-[12px] text-(--text-muted)">
          {quote.status === "closed" ? `最近一次${name}收盤，資料時間 ` : "資料時間 "}
          {quote.asOf}
        </p>
      )}
    </div>
  );
}
