import { getChartLive } from "@/lib/data/chartLive";
import { getQuotesBatch } from "@/lib/data/quoteBatch";
import { getEtfPremium, type EtfPremium } from "@/lib/data/etfPremium";
import type { TwChipsDay } from "@/lib/data/chipsHistory";
import type { Candle } from "@/lib/data/types";
import { kvEnabled, redis } from "@/lib/data/kv";
import { getStore, type Row, type StoreOp } from "@/lib/auth/store";
import { taipeiNow } from "@/lib/auth/accounts";
import { getServerWatchlist } from "@/lib/watchlistStore";
import { hasHolding } from "@/lib/watchlist";
import { loadContextExtras } from "./runner";
import type { EvalContext } from "./indicatorCatalog";
import { ALL_HOLDINGS, describeAlertRule, type AlertTiming, type ServerAlertKind, type ServerAlertRule } from "./serverAlertKinds";
import { decideFire, evaluateAlertRule, serverAlertSlot, timingOf, type AlertInputs, type AlertReading, type RuleState } from "./serverAlertEval";
import {
  hitRow,
  newHitId,
  markSlotDone,
  pruneOldHits,
  readAllAlertRows,
  readUserAlertRow,
  RUN_KEEP,
  runRowId,
  type AlertHit,
  type UserAlertRow,
  type UserEvalSummary,
} from "./serverAlertStore";
import { StrategyError, type Owner } from "./store";

/**
 * 伺服器端警示的排程與評估（2026-12-24）。
 * - runServerAlertsDue()：/api/cron/warm-cache 每 5 分鐘呼叫；時段外（serverAlertSlot＝null）立刻回傳、不碰資料庫。
 *   盤中每次評估盤中型規則；法人、融資時段評估盤後型規則，等到「今天的資料」出來、全部評估過才記為完成。
 * - runServerAlertsForUser()：手動「立即評估一次」，評估這個帳號所有啟用的規則（用最新一筆資料）。
 * 所有帳號的代號合併成一次批次報價（getQuotesBatch）、日K走既有快取（getChartLive）、法人／融資走
 * loadContextExtras（策略、提醒共用的同一套）；單一代號失敗只影響那一檔，原因寫進評估摘要。
 */

/** 排程一次最多花多久抓資料（warm-cache 函式上限 120 秒，留時間寫回資料庫） */
export const CRON_BUDGET_MS = 70_000;
export const MANUAL_BUDGET_MS = 40_000;
/** 1 年日K才夠算的均線天數門檻（6 個月約 120 根） */
const LONG_MA = 100;
const CONCURRENCY = 2;
const LOCK_KEY = "lock:server-alerts";
const LOCK_TTL_SEC = 150;
const FAIL_KEEP = 30;
/** 「今天清理過舊紀錄」的記號，跟盤後時段完成紀錄放同一列 */
const CLEANUP = "cleanup";

/**
 * 送出管道：每筆新觸發都會交給這裡的每個管道。目前只有「網站」（寫進觸發紀錄，開著網站的瀏覽器會跳通知）；
 * 之後要加手機推播（Web Push）或其他管道，在這個陣列加一個 sender，channels 欄位會記下成功送出的管道。
 */
type AlertSink = { channel: string; send: (hits: AlertHit[]) => Promise<void> };
const ALERT_SINKS: AlertSink[] = [];

interface SymbolData {
  quote: AlertInputs["quote"];
  candles: Candle[] | null;
  chipsDays: TwChipsDay[] | null;
  etf: EtfPremium | null;
  error?: string;
}

interface Job {
  user: UserAlertRow;
  rule: ServerAlertRule;
  symbol: string;
  name: string;
  stateKey: string;
  costBasis?: number | null;
}

export interface EvalRunResult {
  at: string;
  timing: string;
  source: "cron" | "manual";
  users: number;
  rules: number;
  evaluated: number;
  fired: number;
  hits: AlertHit[];
  failed: Array<{ symbol: string; reason: string }>;
  note: string;
}

let lastIntradayBucket = "";
const doneMemo = new Set<string>();

async function lock(): Promise<boolean> {
  if (!kvEnabled || !redis) return true;
  try {
    return (await redis.set(LOCK_KEY, "1", { nx: true, ex: LOCK_TTL_SEC })) === "OK";
  } catch {
    return true;
  }
}
async function unlock(): Promise<void> {
  if (kvEnabled && redis) await redis.del(LOCK_KEY).catch(() => {});
}

