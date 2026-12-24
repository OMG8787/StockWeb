import type { AlertNotice } from "./alertFormat";
import { currentAccount } from "@/lib/auth/useProfile";

/**
 * 瀏覽器裡跟提醒有關的紀錄一律依帳號分開：以前共用同一份，換帳號後會拿前一個帳號的名單與訊號來比，
 * 跳出假的「移出關注／AI 移出建議」通知（2026-12-24 使用者回報）。
 */
export const alertKey = (base: string) => `${base}:${currentAccount() ?? "-"}`;

const MUTE_KEY = "sw_alert_mute";
/** 這台裝置暫停跳通知（事件照樣記錄） */
export const isMuted = () => {
  try {
    return localStorage.getItem(alertKey(MUTE_KEY)) === "1";
  } catch {
    return false;
  }
};
export function setMuted(on: boolean): void {
  try {
    if (on) localStorage.setItem(alertKey(MUTE_KEY), "1");
    else localStorage.removeItem(alertKey(MUTE_KEY));
    window.dispatchEvent(new Event(ALERT_EVENTS_CHANGED));
  } catch {
    // 無痕模式存不了
  }
}

/**
 * 「今日事件」紀錄（瀏覽器端）：每次跳出通知時同步記一筆，提醒頁可以隨時回頭看今天發生了哪些事，
 * 不怕通知被關掉或錯過。只存在這台裝置的瀏覽器，保留最近 3 天、最多 100 筆。
 */

export interface AlertEvent extends AlertNotice {
  at: string;
}

export const ALERT_EVENTS_CHANGED = "stockradar:alert-events";
const KEY = "sw_alert_events";
const KEEP_MS = 3 * 86_400_000;
const KEEP_N = 100;

export function readEvents(): AlertEvent[] {
  try {
    const list = JSON.parse(localStorage.getItem(alertKey(KEY)) ?? "[]") as AlertEvent[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function recordEvents(notices: AlertNotice[]): void {
  if (notices.length === 0) return;
  // 伺服器也留一份（查得到哪個帳號、哪條規則、何時）；失敗不影響通知
  void fetch("/api/strategy/alerts/notices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ notices: notices.slice(0, 20).map(({ title, body, source, rule }) => ({ title, body, source, rule })) }),
    keepalive: true,
  }).catch(() => {});
  try {
    const at = new Date().toISOString();
    const cutoff = Date.now() - KEEP_MS;
    const merged = [...notices.map((n) => ({ ...n, at })), ...readEvents()].filter((e) => Date.parse(e.at) >= cutoff).slice(0, KEEP_N);
    localStorage.setItem(alertKey(KEY), JSON.stringify(merged));
    window.dispatchEvent(new Event(ALERT_EVENTS_CHANGED));
  } catch {
    // 無痕模式存不了：通知照常跳，只是提醒頁沒有歷史
  }
}

export function clearEvents(): void {
  try {
    localStorage.removeItem(alertKey(KEY));
    window.dispatchEvent(new Event(ALERT_EVENTS_CHANGED));
  } catch {
    // 同上
  }
}
