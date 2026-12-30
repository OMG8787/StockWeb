import { getQuote, searchStocks } from "@/lib/data";
import { kvEnabled } from "@/lib/data/kv";
import { dayKeyInZone } from "@/lib/data/liveCandle";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { isTwTradingDay } from "@/lib/marketStatus";
import { getStore, type Row } from "@/lib/auth/store";
import { getStockRating, STOCK_RATING_CACHE_VERSION } from "@/lib/ai/stockRating";
import { getUncappedActionList } from "@/lib/ai/actionBrief";
import { evaluateStrategy } from "@/lib/strategy/engine";
import { DataCache, needsOf, rangeFor } from "@/lib/strategy/runner";
import { listIndicators, listSims, listStrategies, type StrategyView } from "@/lib/strategy/store";
import {
  addToPool,
  buildMuseSnapshot,
  DUAL_BOARD_REFILL_MAX,
  needsRefill,
  dualBoardPhase,
  DUAL_BOARD_BATCH,
  DUAL_BOARD_BUDGET_MS,
  DUAL_BOARD_CONCURRENCY,
  DUAL_BOARD_POOL_TOP_N,
  DUAL_BOARD_SIM_SOURCE_CAP,
  DUAL_BOARD_STOCK_RE,
  mergePool,
  museResultOf,
  processBatch,
  progressOf,
  summaryOf,
  systemResultOf,
  trackedSymbols,
  type BoardEntry,
  type DualBoardDay,
  type MuseSnapshot,
  type PoolMember,
  type PoolMissing,
  type PoolSource,
} from "./core";
import { acquireLock, readDay, readLatestDate, readSummaries, releaseLock, writeDay, writeSummary } from "./store";

/**
 * 雙榜每日計算（由 /api/cron/warm-cache 每 5 分鐘呼叫一次；時段外立刻略過、不碰資料庫）：
 *  ① 交易日 16:50 後第一次：讀小奧策略（當日快照＋權重版本）、建股票池（成交值前 N ∪ 今日建議 ∪ 小奧模擬倉候選 ∪ 九倉持股）、記收盤價；
 *     逾時沒納入的來源記在 missing，之後的排程再補抓（最多 DUAL_BOARD_REFILL_MAX 次），沒補到的在 API／頁面／布告欄標出；
 *  ② 之後每次算 DUAL_BOARD_BATCH 檔（小奧分數＝策略引擎、系統分數＝getStockRating），寫回同一筆紀錄；
 *  ③ 全部算完寫計分摘要（雙榜前 30＋收盤價）。全程程式計算，不呼叫 AI。
 */

/** 小奧的加權評分策略（Austin 帳號「小奧規則 v1」）；可用環境變數換 */
export const DUAL_BOARD_MUSE_STRATEGY_ID = process.env.DUAL_BOARD_MUSE_STRATEGY_ID || "ST46af0f9d756a4c";
/** 系統評等版本（記在每日紀錄，計分依版本分開） */
export const DUAL_BOARD_SYSTEM_VERSION = `stock-rating:${STOCK_RATING_CACHE_VERSION}`;
/** 建股票池時各來源的時間上限 */
const ACTION_LIST_WAIT_MS = 20_000;
const SIM_SOURCES_BUDGET_MS = 40_000;
/** 延續計算最多接受多舊的紀錄（建立後幾小時；超過就放棄，避免拿隔天資料補前一天） */
const CONTINUE_MAX_AGE_MS = 20 * 3600_000;
/** 記收盤價時，回看幾天的上榜股票（計分最長 20 日，留餘裕） */
const TRACK_RECENT_DAYS = 25;

const doneDates = new Set<string>();
const holidayDates = new Set<string>();

async function withinMs<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** 小奧（Austin 帳號）的使用者 ID：以小奧評分策略的擁有者為準。 */
export async function museOwnerId(): Promise<string> {
  const [rows] = (await getStore().batch([{ op: "read", table: "Strategies" }])) as Row[][];
  const row = rows.find((r) => r.ID === DUAL_BOARD_MUSE_STRATEGY_ID);
  if (!row) throw new Error(`找不到小奧的評分策略 ${DUAL_BOARD_MUSE_STRATEGY_ID}`);
  return row.UserId;
}

/** 讀小奧策略：依策略 ID 找到擁有者，再用策略庫的正規化讀法（跟模擬倉同一套）取設定與參考指標 */
export async function loadMuseStrategy(): Promise<{ snap: MuseSnapshot; strategies: StrategyView[] }> {
  const userId = await museOwnerId();
  const [strategies, indicators] = await Promise.all([listStrategies(userId), listIndicators(userId)]);
  const s = strategies.find((x) => x.id === DUAL_BOARD_MUSE_STRATEGY_ID);
  if (!s) throw new Error(`讀不到策略 ${DUAL_BOARD_MUSE_STRATEGY_ID}`);
  if (s.config.mode !== "score") throw new Error(`策略 ${s.name} 不是加權計分模式，雙榜無法計分`);
  return { snap: buildMuseSnapshot({ id: s.id, name: s.name, userId, config: s.config }, indicators), strategies };
}

