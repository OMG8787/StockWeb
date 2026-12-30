import { peekActionAiText, peekActionList } from "@/lib/ai/actionBrief";
import { getTradingStance } from "@/lib/ai/tradingStance";
import { getQuote } from "@/lib/data";
import { museOwnerId } from "@/lib/dualBoard/job";
import { SIM_PROFILE_IDS } from "@/lib/simPortfolio/profiles";
import { getSimPortfolioView } from "@/lib/simPortfolio/view";
import { livePricesWithTime } from "@/lib/strategy/simLive";
import { listSimHistories, listSims } from "@/lib/strategy/store";
import { BOARD_PREDICTION_SUMMARY_DAYS, boardWatchList, buildDailyBoard, buildSimSection, type BoardDualSection, type BoardInput, type DailyBoard, type SimInput } from "./build";
import { listPredictions, taipeiDate } from "@/lib/predictions/ledger";
import { readBoardView } from "@/lib/dualBoard/report";
import { readMuseNote } from "./note";
import { getRiskLists, getStockRiskFlags } from "@/lib/data/events";
import { listNews } from "@/lib/agentApi/newsStore";
import { readDurable, writeDurable } from "@/lib/data/durable";
import { getTwTradingPhase, taipeiDayKey } from "@/lib/pollingSchedule";

/** 每日布告欄清單的讀取層：只讀既有來源，不重算名單、不呼叫 AI、不寫入任何模擬組合或模擬倉資料。 */

/** 外部排程與管理頁共用的短快取（只放記憶體，不寫資料庫），保護 CPU。 */
export const DAILY_BOARD_CACHE_MS = 60_000;
const QUOTE_WAIT_MS = 5_000;

async function readSim(): Promise<SimInput> {
  const userId = await museOwnerId();
  const [sims, histories] = await Promise.all([listSims(userId), listSimHistories([userId])]);
  const positions = sims.flatMap((s) => s.positions);
  const keys = new Map(positions.map((p) => [`${p.market}:${p.symbol}`, { market: p.market, symbol: p.symbol }]));
  // 布告欄是給人看的：只有延遲價時也顯示（標「延遲」），比以成本估更接近現況；模擬倉估值 equityLive 仍只用即時價
  const { prices, priceAt, delayed } = keys.size
    ? await livePricesWithTime([...keys.values()], { allowDelayed: true })
    : { prices: new Map<string, number>(), priceAt: new Map<string, string>(), delayed: new Set<string>() };
  return {
    positions,
    trades: sims.flatMap((s) => histories.get(s.id)?.trades ?? []).sort((a, b) => a.at.localeCompare(b.at)),
    prices,
    priceAt,
    delayed,
    cash: sims.reduce((a, x) => a + (Number.isFinite(x.cash) ? x.cash : 0), 0),
  };
}

/** 雙榜前 10（最近一天）：小奧分數＋系統評等並列，分歧只列代號（BP81a6「■ AI推薦」） */
export const BOARD_DUAL_TOP = 10;
async function readDualTop(): Promise<BoardDualSection | null> {
  const v = await readBoardView(null, BOARD_DUAL_TOP);
  if (!v) return null;
  const tag = (r: { symbol: string; name: string }) => `${r.name}(${r.symbol})`;
  return {
    date: v.date,
    complete: v.progress.complete,
    top: v.museBoard.map((r) => ({
      symbol: r.symbol,
      name: r.name,
      museScore: r.muse?.score ?? null,
      museBuy: !!r.muse?.buy,
      system: r.system?.label ?? null,
      systemStatus: r.system?.status && r.system.status.kind !== "buy" ? r.system.status.text.split("（")[0] : null,
    })),
    museOnly: v.divergence.museOnly.map(tag),
    systemOnly: v.divergence.systemOnly.map(tag),
    pendingConfirm: (v.divergence.pendingConfirm ?? []).map(tag),
    pool: { total: v.pool.total, bySource: v.pool.bySource, missing: v.pool.missing ?? [] },
  };
}

async function readAction(now: Date): Promise<{ action: BoardInput["action"]; pickPrices: Map<string, number> }> {
  const peek = await peekActionList(now);
  if (!peek) return { action: null, pickPrices: new Map() };
  const stance = getTradingStance(now);
  const title = peek.mode === stance.briefMode ? stance.briefTitle : peek.mode === "today" ? "今日建議" : "明日操作建議";
  const pickPrices = new Map<string, number>();
  await Promise.all(
    peek.picks.map(async (p) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const q = await Promise.race([
        getQuote(p.symbol, "TW").catch(() => null),
        new Promise<null>((r) => (timer = setTimeout(() => r(null), QUOTE_WAIT_MS))),
      ]).finally(() => clearTimeout(timer));
      if (q && q.price > 0) pickPrices.set(p.symbol.toUpperCase(), q.price);
    }),
  );
  const aiText = await peekActionAiText(taipeiDayKey(now), peek.mode).catch(() => null);
  return { action: { ...peek, title, aiText }, pickPrices };
}

/** 今天的新聞最多讀幾則（大事件與需要注意都從這裡挑） */
const NEWS_READ_LIMIT = 200;

