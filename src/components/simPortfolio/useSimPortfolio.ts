"use client";

import { useCallback, useState } from "react";
import { getPollDecision } from "@/lib/pollingSchedule";
import { useLivePolling } from "@/lib/useLivePolling";
import type { SimPortfolioView } from "@/lib/simPortfolio/view";
import type { SimProfileId } from "@/lib/simPortfolio/profiles";

/** 伺服器沒回應時不要無限等（畫面會一直停在載入中） */
const FETCH_TIMEOUT_MS = 30_000;

/**
 * 首頁卡片與 /portfolio 頁共用：抓 /api/sim-portfolio，台股盤中跟全站同一套輪詢節奏（useLivePolling＋getPollDecision）。
 * 全站自動刷新（lib/autoRefresh.ts）把資料分三類：這裡淨值隨報價變，屬「報價類」，用 useLivePolling＋pollingSchedule（盤中 30 秒、
 * 背景分頁暫停、14:40 補抓一次）正是共用機制；/portfolio 沒有伺服器渲染的即時數字，不需要在 serverRefreshMs 補路徑。
 */
export function useSimPortfolio(trades?: number, profile: SimProfileId = "aggressive"): { data: SimPortfolioView | null; failed: boolean; retry: () => void } {
  const [data, setData] = useState<SimPortfolioView | null>(null);
  const [failed, setFailed] = useState(false);
  const qs = [trades ? `trades=${trades}` : "", profile !== "aggressive" ? `profile=${profile}` : ""].filter(Boolean).join("&");
  const url = `/api/sim-portfolio${qs ? `?${qs}` : ""}`;
  const onFetch = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as SimPortfolioView);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [url]);
  useLivePolling({ decide: (now, settled) => getPollDecision("TW", now, settled), onFetch, fetchOnMount: true, restartKey: url });
  const retry = useCallback(() => {
    setFailed(false);
    void onFetch();
  }, [onFetch]);
  // 切換路線後、新資料回來前不顯示另一條路線的舊資料
  const shown = data && (data.profile ?? "aggressive") === profile ? data : null;
  return { data: shown, failed: failed && !shown, retry };
}

export const ntd = (v: number) => `${v < 0 ? "-" : ""}${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
export const pct = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);
export const tone = (v: number | null | undefined) => (v == null || v === 0 ? "" : v > 0 ? "text-(--price-up)" : "text-(--price-down)");
export const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** 模擬組合免責聲明：積極派 14:35 由 AI 寫每日檢討，保守派與 Muse 提案不寫；盤後定價時點已取消（舊紀錄才有）。 */
export function simDisclaimer(profile: SimProfileId): string {
  const ai = profile !== "aggressive" ? "AI 不參與買賣、也不寫檢討" : "AI 只寫每日檢討";
  return `模擬交易、非投資建議：虛擬資金 100 萬元，買賣全部由本站程式依「本站綜合評等」與各路線的固定規則自動決定（${ai}）。盤中買用最佳賣價、賣用最佳買價，漲跌停鎖死視為買不到／賣不掉，單筆不超過當日成交量 5%；已計手續費與證交稅、未計最低手續費。`;
}