/** 排程入口：自己判斷時段，時段外與同一個 5 分鐘內重複呼叫都立刻略過 */
export async function runServerAlertsDue(now: Date = new Date(), budgetMs = CRON_BUDGET_MS): Promise<string> {
  const slot = serverAlertSlot(now);
  if (!slot) return "略過：非檢查時段";
  if (slot.timing === "intraday") {
    const bucket = `${slot.day}|${Math.floor(slot.minutes / 5)}`;
    if (bucket === lastIntradayBucket) return "略過：這 5 分鐘已檢查過";
    lastIntradayBucket = bucket;
  } else if (doneMemo.has(`${slot.day}|${slot.timing}`)) return `略過：今天${slot.timing === "insti" ? "法人" : "融資"}資料已評估完成`;

  let all: Awaited<ReturnType<typeof readAllAlertRows>>;
  try {
    all = await readAllAlertRows();
  } catch {
    return "略過：讀不到警示規則";
  }
  const doneToday = all.slots.day === slot.day ? all.slots.done : [];
  if (slot.timing !== "intraday" && doneToday.includes(slot.timing)) {
    doneMemo.add(`${slot.day}|${slot.timing}`);
    return "略過：今天已評估完成";
  }
  const done = new Set(doneToday);
  const users = all.users.filter((u) => u.rules.some((r) => r.enabled && timingOf(r) === slot.timing));
  if (users.length === 0) {
    await dailyCleanup(slot.day, done);
    return "略過：沒有這個時段的規則";
  }
  if (!(await lock())) return "略過：另一個評估正在進行";
  try {
    const res = await evaluate(users, { timing: slot.timing, source: "cron", today: slot.day, now, budgetMs });
    if (slot.timing !== "intraday" && res.complete) {
      doneMemo.add(`${slot.day}|${slot.timing}`);
      done.add(slot.timing);
      await markSlotDone(slot.day, [...done]).catch(() => {});
    }
    await dailyCleanup(slot.day, done);
    return `${slot.timing}：${res.result.note}`;
  } finally {
    await unlock();
  }
}

/**
 * 一天一次的整理：刪掉超過保留天數的觸發紀錄、評估紀錄只留最近 RUN_KEEP 筆。
 * 每天第一次進入任何檢查時段就做（評估完才做），跟有沒有設哪一種規則無關；做完記在盤後時段那一列，
 * 失敗不影響評估，下一次檢查再試。
 */
async function dailyCleanup(day: string, done: Set<string>): Promise<void> {
  if (done.has(CLEANUP)) return;
  try {
    await pruneOldHits(day);
    await getStore().batch([{ op: "trim", table: "AlertRuns", keep: RUN_KEEP }]);
    done.add(CLEANUP);
    await markSlotDone(day, [...done]);
  } catch (err) {
    console.warn("[server-alerts] 清理舊紀錄失敗，下次再試：", (err as Error).message);
  }
}

/** 手動「立即評估一次」：這個帳號所有啟用的規則（盤中型＋盤後型），用最新一筆資料判斷 */
export async function runServerAlertsForUser(owner: Owner, now: Date = new Date()): Promise<EvalRunResult> {
  const user = await readUserAlertRow(owner.userId);
  if (!user.account) user.account = owner.account;
  if (!user.rules.some((r) => r.enabled)) throw new StrategyError("還沒有啟用中的伺服器警示規則");
  if (!(await lock())) throw new StrategyError("排程正在檢查警示，請 1 分鐘後再按一次", 409);
  try {
    const tpe = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
    return (await evaluate([user], { timing: "all", source: "manual", today: tpe, now, budgetMs: MANUAL_BUDGET_MS })).result;
  } finally {
    await unlock();
  }
}

/**
 * 評估一批帳號的規則並寫回（狀態、觸發紀錄、評估摘要）。complete＝盤後型規則都拿到了今天的資料
 *（排程據此決定這個時段今天做完了沒）。
 */
