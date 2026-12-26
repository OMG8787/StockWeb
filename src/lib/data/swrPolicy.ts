import { getMarketStatus, lastSessionOpenMs } from "@/lib/marketStatus";
import { isTwQuoteWindow } from "@/lib/pollingSchedule";
import { isLivePollRequest } from "./livePollContext";
import type { Market } from "./types";

/**
 * 全站「過期先回舊資料、背景更新」（stale-while-revalidate）寬限期的單一權威來源
 * （機制見 cache.ts 的 readThroughSwr）。2026-10-04 使用者要求：快取過期後的第一位
 * 訪客不能現場等整個市場報價或 AI 重算。這裡只放「多久算可接受的舊資料」這組
 * 數字與挑選規則，各資料檔案只負責把結果傳給 cached()／降級變體。
 */

/** 即時報價類（個股報價、全市場報價表、指數、台指期、當日走勢）盤中的寬限期。 */
export const LIVE_SWR_MS = 5 * 60_000;
/**
 * 即時報價類在收盤後／週末的寬限期：數字不會再變，舊值就是正確值。拉到 3 天，
 * 讓週五收盤後寫入的值能撐過整個週末（週末不跑預熱排程），週一第一位訪客也
 * 不用現場等。仍搭配 LIVE_REVALIDATE_WAIT_MS：上游快的時候照樣回新抓的值。
 */
export const OFF_HOURS_SWR_MS = 3 * 24 * 60 * 60_000;
/**
 * 即時報價類遇到過期值時，先等背景重算這麼久：來得及就回新值（盤中輪詢不會因為
 * SWR 每一輪都晚一拍），來不及才回舊值。1.5 秒是「首頁 5 秒內完整顯示」預算裡
 * 留給單一資料源的上限。
 */
export const LIVE_REVALIDATE_WAIT_MS = 1_500;
/**
 * 前景背景輪詢（前端 useLivePolling 每 30 秒一輪，帶 x-live-poll header，見 lib/livePoll.ts）
 * 遇到過期值時的同步等待上限：使用者看不到這段等待，寧可多等一下拿新值，也不要回「上一輪的
 * 舊值」讓畫面永遠晚一輪（2026-10-06 使用者回報盤中報價不夠即時的根因）。6 秒＝單檔 MIS
 * 抓取逾時 4 秒再加一點餘裕，也低於 Vercel Hobby 函式 10 秒上限；超過仍回舊值（背景照樣跑完）。
 */
export const LIVE_POLL_REVALIDATE_WAIT_MS = 6_000;

/** 目前這個請求「過期的即時報價值」要同步等背景重抓多久：輪詢請求 6 秒、其餘（首次載入等）1.5 秒。 */
export function liveRevalidateWaitMs(): number {
  return isLivePollRequest() ? LIVE_POLL_REVALIDATE_WAIT_MS : LIVE_REVALIDATE_WAIT_MS;
}
/** AI 快報／今日建議／新聞牆（含 AI 挑選）的寬限期：絕不讓訪客現場等 AI。 */
export const AI_SWR_MS = 60 * 60_000;
/** 昂貴的全市場掃描（技術指標篩選、多訊號共振、市場歷史包、籌碼整包）的寬限期。 */
export const HEAVY_SWR_MS = 60 * 60_000;

/** 每日／每週才更新一次的全市場整包（外資持股、集保大戶、融資融券、三大法人）。 */
export const DAILY_DATA_SWR_MS = 24 * 60 * 60_000;

/** 這個市場現在是不是「報價會變動」的時段（台股用輪詢窗 08:30~14:30，美股用盤中）。 */
function isLiveSession(market: Market, now: Date = new Date()): boolean {
  return market === "TW" ? isTwQuoteWindow(now) : getMarketStatus("US", now) === "open";
}

/**
 * 即時報價類（單檔報價、全市場報價表、指數、當日走勢）在該市場收盤後／週末的 TTL。
 * 2026-12-27 Upstash 免費額度超標（指令 70 萬／50 萬、傳輸 8／10 GB）：全市場報價表一包約
 * 620KB，收盤後照盤中 25 秒～2 分鐘的節奏重抓、重寫 Redis，數字卻不會再變。
 */
export const OFF_SESSION_QUOTE_TTL_MS = 10 * 60_000;

/**
 * 依市場是否盤中挑報價 TTL：盤中（或 OFF_SESSION_QUOTE_TTL_MS 內就要開盤）用 liveTtlMs，
 * 其餘用 OFF_SESSION_QUOTE_TTL_MS——快開盤時不拉長，避免收盤值蓋過開盤後的頭幾分鐘。
 */
export function sessionAwareQuoteTtl(market: Market, liveTtlMs: number, now: Date = new Date()): number {
  if (isLiveSession(market, now) || isLiveSession(market, new Date(now.getTime() + OFF_SESSION_QUOTE_TTL_MS))) return liveTtlMs;
  return Math.max(liveTtlMs, OFF_SESSION_QUOTE_TTL_MS);
}

/**
 * 昂貴的全市場掃描（技術指標篩選、多訊號共振：各要對上百檔抓 K 線算指標）在該市場
 * 收盤後／週末的 TTL。2026-10-04 Vercel Fluid Active CPU 已用到免費額度約 136%：
 * 收盤後數字不再變動，照盤中 15~30 分鐘的節奏重算純屬浪費。
 */
export const OFF_SESSION_HEAVY_TTL_MS = 3 * 60 * 60_000;

/** 依市場是否盤中挑 TTL：盤中用 liveTtlMs，收盤後／週末用 OFF_SESSION_HEAVY_TTL_MS。 */
export function sessionAwareTtl(market: Market, liveTtlMs: number): number {
  return isLiveSession(market) ? liveTtlMs : Math.max(liveTtlMs, OFF_SESSION_HEAVY_TTL_MS);
}

/**
 * 即時報價類資料的 SWR 選項：盤中寬限 5 分鐘、盤後／週末 3 天，過期時先等 1.5 秒（輪詢請求 6 秒）。
 * staleFloorMs＝最近一次開盤時間：在那之前就過期的舊值是「上一個交易時段」的數字，不當可回的舊值。
 * 2026-12-23 Muse 回報（FB58409903…）：16:56 新聞比對拿到信驊 5274 的 12/22 收盤 11800（−0.72%），
 * 當天其實跌停 10620——前一晚寫入的值寬限期 3 天，收盤後第一位查詢者等 1.5 秒沒等到新值就回了昨天的價。
 */
export function liveSwrOptions(market: Market): { staleWhileRevalidateMs: number; revalidateWaitMs: number; staleFloorMs: number } {
  return {
    staleWhileRevalidateMs: isLiveSession(market) ? LIVE_SWR_MS : OFF_HOURS_SWR_MS,
    revalidateWaitMs: liveRevalidateWaitMs(),
    staleFloorMs: lastSessionOpenMs(market === "TW" ? "TW" : "US"),
  };
}
