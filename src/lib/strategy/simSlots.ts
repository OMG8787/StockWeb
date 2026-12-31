import { taipeiWeekday } from "@/lib/pollingSchedule";

/**
 * 盤中型模擬倉的檢查時程（唯一來源：其他地方只能 import 這裡的常數與函式）。
 *
 * 演進：
 * - 2026-10-14 使用者：「我想設定成 10 點、11:30、13:00 檢查看是否需要交易，然後需要有紀錄」→ 三個時點。
 * - 2026-12-29 使用者：「交易時間改為0830開始就要推薦股票了，然後如果有好的買點就可以做動作，不用等固定的三個時間點，
 *   只是這三的時間點要加強關注。」→ 改成：
 *   1. 08:30～08:59 盤前檢查（slot "0830"）：用前一日收盤資料列出今日觀察／預計買進名單，記一筆檢查紀錄，不成交（台股 09:00 才開盤）。
 *   2. 09:00～13:25 連續檢查（slot "cont"）：每 SIM_CONTINUOUS_INTERVAL_MIN 分鐘一次（外部排程每 5 分鐘觸發 warm-cache），有符合條件的買賣就成交。
 *      沒交易也沒異常的不各記一筆，合併成每日一筆摘要（slot "summary"），避免檢查紀錄被洗掉。
 *   3. 10:00、11:30、13:00 維持「重點時點」：一定完整掃描（覆蓋率不足重抓）、一定記一筆檢查紀錄。
 * 收盤後 16:40 只結算淨值、不再交易（/api/cron/sims）。
 */
export type SimCheckSlotId = "0830" | "1000" | "1130" | "1300" | "cont" | "summary" | "manual";

export interface SimCheckSlot {
  id: "1000" | "1130" | "1300";
  label: string;
  /** 台北時間當日第幾分鐘開始（含） */
  start: number;
  /** 最晚到第幾分鐘（含）還算這個時點（前一次沒做成，窗口內下一輪補做） */
  end: number;
}

/** 重點時點 */
export const SIM_CHECK_SLOTS: readonly SimCheckSlot[] = [
  { id: "1000", label: "10:00", start: 10 * 60, end: 11 * 60 + 29 },
  { id: "1130", label: "11:30", start: 11 * 60 + 30, end: 12 * 60 + 59 },
  { id: "1300", label: "13:00", start: 13 * 60, end: 13 * 60 + 25 },
];

/** 盤前檢查窗口（08:30～08:59，不成交） */
export const SIM_PREOPEN_WINDOW = { start: 8 * 60 + 30, end: 8 * 60 + 59 } as const;
/** 連續檢查窗口（09:00～13:25；13:25 之後是收盤集合競價，不再下單） */
export const SIM_CONTINUOUS_WINDOW = { start: 9 * 60, end: 13 * 60 + 25 } as const;
/** 連續檢查間隔（分鐘）：外部排程每 5 分鐘觸發一次，距離上一次檢查（任何時點、含手動）滿這麼久才再檢查 */
export const SIM_CONTINUOUS_INTERVAL_MIN = 30;
/**
 * 自動連續檢查最早幾點開始（台北分鐘數；手動 run 不受限）。2026-12-31 FB8ae9fd 退回：09:00:15 那輪持股 4540 還沒有今天的成交
 * （開盤集合競價結果還沒反映到報價），整輪沒檢查停損；09:05 那輪報價已正常。所以第一次自動檢查等到 09:05。
 */
export const SIM_FIRST_AUTO_CHECK_MIN = 9 * 60 + 5;
/**
 * 同一個模擬倉兩次檢查至少相隔幾分鐘才重新決策：自動檢查（含重點時點）若前面這段時間內剛有檢查（手動或自動）做完，
 * 就沿用那次的結果、不重複決策（FBceffd94：12:59 手動檢查後 13:00 自動班次又加碼一檔，兩次間隔不到 1 分鐘、候選池相同）。
 * 重點時點仍記一筆檢查紀錄，寫明沿用哪一次。手動執行不受這條限制（操作員明確要求），只在回應裡提醒。
 */