async function evaluate(
  users: UserAlertRow[],
  opts: { timing: AlertTiming | "all"; source: "cron" | "manual"; today: string; now: Date; budgetMs: number },
): Promise<{ result: EvalRunResult; complete: boolean }> {
  const started = Date.now();
  const deadline = started + opts.budgetMs;
  const atIso = opts.now.toISOString();
  const at = taipeiNow();

  // 1) 展開成「一條規則 × 一檔」的工作（停損「所有持股」展開成每檔有填成本的持股）
  const jobs: Job[] = [];
  const perUser = new Map<string, UserEvalSummary>();
  for (const u of users) perUser.set(u.userId, { at, source: opts.source, timing: opts.timing, rules: 0, evaluated: 0, fired: 0, failed: [] });
  for (const user of users) {
    const rules = user.rules.filter((r) => r.enabled && (opts.timing === "all" || timingOf(r) === opts.timing));
    const needHoldings = rules.some((r) => r.kind === "stop_loss");
    const holdings = needHoldings ? await getServerWatchlist(user.userId).catch(() => null) : [];
    for (const rule of rules) {
      if (rule.kind !== "stop_loss") {
        jobs.push({ user, rule, symbol: rule.symbol, name: rule.name, stateKey: rule.id });
        continue;
      }
      if (!holdings) {
        perUser.get(user.userId)!.failed.push({ symbol: rule.symbol, reason: "關注清單暫時讀不到，停損無法判斷" });
        continue;
      }
      const held = holdings.filter((h) => h.market === "TW" && hasHolding(h) && (h.costBasis ?? 0) > 0);
      if (rule.symbol === ALL_HOLDINGS) {
        for (const h of held) jobs.push({ user, rule, symbol: h.symbol, name: h.name, stateKey: `${rule.id}:${h.symbol}`, costBasis: h.costBasis });
      } else {
        const h = held.find((x) => x.symbol === rule.symbol) ?? holdings.find((x) => x.symbol === rule.symbol);
        jobs.push({ user, rule, symbol: rule.symbol, name: rule.name, stateKey: rule.id, costBasis: h?.costBasis ?? null });
      }
    }
  }

  // 2) 每檔要哪些資料，合併成一次批次報價＋逐檔日K／法人／ETF 淨值
  const kindsBy = new Map<string, Set<ServerAlertKind>>();
  const longBy = new Set<string>();
  for (const j of jobs) {
    if (!kindsBy.has(j.symbol)) kindsBy.set(j.symbol, new Set());
    kindsBy.get(j.symbol)!.add(j.rule.kind);
    if ((j.rule.kind === "ma_cross_up" || j.rule.kind === "ma_cross_down") && Number(j.rule.params.period) > LONG_MA) longBy.add(j.symbol);
  }
  const data = await loadSymbols(kindsBy, longBy, deadline, opts.source === "manual");

  // 3) 判斷、決定觸發
  const hits: AlertHit[] = [];
  const nextState = new Map<string, Record<string, RuleState>>();
  let complete = true;
  let evaluated = 0;
  for (const u of users) {
    const ids = new Set(u.rules.map((r) => r.id));
    // 已刪除的規則順便清掉狀態
    nextState.set(u.userId, Object.fromEntries(Object.entries(u.state).filter(([k]) => ids.has(k.split(":")[0]))));
  }
  for (const j of jobs) {
    const sum = perUser.get(j.user.userId)!;
    sum.rules++;
    const d = data.get(j.symbol);
    const state = nextState.get(j.user.userId)!;
    let reading: AlertReading;
    if (!d || d.error) {
      const reason = d?.error ?? "這次時間不夠，下次再檢查";
      reading = { met: null, value: null, threshold: null, dataDate: "", detail: reason, message: "" };
    } else {
      const label = `${j.symbol}${j.name ? ` ${j.name}` : ""}`;
      try {
        reading = evaluateAlertRule(j.rule, { quote: d.quote, candles: d.candles, chipsDays: d.chipsDays, etf: d.etf, costBasis: j.costBasis, allowPreviousDay: opts.source === "manual" }, label);
      } catch (err) {
        reading = { met: null, value: null, threshold: null, dataDate: "", detail: `判斷失敗：${(err as Error).message}`, message: "" };
      }
      evaluated++;
      sum.evaluated++;
    }
    // 算不出來（報價、日K、法人、淨值缺）也列進失敗原因，稽核「為什麼沒觸發」才看得到
    if (reading.met === null && !sum.failed.some((x) => x.symbol === j.symbol && x.reason === reading.detail)) sum.failed.push({ symbol: j.symbol, reason: reading.detail });
    // 排程只用「今天的資料」觸發（盤後資料還沒公布、假日報價是舊的都不通知，等資料更新）；手動評估用最新一筆
    const fresh = !reading.dataDate || reading.dataDate >= opts.today;
    if (timingOf(j.rule) !== "intraday" && (reading.met === null || !fresh)) complete = false;
    const { fire, next } = decideFire(state[j.stateKey], reading, j.rule, { atIso, today: opts.today, canFire: opts.source === "manual" || fresh });
    state[j.stateKey] = next;
    if (fire) {
      sum.fired++;
      hits.push({
        id: newHitId(),
        userId: j.user.userId,
        at,
        atUtc: atIso,
        day: opts.today,
        ruleId: j.rule.id,
        symbol: j.symbol,
        name: j.name,
        kind: j.rule.kind,
        value: reading.value,
        threshold: reading.threshold,
        dataDate: reading.dataDate,
        message: reading.message,
        rule: describeAlertRule(j.rule),
        source: opts.source,
        channels: ["web"],
      });
    }
  }

  // 4) 送出管道（目前沒有額外管道；失敗不影響寫紀錄）
  for (const sink of ALERT_SINKS) {
    try {
      await sink.send(hits);
      hits.forEach((h) => h.channels.push(sink.channel));
    } catch (err) {
      console.warn(`[server-alerts] ${sink.channel} 送出失敗：`, (err as Error).message);
    }
  }

  // 5) 寫回：每帳號狀態＋最近一次摘要、觸發紀錄、這次評估摘要（一個批次）
  const allFailed = [...perUser.values()].flatMap((s) => s.failed);
  const secs = `${((Date.now() - started) / 1000).toFixed(1)} 秒`;
  const note = `${summaryText(evaluated, jobs.length, hits.length, allFailed)}，${secs}`;
  // 每個帳號的摘要只寫自己的失敗原因，不可帶到別人的代號
  for (const s of perUser.values()) s.note = `${summaryText(s.evaluated, s.rules, s.fired, s.failed)}，${secs}`;
  const userRows = users.map((u) => {
    const row: Row = { ID: u.userId, State: JSON.stringify(nextState.get(u.userId)), LastEval: JSON.stringify(perUser.get(u.userId)), LastEvalAt: atIso };
    if (hits.some((h) => h.userId === u.userId)) row.LastHitAt = atIso;
    return row;
  });
  const hitRows = hits.map((h) => hitRow(h, users.find((u) => u.userId === h.userId)?.account ?? ""));
  const ops: StoreOp[] = [];
  // 先寫觸發紀錄再寫 LastHitAt：瀏覽器看到 LastHitAt 變了才去讀紀錄，順序反過來會漏
  if (hitRows.length) ops.push({ op: "upsert", table: "AlertHits", rows: hitRows });
  ops.push({ op: "upsert", table: "ServerAlerts", rows: userRows });
  ops.push({
    op: "append",
    table: "AlertRuns",
    row: {
      ID: runRowId(), At: at, AtUtc: atIso, Day: opts.today, Timing: opts.timing, Source: opts.source, Users: String(users.length),
      Rules: String(jobs.length), Evaluated: String(evaluated), Fired: String(hits.length), Failed: String(allFailed.length),
      Failures: JSON.stringify(allFailed.slice(0, FAIL_KEEP)), PerUser: JSON.stringify(Object.fromEntries(perUser)), DurationMs: String(Date.now() - started), Note: note,
    },
  });
  await getStore().batch(ops);
  const failedOut = opts.source === "manual" ? (perUser.get(users[0].userId)?.failed ?? []) : allFailed;
  return {
    result: { at, timing: opts.timing, source: opts.source, users: users.length, rules: jobs.length, evaluated, fired: hits.length, hits, failed: failedOut, note },
    complete,
  };
}