/** 小奧模擬倉候選並行數（每倉跑一次篩選，會抓證交所資料；太多會被限流） */
const SIM_SOURCES_CONCURRENCY = 3;
const SIM_SOURCE_TIMEOUT_MS = 15_000;
/** 小奧九倉目前持股（不用篩選、一定拿得到）的來源名稱 */
export const DUAL_BOARD_HOLDINGS_LABEL = "小奧九倉持股";

interface ExtraSources {
  sources: PoolSource[];
  missing: PoolMissing[];
  notes: string[];
}

/**
 * 股票池的額外來源（2026-12-30 BP81a6：「雙榜股票池須含今日建議與九倉候選、不可只剩成交值前60且逾時未納入無標示」）：
 * 今日建議、小奧各倉候選並行抓（12/29 原本逐一抓，前幾倉逾時就把後面全部擠掉）；九倉持股直接從持倉讀、一定納入。
 * want＝只抓這些 key（補抓用）；沒給＝全部。
 */
async function fetchExtraSources(userId: string, strategies: StrategyView[], want?: Set<string>): Promise<ExtraSources> {
  const notes: string[] = [];
  const missing: PoolMissing[] = [];
  const sims = await listSims(userId).catch((e) => {
    notes.push(`小奧模擬倉讀取失敗：${(e as Error).message}`);
    missing.push({ key: "sims", label: "小奧模擬倉", reason: "讀取失敗" });
    return [];
  });
  const wantKey = (k: string) => !want || want.has(k) || (k.startsWith("sim:") && want.has("sims"));
  const actionP = wantKey("action") ? withinMs(getUncappedActionList(), ACTION_LIST_WAIT_MS).catch(() => null) : Promise.resolve(undefined);
  const { runSources } = await import("@/lib/strategy/screen");
  const deadline = Date.now() + SIM_SOURCES_BUDGET_MS;
  const targets = sims.filter((sim) => wantKey(`sim:${sim.id}`));
  const simResults: Array<PoolSource | null> = new Array(targets.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const i = next++;
      const sim = targets[i];
      const key = `sim:${sim.id}`;
      const label = `小奧模擬倉：${sim.name}`;
      if (Date.now() > deadline) {
        missing.push({ key, label, reason: "時間不夠" });
        continue;
      }
      const cfg = strategies.find((x) => x.id === sim.strategyId)?.config;
      try {
        const r = await withinMs(
          runSources(sim.sources, sim.sourceMode, userId, { strategySources: cfg?.screens.length ? { sources: cfg.screens, mode: cfg.screenMode } : null }),
          SIM_SOURCE_TIMEOUT_MS,
        );
        if (!r) {
          missing.push({ key, label, reason: "名單逾時" });
          continue;
        }
        if (r.errors.length) notes.push(`${label}：部分來源失敗（${r.errors.map((e) => e.message).join("；").slice(0, 120)}）`);
        if (r.items.length === 0) notes.push(`${label}：今天篩選結果 0 檔`);
        simResults[i] = { label, items: r.items.map((it) => ({ symbol: it.symbol, name: it.name })), cap: DUAL_BOARD_SIM_SOURCE_CAP };
      } catch (e) {
        missing.push({ key, label, reason: `名單失敗（${(e as Error).message.slice(0, 80)}）` });
      }
    }
  };
  const [action] = await Promise.all([actionP, Promise.all(Array.from({ length: Math.min(SIM_SOURCES_CONCURRENCY, targets.length) }, worker))]);
  const sources: PoolSource[] = [];
  if (action) sources.push({ label: "今日建議", items: action.list });
  else if (action === null) missing.push({ key: "action", label: "今日建議", reason: "名單抓不到（逾時或失敗）" });
  sources.push(...simResults.filter((x): x is PoolSource => !!x));
  if (!want) {
    const held = sims.flatMap((sim) => sim.positions.filter((p) => p.market === "TW").map((p) => ({ symbol: p.symbol, name: p.name ?? "" })));
    if (held.length) sources.push({ label: DUAL_BOARD_HOLDINGS_LABEL, items: held });
  }
  return { sources, missing, notes };
}

const missingNote = (m: PoolMissing) => `${m.label}：${m.reason}，這次沒有納入`;

