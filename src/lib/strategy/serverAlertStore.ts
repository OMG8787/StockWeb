import { randomUUID } from "node:crypto";
import { getStore, type Row } from "@/lib/auth/store";
import { taipeiNow } from "@/lib/auth/accounts";
import { TW_ETF_CODE } from "@/lib/data/twse";
import { ensureTwUniverseWarm, findInUniverse } from "@/lib/data/universe";
import { getQuote } from "@/lib/data/quote";
import {
  ALERT_KINDS,
  ALL_HOLDINGS,
  alertParamsError,
  alertRuleSignature,
  describeAlertRule,
  isAlertKind,
  normalizeAlertParams,
  SERVER_ALERT_LIMITS,
  type ServerAlertRule,
} from "./serverAlertKinds";
import type { RuleState } from "./serverAlertEval";
import { StrategyError, type Owner } from "./store";

/**
 * 伺服器端警示的儲存（帳號資料庫三張表）：
 * - ServerAlerts：每個帳號一列（ID＝UserId）：Rules（規則 JSON）、State（每條規則的觸發狀態）、
 *   LastEval（最近一次評估摘要）、LastHitAt（最近一次觸發時間；瀏覽器只看這個欄位決定要不要抓新紀錄）。
 *   另有一列 ID＝"__slots" 記盤後時段今天做完了沒（排程用，不屬於任何帳號）。
 *   規則與狀態分兩欄、各自只更新自己那欄：使用者改規則跟排程寫狀態同時發生也不會互相蓋掉。
 * - AlertHits：一次觸發一列（保留 HIT_KEEP_DAYS 天）。
 * - AlertRuns：每次評估一列（所有帳號合併；每帳號的細目在 PerUser 欄，讀取時只回自己的），最多 RUN_KEEP 列。
 */

export const HIT_KEEP_DAYS = 35;
export const RUN_KEEP = 1300;
const META_ID = "__slots";

const newId = (prefix: string) => prefix + randomUUID().replace(/-/g, "").slice(0, 14);
const text = (v: unknown, max: number) => String(v ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, max);
function parseJson<T>(s: string | undefined, fallback: T): T {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
}

export interface UserEvalSummary {
  at: string;
  source: "cron" | "manual";
  timing: string;
  rules: number;
  evaluated: number;
  fired: number;
  failed: Array<{ symbol: string; reason: string }>;
  note?: string;
}

export interface UserAlertRow {
  userId: string;
  account: string;
  rules: ServerAlertRule[];
  state: Record<string, RuleState>;
  lastEval: UserEvalSummary | null;
  lastHitAt: string;
}

function toRule(x: unknown): ServerAlertRule | null {
  const o = (x ?? {}) as Record<string, unknown>;
  if (!isAlertKind(o.kind) || typeof o.id !== "string") return null;
  return {
    id: o.id,
    symbol: text(o.symbol, 12).toUpperCase(),
    name: text(o.name, 40),
    kind: o.kind,
    params: normalizeAlertParams(o.kind, o.params),
    enabled: o.enabled !== false,
    rearm: o.rearm === true,
    note: text(o.note, SERVER_ALERT_LIMITS.noteMax),
    createdAt: text(o.createdAt, 30),
    updatedAt: text(o.updatedAt, 30),
  };
}

function toUserRow(r: Row): UserAlertRow {
  return {
    userId: r.ID,
    account: r.Account ?? "",
    rules: parseJson<unknown[]>(r.Rules, []).map(toRule).filter((x): x is ServerAlertRule => x !== null),
    state: parseJson<Record<string, RuleState>>(r.State, {}),
    lastEval: parseJson<UserEvalSummary | null>(r.LastEval, null),
    lastHitAt: r.LastHitAt ?? "",
  };
}

/** 排程用：所有帳號的規則列＋盤後時段完成紀錄（一次讀整張小表） */
export async function readAllAlertRows(): Promise<{ users: UserAlertRow[]; slots: { day: string; done: string[] } }> {
  const [rows] = (await getStore().batch([{ op: "read", table: "ServerAlerts" }])) as Row[][];
  const meta = rows.find((r) => r.ID === META_ID);
  return {
    users: rows.filter((r) => r.ID && !r.ID.startsWith("__")).map(toUserRow),
    slots: parseJson(meta?.Slots, { day: "", done: [] as string[] }),
  };
}

export async function readUserAlertRow(userId: string): Promise<UserAlertRow> {
  const [rows] = (await getStore().batch([{ op: "readKeys", table: "ServerAlerts", col: "ID", values: [userId] }])) as Row[][];
  const r = rows[0];
  return r ? toUserRow(r) : { userId, account: "", rules: [], state: {}, lastEval: null, lastHitAt: "" };
}

export async function markSlotDone(day: string, done: string[]): Promise<void> {
  await getStore().batch([{ op: "upsert", table: "ServerAlerts", rows: [{ ID: META_ID, Account: "", Slots: JSON.stringify({ day, done }) }] }]);
}