function summaryText(evaluated: number, total: number, fired: number, failed: Array<{ symbol: string; reason: string }>): string {
  const fail = failed.length ? `、${failed.length} 項沒有資料（${failed.slice(0, 3).map((f) => `${f.symbol} ${f.reason}`).join("；")}${failed.length > 3 ? "…" : ""}）` : "";
  return `評估 ${evaluated}/${total} 條、觸發 ${fired} 條${fail}`;
}

const NEEDS_CANDLES: ServerAlertKind[] = [
  "price_above", "price_below", "change_above", "change_below", "ma_cross_up", "ma_cross_down", "rsi_above", "rsi_below", "insti_buy_streak", "margin_surge", "stop_loss",
];
const NEEDS_QUOTE: ServerAlertKind[] = ["price_above", "price_below", "change_above", "change_below", "stop_loss", "ma_cross_up", "ma_cross_down", "rsi_above", "rsi_below"];

/** 逐檔準備資料；超過 deadline 的代號不抓（記成「時間不夠」），單檔失敗不影響其他檔 */
export async function loadSymbols(kindsBy: Map<string, Set<ServerAlertKind>>, longBy: Set<string>, deadline: number, allowPreviousDay = false): Promise<Map<string, SymbolData>> {
  const symbols = [...kindsBy.keys()];
  const out = new Map<string, SymbolData>();
  const quoteSyms = symbols.filter((s) => [...kindsBy.get(s)!].some((k) => NEEDS_QUOTE.includes(k)));
  const quotes = new Map<string, NonNullable<AlertInputs["quote"]> & { raw: Awaited<ReturnType<typeof getQuotesBatch>>[number] }>();
  if (quoteSyms.length) {
    const res = await withTimeout(getQuotesBatch(quoteSyms.map((symbol) => ({ market: "TW" as const, symbol }))), Math.max(5_000, Math.min(20_000, deadline - Date.now())));
    (res ?? []).forEach((q, i) => {
      if (q && q.price > 0) quotes.set(quoteSyms[i], { price: q.price, changePercent: q.changePercent, prevClose: q.prevClose, raw: q });
    });
  }
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, async () => {
      while (i < symbols.length) {
        const sym = symbols[i++];
        if (Date.now() > deadline) {
          out.set(sym, { quote: null, candles: null, chipsDays: null, etf: null, error: "這次時間不夠，下次再檢查" });
          continue;
        }
        out.set(sym, await loadOne(sym, kindsBy.get(sym)!, longBy.has(sym), quotes.get(sym) ?? null, deadline, allowPreviousDay).catch((err) => ({
          quote: null, candles: null, chipsDays: null, etf: null, error: `資料抓取失敗：${(err as Error).message}`.slice(0, 120),
        })));
      }
    }),
  );
  return out;
}