/** 建當日紀錄：股票池、收盤價、小奧策略快照 */
async function createDay(date: string, nowIso: string): Promise<DualBoardDay> {
  const { snap, strategies } = await loadMuseStrategy();
  const table = await searchStocks({ market: "TW", sortBy: "turnover", sortDir: "desc" });
  if (table.length === 0) throw new Error("全市場報價表為空，下次再建股票池");
  const top = table.filter((i) => DUAL_BOARD_STOCK_RE.test(i.symbol)).slice(0, DUAL_BOARD_POOL_TOP_N);
  const extra = await fetchExtraSources(snap.userId, strategies);
  const notes = [...extra.notes, ...extra.missing.map(missingNote)];
  const pool: PoolMember[] = mergePool([
    { label: `成交值前${DUAL_BOARD_POOL_TOP_N}`, items: top.map((i) => ({ symbol: i.symbol, name: i.name, turnover: i.turnover })) },
    ...extra.sources,
  ]);
  // 非成交值排行來的股票補上成交值與名稱（排序同分時用）
  const bySym = new Map(table.map((i) => [i.symbol.toUpperCase(), i]));
  fillFromTable(pool, bySym);
  const recent = (await readSummaries().catch(() => [])).slice(-TRACK_RECENT_DAYS);
  const closes: Record<string, number> = {};
  for (const sym of trackedSymbols(pool, recent)) {
    const px = bySym.get(sym)?.price;
    if (px && px > 0) closes[sym] = px;
  }
  const bench = bySym.get("0050")?.price ?? (await getQuote("0050", "TW").catch(() => null))?.price ?? null;
  return {
    v: 1,
    date,
    createdAt: nowIso,
    updatedAt: nowIso,
    completedAt: null,
    muse: snap,
    systemVersion: DUAL_BOARD_SYSTEM_VERSION,
    pool,
    pending: pool.map((p) => p.symbol),
    entries: {},
    notes,
    missing: extra.missing,
    refillTries: 0,
    closes,
    bench: bench && bench > 0 ? bench : null,
  };
}

type TableRow = Awaited<ReturnType<typeof searchStocks>>[number];
function fillFromTable(pool: PoolMember[], bySym: Map<string, TableRow>): void {
  for (const p of pool) {
    const t = bySym.get(p.symbol);
    if (t) {
      p.turnover ??= t.turnover;
      if (!p.name) p.name = t.name;
    }
  }
}

/**
 * 補抓建池時沒納入的來源（逾時、失敗）：新股票接到股票池後面、放進待算，收盤價同一天（計算時段 16:50～隔天 08:00 報價表仍是當天收盤）。
 * 每次補抓都寫備註；補滿 DUAL_BOARD_REFILL_MAX 次仍沒納入的，備註標「放棄」。
 */
async function refillPool(day: DualBoardDay): Promise<string> {
  const tries = (day.refillTries ?? 0) + 1;
  const want = new Set((day.missing ?? []).map((m) => m.key));
  const { strategies } = await loadMuseStrategy();
  const extra = await fetchExtraSources(day.muse.userId, strategies, want);
  const { pool, added } = addToPool(day.pool, extra.sources);
  if (added.length) {
    const table = await searchStocks({ market: "TW", sortBy: "turnover", sortDir: "desc" }).catch(() => []);
    const bySym = new Map(table.map((i) => [i.symbol.toUpperCase(), i]));
    fillFromTable(pool, bySym);
    for (const sym of added) {
      const px = bySym.get(sym)?.price;
      if (px && px > 0) day.closes[sym] = px;
    }
  }
  day.pool = pool;
  day.pending = [...day.pending, ...added];
  if (added.length) day.completedAt = null;
  day.missing = extra.missing;
  day.refillTries = tries;
  const got = extra.sources.map((x) => x.label);
  const msg = `第 ${tries} 次補抓：${got.length ? `補進 ${got.join("、")}（新增 ${added.length} 檔）` : "沒有補到"}${
    extra.missing.length ? `；仍未納入 ${extra.missing.map((m) => m.label).join("、")}${tries >= DUAL_BOARD_REFILL_MAX ? "（已試 " + tries + " 次，放棄）" : ""}` : ""
  }`;
  day.notes = [...day.notes, ...extra.notes, msg];
  return msg;
}

/** 算一檔：小奧分數（策略引擎）＋系統評等（getStockRating）；缺資料寫原因，不當 0 分 */
async function evalOne(day: DualBoardDay, member: PoolMember, cache: DataCache): Promise<BoardEntry> {
  const t = { symbol: member.symbol, market: "TW" as const, name: member.name };
  const ctx = await cache.get(t).catch(() => null);
  const last = ctx?.candles.at(-1);
  let muse: BoardEntry["muse"] = null;
  let museError: string | undefined;
  if (!ctx || !last) museError = "抓不到日K";
  else if (last.time !== day.date) museError = `日K只到 ${last.time}，未更新到 ${day.date}`;
  else muse = museResultOf(evaluateStrategy(day.muse.config, day.muse.indicators, ctx), day.muse.config);
  const r = await getStockRating(member.symbol, "TW").catch(() => null);
  return {
    symbol: member.symbol,
    name: member.name || r?.name || member.symbol,
    turnover: member.turnover,
    from: member.from,
    close: last && last.time === day.date ? last.close : null,
    muse,
    ...(museError ? { museError } : {}),
    system: r ? systemResultOf(r) : null,
    ...(r ? {} : { systemError: "本站評等算不出來（日K或三大法人抓不到）" }),
  };
}

