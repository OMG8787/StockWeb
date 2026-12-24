/**
 * 即時提醒的通知內容與鬧鐘判斷（純函式；前端 AlertWatcher、提醒頁與測試共用）。
 * 2026-10-08 使用者要求的通知格式：標題是股票，內文每個策略一行，例如
 *   2330 台積電
 *   AI 策略：買進（建議買進）
 *   我的策略：觀察
 * 沒有任何策略出現訊號的股票不通知。
 */

import type { TrackLevel } from "./strategyTrackLabels";

export type Signal = "buy" | "sell" | null;

export interface AlertLine {
  id: string;
  name: string;
  current: Signal;
  summary: string;
  /** 這個策略過去的成績（strategyTrack.ts） */
  track?: { level: TrackLevel; text: string };
}

export interface AlertItem {
  symbol: string;
  name: string;
  price: number | null;
  allBuy: boolean;
  /** 各策略訊號不一致時的一句綜合判斷；一致時沒有 */
  verdict?: string | null;
  /** 這檔來自哪些追蹤名單（手動／關注清單／AI 建議） */
  from?: Array<"manual" | "watchlist" | "ai" | "smart">;
  lines: AlertLine[];
}

export interface AlertNotice {
  title: string;
  body: string;
  tone: "buy" | "sell" | "info";
  /** 通知卡片左邊的圖示（沒給：info 用 ⏰、其他用 🔔） */
  icon?: string;
}

/** 伺服器警示的一筆觸發（/api/strategy/alerts/server/hits 的欄位子集） */
export interface ServerHit {
  id: string;
  at: string;
  atUtc: string;
  symbol: string;
  name: string;
  kind: string;
  dataDate: string;
  message: string;
  rule: string;
}

/** 顏色照台股慣例：往上的事件紅、往下的綠，其他（ETF 折溢價、融資）中性 */
const HIT_UP = new Set(["price_above", "change_above", "ma_cross_up", "rsi_above", "insti_buy_streak"]);
const HIT_DOWN = new Set(["price_below", "change_below", "ma_cross_down", "rsi_below", "stop_loss"]);
export const hitTone = (kind: string): AlertNotice["tone"] => (HIT_UP.has(kind) ? "buy" : HIT_DOWN.has(kind) ? "sell" : "info");

/** 一次最多跳幾則伺服器警示；更多的合併成一則「另有 N 則」（完整內容在提醒頁的觸發紀錄） */
const MAX_HIT_NOTICES = 4;

/** 新觸發（新到舊）→ 通知。離開網站期間發生的也會補通知，所以內文一律附觸發時間 */
export function serverHitNotices(hits: ServerHit[]): AlertNotice[] {
  const out: AlertNotice[] = hits.slice(0, MAX_HIT_NOTICES).map((h) => {
    const who = `${h.symbol}${h.name ? ` ${h.name}` : ""}`;
    // 標題已經有代號名稱，內文不重複
    const text = h.message.startsWith(`${who} `) ? h.message.slice(who.length + 1) : h.message;
    return { title: `${who}（伺服器警示）`, body: `${text}\n觸發時間 ${h.at.slice(5, 16)}`, tone: hitTone(h.kind), icon: "🛎️" };
  });
  if (hits.length > MAX_HIT_NOTICES) out.push({ title: `另有 ${hits.length - MAX_HIT_NOTICES} 則伺服器警示`, body: "到「即時提醒」頁的觸發紀錄看完整內容", tone: "info", icon: "🛎️" });
  return out;
}

export const AI_LINE_ID = "ai";

/** 每個策略的訊號文字：沒訊號＝觀察；AI 建議策略（本站評等）的賣出側是「先不要買」，買進附上評等名稱 */
export function signalText(l: AlertLine): string {
  if (l.id === AI_LINE_ID) {
    if (l.current === "buy") return `買進（${l.summary}）`;
    if (l.current === "sell") return "先不要買";
    return "觀察";
  }
  return l.current === "buy" ? "買進" : l.current === "sell" ? "賣出" : "觀察";
}

/** 策略名稱縮短：「🤖 AI 建議策略（本站綜合評等）」→「AI 策略」 */
export function lineLabel(l: AlertLine): string {
  return l.id === AI_LINE_ID ? "AI 策略" : l.name;
}