export const SIM_RECHECK_GAP_MIN = 2;

/**
 * 一個模擬倉最多保留幾筆檢查紀錄：每天約 盤前 1＋重點 3＋摘要 1＋有交易／異常的連續檢查與手動 數筆 ≈ 6～10 筆，保留約 20～25 個交易日。
 * （CheckLog 存在 Sims 列裡，每 5 分鐘排程會讀整張 Sims 表，不能無限加大。）
 */
export const SIM_CHECK_LOG_KEEP = 150;

/** 台北當日第幾分鐘（台北固定 UTC+8） */
export function taipeiMinuteOfDay(now: Date = new Date()): number {
  return ((now.getUTCHours() + 8) % 24) * 60 + now.getUTCMinutes();
}

/** "HH:MM" → 當日第幾分鐘（格式不對回 null） */
export function minuteOfHm(hm: string | undefined): number | null {
  const m = /^(\d{2}):(\d{2})/.exec(hm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const isWeekday = (now: Date) => {
  const wd = taipeiWeekday(now);
  return wd !== 0 && wd !== 6;
};

/** 現在落在哪個重點時點窗口（不在、或週末回 null） */
export function currentCheckSlot(now: Date = new Date()): SimCheckSlot | null {
  if (!isWeekday(now)) return null;
  const m = taipeiMinuteOfDay(now);
  return SIM_CHECK_SLOTS.find((s) => m >= s.start && m <= s.end) ?? null;
}

/** 盤中型模擬倉此刻的檢查階段：盤前（不成交）、盤中連續檢查（可成交），其餘時間 null（休市日另外由呼叫端判斷） */
export type SimPhase = "preopen" | "continuous";
export function currentSimPhase(now: Date = new Date()): SimPhase | null {
  if (!isWeekday(now)) return null;
  const m = taipeiMinuteOfDay(now);
  if (m >= SIM_PREOPEN_WINDOW.start && m <= SIM_PREOPEN_WINDOW.end) return "preopen";
  if (m >= SIM_CONTINUOUS_WINDOW.start && m <= SIM_CONTINUOUS_WINDOW.end) return "continuous";
  return null;
}

/** 一筆檢查紀錄（存在 Sims 列的 CheckLog 欄，JSON 陣列，舊的在前） */
export interface SimCheck {
  day: string;
  slot: SimCheckSlotId;
  /** 台北時間 HH:MM（摘要＝最近一次連續檢查的時間） */
  at: string;
  scanned: number;
  buys: number;
  sells: number;
  /** 這次的交易摘要（最多 6 筆） */
  trades: string[];
  note: string;
  /** 這次執行的編號（同一次執行寫的交易紀錄 RunId 相同，方便稽核） */
  runId?: string;
  /**
   * 這次用的盤中報價快照（FB8ae9fd／FB18150143）：id 相同＝同一份報價與今日日K；lastQuoteAt＝最後報價時間（台北 HH:MM:SS）；
   * sources＝各來源檔數（mis＝證交所即時、yahooTw＝Yahoo 奇摩股市即時、delayed＝延遲備援、stale＝逾時未更新、missing＝抓不到）
   */
  snapshot?: { id: string; lastQuoteAt: string | null; sources: Record<string, number> };
  /** 每日摘要：當天第一次連續檢查時間、連續檢查次數 */
  firstAt?: string;
  count?: number;
}

/** 當天最後一次「做過決策」的檢查時間（當日第幾分鐘；摘要用它的 at＝最近一次連續檢查）。沒有就 null */
export function lastCheckMinute(checkLog: SimCheck[], day: string): number | null {
  let last: number | null = null;
  for (const c of checkLog) {
    if (c.day !== day) continue;
    const m = minuteOfHm(c.at);
    if (m != null && (last == null || m > last)) last = m;
  }
  return last;
}

/** 這個重點時點今天做過了沒（有一筆該 slot 的紀錄，含「沿用前一次」那種） */
export const slotDone = (checkLog: SimCheck[], day: string, slot: SimCheckSlotId) => checkLog.some((c) => c.day === day && c.slot === slot);

/**
 * 決定此刻某個盤中型模擬倉要做哪種檢查（純函式，給排程與測試用）：
 * - preopen：盤前窗口、今天還沒有 0830 紀錄
 * - key：重點時點窗口、今天還沒有該時點紀錄（reuse＝前 SIM_RECHECK_GAP_MIN 分鐘內剛檢查過，記一筆沿用、不重新決策）
 * - continuous：連續檢查窗口、距上次檢查已滿 SIM_CONTINUOUS_INTERVAL_MIN 分鐘
 * - null：不用檢查
 */
export type SimCheckPlan =
  | { kind: "preopen" }
  | { kind: "key"; slot: SimCheckSlot; reuseFrom: string | null }
  | { kind: "continuous" }
  | null;
export function planSimCheck(checkLog: SimCheck[], day: string, now: Date = new Date()): SimCheckPlan {
  const phase = currentSimPhase(now);
  if (!phase) return null;
  if (phase === "preopen") return slotDone(checkLog, day, "0830") ? null : { kind: "preopen" };
  const m = taipeiMinuteOfDay(now);
  if (m < SIM_FIRST_AUTO_CHECK_MIN) return null;
  // 盤前 0830 不算「上次檢查」：否則間隔 30 分鐘時 09:00 第一次連續檢查會被延後（08:30 到 09:00 未滿 30 分鐘）。
  const last = lastCheckMinute(checkLog.filter((c) => c.slot !== "0830"), day);
  const key = currentCheckSlot(now);
  if (key && !slotDone(checkLog, day, key.id)) {
    const recent = last != null && m - last < SIM_RECHECK_GAP_MIN;
    const hm = recent ? checkLog.filter((c) => c.day === day && minuteOfHm(c.at) === last).at(-1)?.at ?? null : null;
    return { kind: "key", slot: key, reuseFrom: hm };
  }
  if (last == null || m - last >= SIM_CONTINUOUS_INTERVAL_MIN) return { kind: "continuous" };
  return null;
}

/**
 * 把一次「沒交易也沒異常」的連續檢查併進當天摘要（同一天只有一筆 slot=summary，每次更新後移到最後）。
 * 有交易或異常的連續檢查另外各記一筆（呼叫端決定），也算進摘要次數。
 */
export function mergeContinuousSummary(checkLog: SimCheck[], day: string, at: string, scanned: number, notable: boolean): SimCheck[] {
  const old = checkLog.find((c) => c.day === day && c.slot === "summary");
  const count = (old?.count ?? 0) + 1;
  const firstAt = old?.firstAt ?? at;
  const notableCount = (old ? Number(/有交易或異常另列 (\d+) 次/.exec(old.note)?.[1] ?? 0) : 0) + (notable ? 1 : 0);
  const entry: SimCheck = {
    day, slot: "summary", at, scanned, buys: 0, sells: 0, trades: [], firstAt, count,
    note: `${day} 連續檢查（09:00～13:25 每 ${SIM_CONTINUOUS_INTERVAL_MIN} 分鐘）：已檢查 ${count} 次（${firstAt}～${at}），最近一次掃描 ${scanned} 檔${notableCount ? `；有交易或異常另列 ${notableCount} 次` : "；都沒有符合條件的交易"}`,
  };
  return [...checkLog.filter((c) => c !== old), entry];
}

/** 檢查紀錄顯示用的時點名稱 */
export function slotLabel(slot: SimCheckSlotId): string {
  if (slot === "manual") return "手動";
  if (slot === "cont") return "連續檢查";
  if (slot === "summary") return "連續檢查摘要";
  if (slot === "0830") return "盤前 08:30";
  return `${slot.slice(0, 2)}:${slot.slice(2)}`;
}