/** 對一筆紀錄算下一批，寫回；全部算完寫計分摘要 */
async function advance(day: DualBoardDay, deadline: number): Promise<string> {
  const cache = new DataCache(new Set());
  cache.addNeeds(needsOf(day.muse.config, day.muse.indicators), rangeFor(day.muse.config, day.muse.indicators));
  const members = new Map(day.pool.map((p) => [p.symbol, p]));
  const { done, remaining } = await processBatch(day.pending, {
    limit: DUAL_BOARD_BATCH,
    concurrency: DUAL_BOARD_CONCURRENCY,
    deadline,
    run: (sym) => evalOne(day, members.get(sym)!, cache),
  });
  for (const [sym, e] of done) day.entries[sym] = e;
  day.pending = remaining;
  const nowIso = new Date().toISOString();
  day.updatedAt = nowIso;
  if (remaining.length === 0) day.completedAt = nowIso;
  await writeDay(day);
  const pr = progressOf(day);
  if (pr.complete) {
    await writeSummary(summaryOf(day));
    if (!needsRefill(day)) doneDates.add(day.date);
  }
  return `${day.date} 已算 ${pr.done}/${pr.total} 檔（本次 ${done.size} 檔）${pr.complete ? "，全部完成、已寫計分摘要" : ""}`;
}

export async function runDualBoardDue(now: Date = new Date()): Promise<string> {
  const phase = dualBoardPhase(now);
  if (phase === "idle") return "略過：非計算時段（交易日 16:50～隔天 08:00）";
  if (!kvEnabled) return "略過：沒有資料庫";
  const today = taipeiDayKey(now);
  if (phase === "build" && doneDates.has(today)) return `略過：${today} 已完成`;
  const started = Date.now();
  const deadline = started + DUAL_BOARD_BUDGET_MS;
  const latest = await readLatestDate();

  const wantNew = phase === "build" && latest !== today && !holidayDates.has(today);
  if (wantNew) {
    if (!isTwTradingDay(now)) {
      holidayDates.add(today);
    } else {
      const q = await getQuote("0050", "TW").catch(() => null);
      if (!q) return "失敗：抓不到 0050 報價，無法確認今天是否開盤（下次再試）";
      if (dayKeyInZone(q.tradeTime, "Asia/Taipei") !== today) holidayDates.add(today);
      else {
        const token = await acquireLock();
        if (!token) return "略過：另一個排程正在計算雙榜";
        try {
          if ((await readLatestDate()) === today) return "略過：今天的股票池剛由另一個排程建好";
          const nowIso = new Date().toISOString();
          const day = await createDay(today, nowIso);
          await writeDay(day, { setLatest: true });
          await writeSummary(summaryOf(day));
          const head = `${today} 股票池 ${day.pool.length} 檔、小奧權重版本 ${day.muse.version}${day.notes.length ? `（${day.notes.length} 則備註）` : ""}`;
          if (Date.now() > deadline - 20_000) return `${head}；下一次排程開始計算`;
          return `${head}；${await advance(day, deadline)}`;
        } finally {
          await releaseLock(token);
        }
      }
    }
  }

  // 延續最近一筆還沒算完的紀錄
  if (!latest || doneDates.has(latest)) return latest ? `略過：${latest} 已完成` : "略過：還沒有雙榜紀錄";
  const token = await acquireLock();
  if (!token) return "略過：另一個排程正在計算雙榜";
  try {
    const day = await readDay(latest);
    if (!day) return `略過：讀不到 ${latest} 的紀錄`;
    const tooOld = Date.now() - Date.parse(day.createdAt) > CONTINUE_MAX_AGE_MS;
    let refillMsg = "";
    if (needsRefill(day) && !tooOld && dualBoardPhase(now) !== "idle") refillMsg = `${await refillPool(day)}；`;
    if (progressOf(day).complete) {
      if (refillMsg) await writeDay(day);
      if (!needsRefill(day) || tooOld) doneDates.add(latest);
      return `${refillMsg}略過：${latest} 已完成`;
    }
    if (tooOld) return `略過：${latest} 的紀錄超過 ${CONTINUE_MAX_AGE_MS / 3600_000} 小時沒算完，不再補（避免用隔天資料）`;
    return `${refillMsg}${await advance(day, deadline)}`;
  } finally {
    await releaseLock(token);
  }
}
