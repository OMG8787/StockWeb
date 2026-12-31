import { searchStocks } from "@/lib/data";
import { getSmartList } from "./smartList";
import { getTwFundamentalsMap } from "@/lib/data/companyData";
import { getVolumeHistory } from "@/lib/data/volumeHistory";
import { getActionBrief } from "@/lib/ai/actionBrief";
import { getServerWatchlist } from "@/lib/watchlistStore";
import type { SearchItem } from "@/lib/data/types";
import { combineSources, describeSource, slicePosition, periodDays, type ScreenConfig, type ScreenMetric, type ScreenedStock, type SourceMode, type StockSource } from "./screenConfig";
import { ensureTwUniverseWarm, findInUniverse } from "@/lib/data/universe";
import { StrategyError, getAlertConfig } from "./store";
import { MARKET_MAP_RETRY_WAIT_MS } from "@/lib/data/marketQuoteMap";
import { readDurable, writeDurable } from "@/lib/data/durable";
import { taipeiNow } from "@/lib/auth/accounts";

export * from "./screenConfig";

/**
 * 股票篩選的執行（抓全市場資料、排名）；設定與選項在 screenConfig.ts。
 * 股票篩選判斷（2026-10-08 使用者要求）：策略先用篩選條件挑出一份股票名單，再拿名單去跑策略。
 * 三種來源：依指標排名（成交量當日／5 日均／當週／當月、成交值、漲跌幅、本益比、殖利率、股價，
 * 取前段／中段／後段 N 名）、AI 判斷（今日建議名單、從成交量前段挑本站評等建議買進）、全部關注名單。
 * 排名只看台股、只算當天有成交的股票。
 */

