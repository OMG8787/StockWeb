import { peekActionList } from "@/lib/ai/actionBrief";
import { getTradingStance } from "@/lib/ai/tradingStance";
import { getQuote } from "@/lib/data";
import { museOwnerId } from "@/lib/dualBoard/job";
import { SIM_PROFILE_IDS } from "@/lib/simPortfolio/profiles";
import { getSimPortfolioView } from "@/lib/simPortfolio/view";
import { livePrices } from "@/lib/strategy/simLive";
import { listSimHistories, listSims } from "@/lib/strategy/store";
import { buildDailyBoard, type BoardInput, type DailyBoard, type SimInput } from "./build";
import { readMuseNote } from "./note";

/** 每日布告欄清單的讀取層：只讀既有來源，不重算名單、不呼叫 AI、不寫入任何模擬組合或模擬倉資料。 */

/** 外部排程與管理頁共用的短快取（只放記憶體，不寫資料庫），保護 CPU。 */
export const DAILY_BOARD_CACHE_MS = 60_000;
const QUOTE_WAIT_MS = 5_000;

async function readSim(): Promise<SimInput> {
  const userId = await museOwnerId();
  const [sims, histories] = await Promise.all([listSims(userId), listSimHistories([userId])]);
  const positions = sims.flatMap((s) => s.positions);
  const keys = new Map(positions.map((p) => [`${p.market}:${p.symbol}`, { market: p.market, symbol: p.symbol }]));
  return {
    positions,
    trades: sims.flatMap((s) => histories.get(s.id)?.trades ?? []).sort((a, b) => a.at.localeCompare(b.at)),
    prices: keys.size ? await livePrices([...keys.values()]) : new Map(),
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
  return { action: { ...peek, title }, pickPrices };
}

async function compute(): Promise<DailyBoard> {
  const now = new Date();
  const [ai, action, sim, museNote] = await Promise.all([
    // tradeLimit 只要夠涵蓋當天的成交；帶了它就不讀封存依據
    Promise.all(SIM_PROFILE_IDS.map(async (profile) => ({ profile, view: await getSimPortfolioView({ profile, tradeLimit: 100 }).catch(() => null) }))),
    readAction(now).catch(() => ({ action: null, pickPrices: new Map<string, number>() })),
    readSim().catch((e) => {
      console.warn("[daily-board] 模擬倉讀取失敗", (e as Error).message);
      return null;
    }),
    readMuseNote().catch(() => null),
  ]);
  return buildDailyBoard({ now, ai, ...action, sim, museNote });
}

let cache: { at: number; board: Promise<DailyBoard> } | null = null;

/** 小奧剛寫入段落時清掉本實例的 60 秒快取，讓接著的 GET 立刻看得到（其他實例最晚 60 秒後更新） */
export function invalidateDailyBoard(): void {
  cache = null;
}

export function readDailyBoard(): Promise<DailyBoard> {
  if (cache && Date.now() - cache.at < DAILY_BOARD_CACHE_MS) return cache.board;
  const entry = { at: Date.now(), board: compute() };
  cache = entry;
  entry.board.catch(() => {
    if (cache === entry) cache = null;
  });
  return entry.board;
}