export function formatAlert(it: AlertItem): Omit<AlertNotice, "tone"> {
  const head = `${it.symbol} ${it.name !== it.symbol ? it.name : ""}`.trim() + (it.price != null ? `　${it.price}` : "");
  const lines = it.lines.map((l) => `${lineLabel(l)}：${signalText(l)}`);
  if (it.allBuy && it.lines.length > 1) lines.push(`✅ 全部 ${it.lines.length} 個策略都是買進`);
  if (it.verdict) lines.push(it.verdict);
  return { title: head, body: lines.join("\n") };
}

export function hasSignal(it: AlertItem, notifySell: boolean): boolean {
  return it.lines.some((l) => l.current === "buy" || (notifySell && l.current === "sell"));
}

/**
 * 比對新舊訊號：某檔股票有任一策略「新出現」買進（或賣出，notifySell 時）就通知一次，
 * 內容列出這檔所有策略目前的訊號。第一次看到就已經是買進也會通知（開啟提醒時立刻知道哪些已經是買點）；
 * 賣出只在狀態改變時通知。
 * 訊號消失或沒變不通知。
 */
export function diffAlerts(
  prev: Record<string, string>,
  items: AlertItem[],
  notifySell = true,
): { next: Record<string, string>; notices: AlertNotice[] } {
  const next: Record<string, string> = {};
  const notices: AlertNotice[] = [];
  for (const it of items) {
    let fresh: "buy" | "sell" | null = null;
    for (const l of it.lines) {
      const key = `${it.symbol}|${l.id}`;
      const cur = l.current ?? "";
      next[key] = cur;
      if (prev[key] === cur) continue;
      if (l.current === "buy") fresh = "buy";
      // 賣出只在「從別的狀態變成賣出」時通知（第一次看到就是賣出不通知，避免一開提醒就一堆賣出通知）
      else if (l.current === "sell" && notifySell && key in prev && fresh !== "buy") fresh = "sell";
    }
    if (fresh) notices.push({ ...formatAlert(it), tone: fresh });
  }
  return { next, notices };
}

// ============================================================
// 名單異動（關注清單、AI 今日建議名單）
// ============================================================

export interface NamedSymbol {
  symbol: string;
  name: string;
}

/** 上一次看到的名單（存在瀏覽器；沒有就是第一次） */
/** AI 建議名單近期的移出紀錄（伺服器的建議紀錄，通知用）：名稱、當時評等結論、原因與價位 */
export interface AiRemovalInfo {
  symbol: string;
  name: string;
  label: string;
  reason: string;
  price: number | null;
  time: string;
}

export interface ListState {
  watchlist?: string[];
  ai?: string[];
  /** 代號→名稱（名單變動的通知要寫「名稱＋代碼」，被移出的那檔現在不在名單裡，要靠這份記憶） */
  names?: Record<string, string>;
  /** 已經發過「今日 AI 建議名單」摘要的日期（台北） */
  aiSummaryDay?: string;
}

const label = (x: NamedSymbol) => (x.name && x.name !== x.symbol ? `${x.symbol} ${x.name}` : x.symbol);

/**
 * 比對名單異動。lists 的某一邊是 null＝這次沒勾選或暫時讀不到：略過、不更新（不能誤報成全部被移出）。
 * - 關注清單：第一次只記錄；之後新增／移出各通知一則。
 * - AI 今日建議名單：每天第一次有名單時發一則摘要（今天有哪幾檔）；之後有新增／移出各通知一則。
 */