async function loadOne(
  symbol: string,
  kinds: Set<ServerAlertKind>,
  long: boolean,
  q: (NonNullable<AlertInputs["quote"]> & { raw: Awaited<ReturnType<typeof getQuotesBatch>>[number] }) | null,
  deadline: number,
  allowPreviousDay: boolean,
): Promise<SymbolData> {
  const has = (list: ServerAlertKind[]) => [...kinds].some((k) => list.includes(k));
  const d: SymbolData = { quote: q ? { price: q.price, changePercent: q.changePercent, prevClose: q.prevClose } : null, candles: null, chipsDays: null, etf: null };
  const problems: string[] = [];
  const jobs: Promise<unknown>[] = [];
  if (has(NEEDS_CANDLES)) {
    const chart = await withTimeout(getChartLive(symbol, long ? "1y" : "6m", "TW", q?.raw ? { quote: q.raw } : {}), Math.max(3_000, deadline - Date.now()));
    d.candles = chart?.candles?.length ? chart.candles : null;
    if (!d.candles) problems.push("日K抓不到");
  }
  if (has(["insti_buy_streak", "margin_surge"]) && d.candles) {
    const official = d.candles.filter((c) => !c.live);
    const ctx: EvalContext = { symbol, market: "TW", candles: official };
    jobs.push(
      (async () => {
        const target = { symbol, market: "TW" as const, name: symbol };
        await loadContextExtras(ctx, target, new Set(["chips"]), false);
        d.chipsDays = ctx.chipsDays ?? null;
        // 融資逐日只查「最近 6 天」：手動評估時今天的還沒公布就只剩 5 天，5 日增幅算不出來——改用到前一個交易日為止的日期再查一次補齊
        if (allowPreviousDay && kinds.has("margin_surge") && d.chipsDays?.length && d.chipsDays[d.chipsDays.length - 1].marginBalance == null) {
          const prev: EvalContext = { symbol, market: "TW", candles: official.slice(0, -1) };
          await loadContextExtras(prev, target, new Set(["chips"]), false);
          const balance = new Map((prev.chipsDays ?? []).map((x) => [x.date, x.marginBalance]));
          d.chipsDays = d.chipsDays.map((x) => (x.marginBalance == null && balance.get(x.date) != null ? { ...x, marginBalance: balance.get(x.date) } : x));
        }
      })(),
    );
  }
  if (kinds.has("etf_premium")) jobs.push(getEtfPremium(symbol).then((e) => (d.etf = e)).catch(() => null));
  await Promise.all(jobs);
  if (has(NEEDS_QUOTE) && !d.quote && !d.candles) problems.push("報價抓不到");
  // 只要有一種資料可用就交給判斷（缺的那種規則自己會回「資料不足」並寫原因）
  if (problems.length && !d.candles && !d.etf) d.error = problems.join("、");
  return d;
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([p.catch(() => null), new Promise<null>((res) => (t = setTimeout(() => res(null), ms)))]);
  clearTimeout(t);
  return r;
}

/** 測試用：清掉這個實例的「已檢查過」記憶 */
export function resetServerAlertMemo(): void {
  lastIntradayBucket = "";
  doneMemo.clear();
}