async function metricValues(metric: ScreenMetric, items: SearchItem[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (metric === "pe" || metric === "dividend_yield") {
    const f = await getTwFundamentalsMap();
    for (const it of items) {
      const v = metric === "pe" ? f.get(it.symbol)?.peRatio : f.get(it.symbol)?.dividendYield;
      if (v != null && v > 0) out.set(it.symbol, v);
    }
    return out;
  }
  if (metric === "volume_5d" || metric === "volume_week" || metric === "volume_month") {
    const hist = await getVolumeHistory("TW");
    if (!hist || Object.keys(hist.bySymbol).length === 0) {
      throw new StrategyError("成交量歷史還在累積中（每個交易日收盤後記錄一次），暫時請改用「成交量（當日）」");
    }
    const n = metric === "volume_5d" ? 5 : periodDays(metric === "volume_week" ? "week" : "month", hist.lastRecordedDate);
    for (const it of items) {
      const h = hist.bySymbol[it.symbol];
      if (!h || h.length === 0) continue;
      const recent = h.slice(-n);
      const sum = recent.reduce((a, b) => a + b, 0);
      out.set(it.symbol, metric === "volume_5d" ? sum / recent.length : sum);
    }
    return out;
  }
  for (const it of items) {
    const v = metric === "volume_today" ? it.volume : metric === "turnover" ? it.turnover : metric === "change_pct" ? it.changePercent : it.price;
    if (Number.isFinite(v)) out.set(it.symbol, v);
  }
  return out;
}

/**
 * 依成交量排名需要的「台股當天有成交」全市場清單。全市場報價表偶爾整批抓失敗（冷啟動時沒有舊表可回，
 * 會拿到空表或只有幾十檔），以前直接當成「0 檔符合」默默回空名單（Muse 12/24 13:00 回報）——
 * 現在少於 MIN_TRADED_FOR_RANKING 檔就等一下重抓一次，仍不足就丟錯，讓呼叫端在 errors／執行說明寫出原因。
 */
const MIN_TRADED_FOR_RANKING = 300;
async function tradedTwUniverse(): Promise<SearchItem[]> {
  const load = async () => (await searchStocks({ market: "TW", sortBy: "volume", sortDir: "desc" })).filter((i) => i.volume > 0);
  let items = await load();
  if (items.length >= MIN_TRADED_FOR_RANKING) return items;
  await new Promise((r) => setTimeout(r, MARKET_MAP_RETRY_WAIT_MS));
  items = await load();
  if (items.length >= MIN_TRADED_FOR_RANKING) return items;
  throw new StrategyError(`全市場即時報價暫時只抓到 ${items.length} 檔（證交所報價表抓取失敗），這次無法依指標排名，下一輪再試`);
}

/**
 * 依指標排名的備援（FB2f01b670，2026-12-29：盤中全市場報價表抓不到，成交量前 20 名整份變空、五個模擬倉無法交易）：
 * 全市場報價表重試一次（tradedTwUniverse 內）仍失敗 →
 *   1. 改用「上一次成功的排名」（每次成功時存，最多每 10 分鐘存一次、保留 3 天；2026-12-31 起存 Turso（durable.ts）——
 *      原本走 Vercel Runtime Cache，GitHub Actions 上的自動檢查讀不到，備援形同沒有）
 *   2. 沒有就用成交量歷史（每日收盤記錄）算的「昨收量能排名」（只適用成交量類指標）
 *   3. 都沒有才丟錯
 * 用了備援就在 fallback 寫明是哪一種與資料時間，執行說明照實顯示。
 */
interface SavedRanking {
  /** 這份排名算出的時間（台北 YYYY-MM-DD HH:mm:ss） */
  at: string;
  list: ScreenedStock[];
}
const LAST_RANK_TTL_MS = 3 * 86_400_000;
const LAST_RANK_SAVE_EVERY_MS = 10 * 60_000;
const lastRankSavedAt = new Map<string, number>();
const lastRankKey = (cfg: Extract<ScreenConfig, { source: "metric" }>) => `strategy-screen:last-rank:v1:${cfg.metric}:${cfg.position}:${cfg.count}`;
const VOLUME_METRICS = new Set<ScreenMetric>(["volume_today", "volume_5d", "volume_week", "volume_month"]);

async function rankByMetric(cfg: Extract<ScreenConfig, { source: "metric" }>): Promise<{ list: ScreenedStock[]; fallback?: string }> {
  let items: SearchItem[];
  try {
    items = await tradedTwUniverse();
  } catch (err) {
    return rankingFallback(cfg, err as Error);
  }
  let values: Map<string, number>;
  try {
    values = await metricValues(cfg.metric, items);
  } catch (err) {
    // 例如成交量歷史讀不到：一樣先用上一次成功的排名（FB2f01b670 12/31 退回：09:00 自動檢查整份名單變空）
    return rankingFallback(cfg, err as Error);
  }
  const ranked = items
    .filter((i) => values.has(i.symbol))
    .map((i) => ({ symbol: i.symbol, market: "TW" as const, name: i.name, value: values.get(i.symbol)! }))
    .sort((a, b) => b.value - a.value);
  const list = slicePosition(ranked, cfg.position, cfg.count);
  const key = lastRankKey(cfg);
  if (list.length && Date.now() - (lastRankSavedAt.get(key) ?? 0) > LAST_RANK_SAVE_EVERY_MS) {
    lastRankSavedAt.set(key, Date.now());
    await writeDurable<SavedRanking>(key, { at: taipeiNow(), list }, LAST_RANK_TTL_MS).catch(() => {});
  }
  return { list };
}

async function rankingFallback(cfg: Extract<ScreenConfig, { source: "metric" }>, err: Error): Promise<{ list: ScreenedStock[]; fallback: string }> {
  const saved = await readDurable<SavedRanking>(lastRankKey(cfg)).catch(() => undefined);
  if (saved?.list?.length) return { list: saved.list, fallback: `${err.message}；改用上一次成功的排名（資料時間 ${saved.at}）` };
  if (VOLUME_METRICS.has(cfg.metric)) {
    const hist = await getVolumeHistory("TW").catch(() => null);
    if (hist && Object.keys(hist.bySymbol).length > 0) {
      await Promise.race([ensureTwUniverseWarm().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
      const n = cfg.metric === "volume_today" ? 1 : cfg.metric === "volume_5d" ? 5 : periodDays(cfg.metric === "volume_week" ? "week" : "month", hist.lastRecordedDate);
      const ranked = Object.entries(hist.bySymbol)
        .filter(([, h]) => h.length > 0 && h.at(-1)! > 0)
        .map(([symbol, h]) => {
          const recent = h.slice(-n);
          const sum = recent.reduce((a, b) => a + b, 0);
          return { symbol, market: "TW" as const, name: findInUniverse(symbol, "TW")?.name ?? symbol, value: cfg.metric === "volume_5d" ? sum / recent.length : sum };
        })
        .sort((a, b) => b.value - a.value);
      const list = slicePosition(ranked, cfg.position, cfg.count);
      if (list.length) return { list, fallback: `${err.message}；改用昨收量能排名（成交量歷史，資料日 ${hist.lastRecordedDate} 收盤）` };
    }
  }
  throw err;
}

/** 執行篩選，回傳股票名單（依篩選順序） */
export async function runScreen(cfg: ScreenConfig, userId: string): Promise<ScreenedStock[]> {
  return (await runScreenWithNote(cfg, userId)).list;
}

/** 同 runScreen，另外回傳「選出 0 檔」時的原因（例如今日建議因大盤跌破 60 日線暫停） */
async function runScreenWithNote(cfg: ScreenConfig, userId: string): Promise<{ list: ScreenedStock[]; note?: string; fallback?: string }> {
  if (cfg.source === "metric") return rankByMetric(cfg);
  const list = await runScreenList(cfg, userId);
  if (list.length > 0 || cfg.source !== "ai") return { list };
  const brief = await getActionBrief();
  return { list, note: brief.listCapNote || "今日建議名單目前沒有股票" };
}

async function runScreenList(cfg: ScreenConfig, userId: string): Promise<ScreenedStock[]> {
  if (cfg.source === "smart") {
    // 我的智能清單：只取目前符合策略的（暫不符合的不當選股來源）
    return (await getSmartList(userId)).entries.filter((e) => e.qualified).map((e) => ({ symbol: e.symbol, market: "TW" as const, name: e.name }));
  }
  if (cfg.source === "watchlist") {
    return (await getServerWatchlist(userId)).map((w) => ({ symbol: w.symbol, market: w.market, name: w.name }));
  }
  if (cfg.source === "ai") {
    // AI 建議名單：整份（帳號設定的前 N 檔，跟「我的關注 → AI 建議清單」同一份）；count 欄位只為相容舊設定，不再使用
    const [brief, alert] = await Promise.all([getActionBrief(), getAlertConfig(userId)]);
    return (brief.listPicks ?? brief.picks).slice(0, alert.aiPickLimit).map((p) => ({ symbol: p.symbol, market: "TW" as const, name: p.name }));
  }
  // 依指標排名：只算當天有成交的台股（失敗時有備援，見 rankByMetric）
  return (await rankByMetric(cfg)).list;
}

export interface SourceResult {
  items: Array<ScreenedStock & { tags: number[] }>;
  /** 每個來源各選出幾檔（-1＝這個來源失敗） */
  counts: number[];
  labels: string[];
  errors: Array<{ index: number; message: string }>;
  /** 沒失敗但選出 0 檔的來源與原因（例如「AI 建議名單：大盤跌破 60 日線，暫停新的建議買進」） */
  emptyNotes: Array<{ index: number; message: string }>;
  /** 主要資料抓不到、改用備援名單的來源與說明（含備援資料時間） */
  fallbacks?: Array<{ index: number; message: string }>;
}

/**
 * 執行多個股票來源並合併。單一來源失敗（例如成交量歷史還沒累積）不影響其他來源，錯誤另外回報。
 * strategySources：遇到「依策略選股」時要展開成哪些來源（模擬倉傳入所選策略的篩選）。
 */
export async function runSources(
  sources: StockSource[],
  mode: SourceMode,
  userId: string,
  opts: { strategySources?: { sources: StockSource[]; mode: SourceMode } | null } = {},
): Promise<SourceResult> {
  const errors: SourceResult["errors"] = [];
  const emptyNotes: SourceResult["emptyNotes"] = [];
  const fallbacks: NonNullable<SourceResult["fallbacks"]> = [];
  const lists: ScreenedStock[][] = [];
  for (let i = 0; i < sources.length; i++) {
    try {
      const r = await runOneSource(sources[i], userId, opts);
      lists.push(r.list);
      if (r.fallback) fallbacks.push({ index: i, message: r.fallback });
      if (r.list.length === 0) emptyNotes.push({ index: i, message: r.note ?? "選出 0 檔" });
    } catch (err) {
      errors.push({ index: i, message: (err as Error).message });
      lists.push([]);
    }
  }
  const ok = lists.filter((_, i) => !errors.some((e) => e.index === i));
  // 交集時，失敗的來源不參與（否則整個交集一定是空的）；聯集照常
  const combined = mode === "intersect" ? combineSources(ok, "intersect") : combineSources(lists, "union");
  // 交集用的是去掉失敗來源後的序號，要對回原本的序號
  const okIndex = lists.map((_, i) => i).filter((i) => !errors.some((e) => e.index === i));
  const items = mode === "intersect" ? combined.map((x) => ({ ...x, tags: x.tags.map((t) => okIndex[t]) })) : combined;
  return {
    items,
    counts: lists.map((l, i) => (errors.some((e) => e.index === i) ? -1 : l.length)),
    labels: sources.map(describeSource),
    errors,
    emptyNotes,
    ...(fallbacks.length ? { fallbacks } : {}),
  };
}

async function runOneSource(
  src: StockSource,
  userId: string,
  opts: { strategySources?: { sources: StockSource[]; mode: SourceMode } | null },
): Promise<{ list: ScreenedStock[]; note?: string; fallback?: string }> {
  if (src.source === "all") {
    // 全市場：台股當天有成交的股票，依成交量排序（模擬倉掃描有時間上限，量大的先掃）
    return { list: (await tradedTwUniverse()).map((i) => ({ symbol: i.symbol, market: "TW" as const, name: i.name })) };
  }
  if (src.source === "list") {
    await Promise.race([ensureTwUniverseWarm().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    return {
      list: src.symbols.map((symbol) => {
        const market = /^[0-9]/.test(symbol) ? ("TW" as const) : ("US" as const);
        return { symbol, market, name: (market === "TW" ? findInUniverse(symbol, "TW")?.name : undefined) ?? symbol };
      }),
    };
  }
  if (src.source === "strategy") {
    const st = opts.strategySources;
    if (!st || st.sources.length === 0) throw new StrategyError("所選策略沒有設定股票篩選，「依策略選股」選不出股票");
    const r = await runSources(st.sources, st.mode, userId);
    const list = r.items.map(({ symbol, market, name }) => ({ symbol, market, name }));
    const why = [...r.errors, ...r.emptyNotes].map((e) => `${r.labels[e.index]}：${e.message}`).join("；");
    const fb = (r.fallbacks ?? []).map((e) => `${r.labels[e.index]}：${e.message}`).join("；");
    return { list, note: list.length === 0 && why ? why : undefined, ...(fb ? { fallback: fb } : {}) };
  }
  return runScreenWithNote(src, userId);
}

