"use client";

import { useEffect, useState } from "react";
import type { Market, SearchItem } from "@/lib/data";
import { getMarketStatus, type MarketStatus } from "@/lib/marketStatus";
import { getPollDecision } from "@/lib/pollingSchedule";
import { useLivePolling } from "@/lib/useLivePolling";
import { livePollInit } from "@/lib/livePoll";
import StockTable from "./StockTable";
import MarketStatusBadge from "./MarketStatusBadge";

/** 排行沒有設任何篩選，空的一定是報價抓不到或剛開盤還沒成交，不是「沒有符合條件」（Muse 12/24 09:04 回報） */
const EMPTY_LABEL = "報價暫時抓不到，正在自動重試…";
const EMPTY_LABEL_GAVE_UP = "報價暫時抓不到，請稍後重新整理";
/** 第一次載入就是空的時候，每隔這麼久重抓一次（收盤後不輪詢，沒有這個就會一直空著） */
const EMPTY_RETRY_MS = 5_000;
const EMPTY_RETRY_MAX = 6;

/**
 * Homepage's 焦點排行 movers table was plain server-rendered data with no
 * client refresh: a tab left open past the initial page load just kept
 * showing whatever price/漲跌幅 was true at that one render forever, which
 * read as "still showing yesterday's numbers" once the market had moved on.
 * Every other price-bearing view on the site (index cards, the stock detail
 * header) already re-polls while the market is open — this brings the
 * homepage movers list in line with that same pattern instead of being the
 * one static exception.
 *
 * 刷新節奏跟全站一致（lib/pollingSchedule.ts）：台股 08:30~14:30 每 10 秒、
 * 收盤後停輪詢並在 14:40 補一次。要留意這份排行底層是「全市場批次報價」
 * （lib/data/index.ts 的 MARKET_MAP_TTL_MS），那份快取盤中是 60 秒、盤後
 * 2 分鐘，所以畫面數字實際最快每分鐘才會換一次——那是刻意的成本取捨：
 * 全市場批次抓取是全站最貴的上游呼叫，縮到 10 秒會讓整個搜尋/排行頁重新
 * 變慢（見 PROGRESS.md 2026-09-11 那次效能事故）。
 */
export default function LiveMoversBoard({
  market,
  initialItems,
  sortBy = "changePercent",
  sortDir = "desc",
  limit = 8,
  showStatus = true,
}: {
  market: Market;
  initialItems: SearchItem[];
  /** 2026-10-05：/highlights 的漲幅／跌幅／成交量榜也共用這個元件，排序條件用參數帶入。 */
  sortBy?: "changePercent" | "volume";
  sortDir?: "asc" | "desc";
  limit?: number;
  /** /highlights 頁首已經有台美市場狀態，各榜不必重複顯示。 */
  showStatus?: boolean;
}) {
  const [items, setItems] = useState(initialItems);
  const [status, setStatus] = useState<MarketStatus>(() => getMarketStatus(market));

  const [emptyTries, setEmptyTries] = useState(0);
  const url = `/api/search?market=${market}&sortBy=${sortBy}&sortDir=${sortDir}&limit=${limit}`;

  useEffect(() => {
    if (items.length > 0 || emptyTries >= EMPTY_RETRY_MAX) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      const data = await fetch(url, { cache: "no-store", signal: ctrl.signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (ctrl.signal.aborted) return;
      if (Array.isArray(data?.items) && data.items.length > 0) setItems(data.items);
      else setEmptyTries((n) => n + 1);
    }, EMPTY_RETRY_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [items.length, emptyTries, url]);
  const emptyLabel = emptyTries >= EMPTY_RETRY_MAX ? EMPTY_LABEL_GAVE_UP : EMPTY_LABEL;

  useLivePolling({
    restartKey: `${market}:${sortBy}:${sortDir}:${limit}`,
    decide: (now, settledDayKey) => {
      setStatus(getMarketStatus(market, now));
      return getPollDecision(market, now, settledDayKey);
    },
    onFetch: async (ctx) => {
      const res = await fetch(url, livePollInit(ctx));
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.items) && data.items.length > 0) setItems(data.items);
    },
  });

  if (!showStatus) return <StockTable items={items} emptyLabel={emptyLabel} />;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <MarketStatusBadge status={status} />
        {status === "closed" && (
          <p className="text-xs text-(--text-muted)">非交易時段，以下為最近一次收盤資訊</p>
        )}
        {/* 08:30 起就會開始輪詢（試撮時段 TWSE/TPEx 已在公布模擬撮合價），所以
            這裡不再宣稱「以下為昨日收盤資訊」——那句話在有試撮價回來時會變成
            不實描述。改用跟 LiveQuoteHeader 一致的誠實措辭：不保證是哪一種價格，
            只明說尚未正式開盤、數字僅供參考。 */}
        {status === "pre-market" && (
          <p className="text-xs text-(--text-muted)">08:30-09:00試撮時段，尚未正式開盤，以下數字僅供參考</p>
        )}
      </div>
      <StockTable items={items} emptyLabel={emptyLabel} />
    </div>
  );
}