async function compute(): Promise<DailyBoard> {
  const now = new Date();
  const [ai, action, sim, museNote, news, dual, predictions] = await Promise.all([
    // tradeLimit 只要夠涵蓋當天的成交；帶了它就不讀封存依據
    Promise.all(SIM_PROFILE_IDS.map(async (profile) => ({ profile, view: await getSimPortfolioView({ profile, tradeLimit: 100 }).catch(() => null) }))),
    readAction(now).catch(() => ({ action: null, pickPrices: new Map<string, number>() })),
    readSim().catch((e) => {
      console.warn("[daily-board] 模擬倉讀取失敗", (e as Error).message);
      return null;
    }),
    readMuseNote().catch(() => null),
    listNews({ since: taipeiDayKey(now), channel: "news", limit: NEWS_READ_LIMIT })
      .then((r) => r.items)
      .catch(() => null),
    readDualTop().catch(() => null),
    listPredictions({ from: taipeiDate(now.getTime() - BOARD_PREDICTION_SUMMARY_DAYS * 86_400_000), to: taipeiDate(now.getTime()) }).catch(() => null),
  ]);
  const input: BoardInput = { now, ai, ...action, sim, museNote, news, dual, predictions };
  // 先組一次拿到清單上的股票，再查這些股票的處置／注意旗標（只查清單上的，不掃全市場）。
  const symbols = [...boardWatchList(buildDailyBoard(input)).keys()];
  const [riskFlags, riskPartial] = await Promise.all([
    symbols.length ? getStockRiskFlags(symbols).catch(() => null) : Promise.resolve(new Map()),
    getRiskLists().then((r) => r.partial).catch(() => false),
  ]);
  return buildDailyBoard({ ...input, riskFlags, riskPartial });
}

/**
 * 快照（2026-12-29 使用者：「定時會派AI打API來拿資料，此API進來後就直接吐資料」）：GitHub Actions 每一輪排程跑完
 * （scripts/jobs/market-loop.ts）就算一份存 Turso，API 來了直接讀，不用現場等報價、也幾乎不耗 Vercel CPU。
 * 快照太舊（GitHub 沒在跑）就退回現算。小奧寫入的段落另外即時讀，不受快照時間影響。
 */
const SNAPSHOT_KEY = "daily-board:snapshot:v1";
const SNAPSHOT_KEEP_MS = 26 * 60 * 60_000;
/** 盤前到收盤（資料會變）快照最多用多久：排程每 5 分鐘更新，留兩輪緩衝 */
export const SNAPSHOT_MAX_AGE_ACTIVE_MS = 15 * 60_000;
/** 其他時段（收盤後、夜間、週末）資料幾乎不動，排程在 18:45、22:00、23:00 還會更新 */
export const SNAPSHOT_MAX_AGE_QUIET_MS = 12 * 60 * 60_000;

interface Snapshot {
  at: string;
  board: DailyBoard;
}

export function snapshotMaxAgeMs(now: Date): number {
  const p = getTwTradingPhase(now);
  return p === "pre-open" || p === "intraday" ? SNAPSHOT_MAX_AGE_ACTIVE_MS : SNAPSHOT_MAX_AGE_QUIET_MS;
}

/** 排程呼叫：現算一份並存快照。回傳簡短狀態（不含內容，GitHub 紀錄是公開的）。 */
export async function refreshDailyBoardSnapshot(): Promise<string> {
  const board = await compute();
  await writeDurable<Snapshot>(SNAPSHOT_KEY, { at: new Date().toISOString(), board }, SNAPSHOT_KEEP_MS);
  return "ok";
}

/**
 * 盤中快照超過這麼久，模擬倉段（持股現價、今日買賣）改成現抓（FBc66dde 退回：13:01 快照 13:06 讀，持股以成本估、
 * 13:03 的成交沒列）。只抓小奧的持股報價與交易紀錄，其他段（AI 組合、今日建議、大事件）沿用快照，text 標出快照時間。
 */
export const SIM_LIVE_AFTER_MS = 2 * 60_000;

const hm = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

async function readOrCompute(): Promise<DailyBoard> {
  const now = new Date();
  const snap = await readDurable<Snapshot>(SNAPSHOT_KEY).catch(() => undefined);
  const age = snap ? now.getTime() - Date.parse(snap.at) : Infinity;
  if (snap && age >= 0 && age < snapshotMaxAgeMs(now) && snap.board.date === taipeiDayKey(now)) {
    const museNote = await readMuseNote().catch(() => snap.board.museNote ?? null);
    if (getTwTradingPhase(now) === "intraday" && age > SIM_LIVE_AFTER_MS) {
      const sim = await readSim().catch(() => null);
      if (sim) return { ...snap.board, museNote, sim: buildSimSection(sim, taipeiDayKey(now)), time: hm(now), snapshotTime: snap.board.time };
    }
    return { ...snap.board, museNote };
  }
  return compute();
}

let cache: { at: number; board: Promise<DailyBoard> } | null = null;

/** 小奧剛寫入段落時清掉本實例的 60 秒快取，讓接著的 GET 立刻看得到（其他實例最晚 60 秒後更新） */
export function invalidateDailyBoard(): void {
  cache = null;
}

export function readDailyBoard(): Promise<DailyBoard> {
  if (cache && Date.now() - cache.at < DAILY_BOARD_CACHE_MS) return cache.board;
  const entry = { at: Date.now(), board: readOrCompute() };
  cache = entry;
  entry.board.catch(() => {
    if (cache === entry) cache = null;
  });
  return entry.board;
}