// ============================================================
// 規則：新增修改／刪除（API 與畫面共用）
// ============================================================

const flag = (v: unknown, fallback: boolean) => (v === undefined ? fallback : v === true || v === "true");

async function resolveName(symbol: string): Promise<string> {
  if (symbol === ALL_HOLDINGS) return "所有持股";
  await Promise.race([ensureTwUniverseWarm().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  const hit = findInUniverse(symbol, "TW")?.name;
  if (hit) return hit;
  // 完整清單 3 秒內沒載完時只剩內建小清單（2026-12-28 FB66d7da：切換資料庫後快取全空，5388 中磊被誤判找不到），
  // 退回用報價查名稱——跟 /api/quote 同一個來源，報價查得到就能建立。
  const q = await Promise.race([getQuote(symbol, "TW").catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
  return q && q.market === "TW" && q.name ? q.name : "";
}

export async function saveServerAlertRule(
  owner: Owner,
  input: { id?: unknown; symbol?: unknown; kind?: unknown; params?: unknown; enabled?: unknown; rearm?: unknown; note?: unknown },
): Promise<ServerAlertRule> {
  const cur = await readUserAlertRow(owner.userId);
  const id = typeof input.id === "string" ? input.id : "";
  const old = id ? cur.rules.find((r) => r.id === id) : undefined;
  if (id && !old) throw new StrategyError("找不到這條警示規則", 404);
  // 修改時沒帶的欄位沿用原本的（例如只送 { id, enabled } 就是開關）
  const kind = input.kind === undefined && old ? old.kind : input.kind;
  if (!isAlertKind(kind)) throw new StrategyError(`請選擇警示種類（${ALERT_KINDS.map((k) => k.kind).join("、")}）`);
  const symbol = input.symbol === undefined && old ? old.symbol : text(input.symbol, 12).toUpperCase();
  const rawParams = input.params === undefined && old?.kind === kind ? old.params : input.params;
  const paramError = alertParamsError(kind, rawParams);
  if (paramError) throw new StrategyError(paramError);
  if (symbol === ALL_HOLDINGS ? kind !== "stop_loss" : !/^[0-9][0-9A-Z]{3,5}$/.test(symbol))
    throw new StrategyError(symbol === ALL_HOLDINGS ? "「所有持股（*）」只能用在停損規則" : "請填台股代號（4～6 碼，例如 2330、00878）");
  if (kind === "etf_premium" && !TW_ETF_CODE.test(symbol)) throw new StrategyError(`${symbol} 不是 ETF，沒有淨值可以算折溢價（ETF 代號是 00 開頭，例如 0050）`);
  const now = taipeiNow();
  if (!old && cur.rules.length >= SERVER_ALERT_LIMITS.maxRules) throw new StrategyError(`伺服器警示每個帳號最多 ${SERVER_ALERT_LIMITS.maxRules} 條`);
  const name = old && old.symbol === symbol && old.name ? old.name : await resolveName(symbol);
  if (!name && symbol !== ALL_HOLDINGS) throw new StrategyError(`股票清單裡找不到 ${symbol}（目前只支援上市、上櫃、興櫃股票與 ETF）`);
  const rule: ServerAlertRule = {
    id: old?.id ?? newId("SA"),
    symbol,
    name,
    kind,
    params: normalizeAlertParams(kind, rawParams),
    enabled: flag(input.enabled, old?.enabled ?? true),
    rearm: flag(input.rearm, old?.rearm ?? false),
    note: input.note === undefined && old ? old.note : text(input.note, SERVER_ALERT_LIMITS.noteMax),
    createdAt: old?.createdAt ?? now,
    updatedAt: now,
  };
  const rules = old ? cur.rules.map((r) => (r.id === rule.id ? rule : r)) : [...cur.rules, rule];
  await writeRules(owner, rules);
  return rule;
}

export async function deleteServerAlertRule(owner: Owner, id: string): Promise<void> {
  const cur = await readUserAlertRow(owner.userId);
  if (!cur.rules.some((r) => r.id === id)) throw new StrategyError("找不到這條警示規則", 404);
  await writeRules(owner, cur.rules.filter((r) => r.id !== id));
}

/** 只寫 Rules 欄：觸發狀態由評估寫 State 欄（條件改過的狀態靠指紋作廢），兩邊不會互相蓋掉 */
async function writeRules(owner: Owner, rules: ServerAlertRule[]): Promise<void> {
  await getStore().batch([
    {
      op: "upsert",
      table: "ServerAlerts",
      rows: [{ ID: owner.userId, Account: owner.account, Rules: JSON.stringify(rules), UpdatedAt: taipeiNow() }],
    },
  ]);
}

/** 規則的對外樣子（API 與畫面）：加上一句話說明與最近一次檢查結果 */
export function ruleView(r: ServerAlertRule, state: Record<string, RuleState>) {
  const sig = alertRuleSignature(r);
  const own = Object.entries(state).filter(([k, s]) => (k === r.id || k.startsWith(`${r.id}:`)) && s.sig === sig);
  const checks = own.map(([k, s]) => ({
    symbol: k.includes(":") ? k.split(":")[1] : r.symbol,
    status: s.lastStatus ?? "no_data",
    detail: s.lastDetail ?? "",
    value: s.lastValue ?? null,
    checkedAt: s.lastCheckAt ?? null,
    firedAt: s.lastFiredAt ?? null,
    dataDate: s.day ?? "",
  }));
  return { ...r, summary: describeAlertRule(r), checks };
}

// ============================================================
// 觸發紀錄、評估摘要
// ============================================================

export interface AlertHit {
  id: string;
  userId: string;
  at: string;
  atUtc: string;
  day: string;
  ruleId: string;
  symbol: string;
  name: string;
  kind: string;
  value: number | null;
  threshold: number | null;
  dataDate: string;
  message: string;
  rule: string;
  source: "cron" | "manual";
  /** 已送出的管道（目前只有網站；之後加手機推播等管道在 serverAlerts.ts 的 ALERT_SINKS 補） */
  channels: string[];
}

function toHit(r: Row): AlertHit {
  const n = (v: string | undefined) => (v === undefined || v === "" ? null : Number(v));
  return {
    id: r.ID,
    userId: r.UserId,
    at: r.At,
    atUtc: r.AtUtc,
    day: r.Day,
    ruleId: r.RuleId,
    symbol: r.Symbol,
    name: r.Name ?? "",
    kind: r.Kind,
    value: n(r.Value),
    threshold: n(r.Threshold),
    dataDate: r.DataDate ?? "",
    message: r.Message ?? "",
    rule: r.Rule ?? "",
    source: r.Source === "manual" ? "manual" : "cron",
    channels: (r.Channels ?? "web").split(",").filter(Boolean),
  };
}

/** 給 API 的觸發紀錄：拿掉內部的帳號代碼 */
export function publicHit({ userId: _uid, ...h }: AlertHit) {
  void _uid;
  return h;
}

export const newHitId = () => newId("AH");

export function hitRow(h: AlertHit, account: string): Row {
  return {
    ID: h.id, UserId: h.userId, Account: account, At: h.at, AtUtc: h.atUtc, Day: h.day, RuleId: h.ruleId, Symbol: h.symbol, Name: h.name,
    Kind: h.kind, Value: h.value == null ? "" : String(Math.round(h.value * 10000) / 10000), Threshold: h.threshold == null ? "" : String(Math.round(h.threshold * 10000) / 10000),
    DataDate: h.dataDate, Message: h.message.slice(0, 300), Rule: h.rule.slice(0, 200), Source: h.source, Channels: h.channels.join(","),
  };
}

export const runRowId = () => newId("AR");

export async function listAlertHits(
  userId: string,
  q: { from?: string; to?: string; symbol?: string; sinceUtc?: string; limit?: number },
): Promise<AlertHit[]> {
  const [rows] = (await getStore().batch([{ op: "readKeys", table: "AlertHits", col: "UserId", values: [userId] }])) as Row[][];
  const sym = q.symbol?.trim().toUpperCase();
  return rows
    .map(toHit)
    .filter((h) => (!q.from || h.day >= q.from) && (!q.to || h.day <= q.to) && (!sym || h.symbol === sym) && (!q.sinceUtc || h.atUtc > q.sinceUtc))
    .sort((a, b) => b.atUtc.localeCompare(a.atUtc))
    .slice(0, Math.min(Math.max(q.limit ?? 100, 1), 500));
}

/** 這個帳號的評估紀錄（每次評估只回自己那一份：評估幾條、觸發幾條、哪些代號失敗與原因） */
export async function listAlertRuns(userId: string, q: { from?: string; to?: string; limit?: number }) {
  const [rows] = (await getStore().batch([{ op: "read", table: "AlertRuns" }])) as Row[][];
  const out: Array<UserEvalSummary & { day: string }> = [];
  for (let i = rows.length - 1; i >= 0 && out.length < Math.min(Math.max(q.limit ?? 50, 1), 300); i--) {
    const r = rows[i];
    if ((q.from && r.Day < q.from) || (q.to && r.Day > q.to)) continue;
    const mine = parseJson<Record<string, UserEvalSummary>>(r.PerUser, {})[userId];
    if (mine) out.push({ ...mine, day: r.Day });
  }
  return out;
}

/** 刪掉超過保留天數的觸發紀錄（一天做一次） */
export async function pruneOldHits(todayKey: string): Promise<number> {
  const cutoff = new Date(Date.parse(`${todayKey}T00:00:00Z`) - HIT_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const [rows] = (await getStore().batch([{ op: "read", table: "AlertHits" }])) as Row[][];
  const old = rows.filter((r) => (r.Day ?? "") < cutoff).map((r) => r.ID);
  if (old.length === 0) return 0;
  await getStore().batch([{ op: "deleteWhere", table: "AlertHits", col: "ID", values: old }]);
  return old.length;
}