export function diffLists(
  prev: ListState,
  lists: { watchlist: NamedSymbol[] | null; ai: NamedSymbol[] | null },
  day: string,
  aiRemovals: readonly AiRemovalInfo[] = [],
): { next: ListState; notices: AlertNotice[] } {
  const next: ListState = { ...prev };
  const notices: AlertNotice[] = [];
  // 名稱記憶：這次看到的所有股票名稱（含舊的），移出通知用
  const names: Record<string, string> = { ...(prev.names ?? {}) };
  for (const x of [...(lists.watchlist ?? []), ...(lists.ai ?? [])]) if (x.name && x.name !== x.symbol) names[x.symbol] = x.name;
  next.names = names;
  const nameOf = (s: string, info?: AiRemovalInfo) => label({ symbol: s, name: info?.name || names[s] || s });
  const changes = (before: string[], now: NamedSymbol[]) => ({
    added: now.filter((x) => !before.includes(x.symbol)),
    removed: before.filter((s) => !now.some((x) => x.symbol === s)),
  });
  if (lists.watchlist) {
    if (prev.watchlist) {
      const { added, removed } = changes(prev.watchlist, lists.watchlist);
      for (const x of added) notices.push({ title: `⭐ 新增關注：${label(x)}`, body: "已加入追蹤名單，開始檢查這檔的策略訊號", tone: "info" });
      for (const s of removed) notices.push({ title: `⭐ 移出關注：${nameOf(s)}`, body: "已從追蹤名單移除", tone: "info" });
    }
    next.watchlist = lists.watchlist.map((x) => x.symbol);
  }
  if (lists.ai) {
    if (lists.ai.length > 0 && prev.aiSummaryDay !== day) {
      notices.push({ title: `🤖 今日 AI 建議名單（${lists.ai.length} 檔）`, body: lists.ai.map(label).join(String.fromCharCode(10)), tone: "info" });
      next.aiSummaryDay = day;
    } else if (prev.ai) {
      const { added, removed } = changes(prev.ai, lists.ai);
      for (const x of added) notices.push({ title: `🤖 AI 新增建議：${label(x)}`, body: "本站今日建議名單新增這檔，已加入追蹤名單", tone: "info" });
      for (const s of removed) {
        // 伺服器有記這檔的移出原因就一併寫上（評等轉差／被擠出名單／資料暫缺），沒有才用通用說明
        const info = aiRemovals.find((r) => r.symbol.toUpperCase() === s.toUpperCase());
        const body = info
          ? `${info.label}${info.reason ? `。原因：${info.reason}` : ""}${info.price != null ? `（移出時價位 ${info.price}）` : ""}`
          : "不在本站今日建議名單內了";
        notices.push({ title: `🤖 AI 移出建議：${nameOf(s, info)}`, body, tone: "info" });
      }
    }
    next.ai = lists.ai.map((x) => x.symbol);
  }
  return { next, notices };
}

// ============================================================
// 定時提醒（鬧鐘）
// ============================================================

export interface AlarmSetting {
  id: string;
  /** 台北時間 HH:MM */
  time: string;
  /** weekdays＝週一到週五；daily＝每天 */
  days: "weekdays" | "daily";
  label: string;
  /** 響的時候附上追蹤名單目前有訊號的股票 */
  withSignals: boolean;
  enabled: boolean;
}

export const MAX_ALARMS = 10;
/** 分頁在背景時計時器可能延遲：時間到之後 10 分鐘內還沒響過就補響 */
export const ALARM_GRACE_MIN = 10;

/** 台北現在的日期、星期、分鐘數 */
export function taipeiClock(now: Date = new Date()): { day: string; weekday: number; minutes: number } {
  const t = new Date(now.getTime() + 8 * 3600_000);
  return { day: t.toISOString().slice(0, 10), weekday: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

function toMinutes(time: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

/** 現在要響的鬧鐘（fired：今天已經響過的 `${id}|${日期}`） */
export function dueAlarms(alarms: AlarmSetting[], fired: Set<string>, now: Date = new Date()): AlarmSetting[] {
  const c = taipeiClock(now);
  return alarms.filter((a) => {
    if (!a.enabled) return false;
    if (a.days === "weekdays" && (c.weekday === 0 || c.weekday === 6)) return false;
    const at = toMinutes(a.time);
    if (at < 0 || c.minutes < at || c.minutes > at + ALARM_GRACE_MIN) return false;
    return !fired.has(`${a.id}|${c.day}`);
  });
}

export function normalizeAlarms(raw: unknown): AlarmSetting[] {
  if (!Array.isArray(raw)) return [];
  const out: AlarmSetting[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    const r = (x ?? {}) as Record<string, unknown>;
    const time = String(r.time ?? "");
    const mins = toMinutes(time);
    if (mins < 0 || mins >= 24 * 60) continue;
    const [h, m] = time.split(":");
    let id = /^[A-Za-z0-9_-]{1,20}$/.test(String(r.id)) ? String(r.id) : `A${mins}`;
    while (seen.has(id)) id = `${id.slice(0, 17)}_${out.length}`;
    seen.add(id);
    out.push({
      id,
      time: `${h.padStart(2, "0")}:${m}`,
      days: r.days === "daily" ? "daily" : "weekdays",
      label: String(r.label ?? "").trim().slice(0, 40),
      withSignals: r.withSignals !== false,
      enabled: r.enabled !== false,
    });
    if (out.length >= MAX_ALARMS) break;
  }
  return out;
}
