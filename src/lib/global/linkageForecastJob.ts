import { redis } from "@/lib/data/kv";
import { mapWithConcurrency } from "@/lib/data/cache";
import { getSectorRrg } from "@/lib/data/sectorIndices";
import { rrgQuadrant } from "@/lib/market/rrg";
import { rrgOutlook } from "@/lib/market/rrgSummary";
import { PREDICTION_PREFIX, savePrediction, scoreOpenPredictions, taipeiDate, type Prediction } from "@/lib/predictions/ledger";
import { stockCloseSeries } from "@/lib/predictions/stockPrediction";
import { ASSET_BY_KEY } from "./assets";
import { LINKAGE_ASSETS } from "./linkageForecastConfig";
import { completedSeries, type Series } from "./linkageForecastCalc";
import { buildSystemLinkagePredictions } from "./linkageForecast";
import { fetchHistory } from "./markets";

/**
 * 每日連動預測排程（接在 /api/cron/warm-cache，一天一次）：先計分到期的預測（系統與 Muse 都算），再寫今天的系統預測。
 * 時段：台北 08:00～08:25——warm-cache 由 cron-job.org 平日 08:00 起每 5 分鐘觸發（06:00～07:59 沒有排程，
 * 2026-12-26 獨立驗證抓到原本 06:30～07:55 永遠不會執行）。這時美股、歐股前一天已收盤，台股 09:00 還沒開；
 * 日韓 08:00 剛開盤但還沒有新收盤，預測與計分都以收盤價為起點，跟回測「美股 t 日收盤 → 亞洲 t+1 收盤」一致。
 * 其他時間呼叫立刻略過、不碰 Redis。
 */
export const JOB_START_MIN = 8 * 60;
export const JOB_END_MIN = 8 * 60 + 25;
export const JOB_WINDOW_TEXT = "08:00～08:25";

export function inJobWindow(now = Date.now()): boolean {
  const d = new Date(now + 8 * 3_600_000);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return m >= JOB_START_MIN && m <= JOB_END_MIN;
}

async function loadSeries(keys: string[], now: number): Promise<Record<string, Series>> {
  const rows = await mapWithConcurrency(keys, 3, async (k) => {
    const a = ASSET_BY_KEY.get(k);
    if (!a) return null;
    try {
      const h = await fetchHistory(a.symbol, "6mo", false);
      return [k, completedSeries(k, { dates: h.dates, closes: h.closes }, now)] as const;
    } catch {
      return null;
    }
  });
  return Object.fromEntries(rows.filter((x): x is readonly [string, Series] => !!x));
}

export async function runLinkageForecastDaily(now = Date.now(), opts: { force?: boolean } = {}): Promise<string> {
  if (!opts.force && !inJobWindow(now)) return `略過（非 ${JOB_WINDOW_TEXT}）`;
  if (!redis) return "略過（沒有資料庫）";
  const today = taipeiDate(now);
  const lockKey = `${PREDICTION_PREFIX}:job:${today}`;
  if (!opts.force && (await redis.set(lockKey, now, { nx: true, ex: 2 * 86400 })) !== "OK") return "今天已做過";
  try {
    const hist = await loadSeries([...LINKAGE_ASSETS], now);
    const extra = new Map<string, Series | null>();
    let rrg: Awaited<ReturnType<typeof getSectorRrg>> | null = null;
    const getRrg = async () => (rrg ??= await getSectorRrg().catch(() => null as never));

    const scored = await scoreOpenPredictions(
      {
        series: async (k) => {
          if (hist[k]) return hist[k];
          if (!extra.has(k)) extra.set(k, (await loadSeries([k], now))[k] ?? null);
          return extra.get(k)!;
        },
        stockSeries: (sym) => stockCloseSeries(sym),
        rrgAfter: async (sector, baseDate) => {
          const r = await getRrg();
          const p = r?.items.find((x) => x.name === sector)?.tail.find((t) => t.date > baseDate);
          return p ? { date: p.date, quadrant: rrgQuadrant(p) } : null;
        },
      },
      now,
    );

    const createdAt = new Date(now).toISOString();
    let saved = 0;
    for (const p of buildSystemLinkagePredictions(hist, today)) {
      const row: Prediction = { ...p, source: "system", kind: "linkage", createdAt, baseDate: p.date };
      if (await savePrediction(row)) saved++;
    }
    const rrgSaved = await saveRrgPredictions(await getRrg(), createdAt);
    return `計分 ${scored.scored} 筆（仍待計分的帳本日 ${scored.open}）、新增連動預測 ${saved} 則、類股輪動預測 ${rrgSaved} 則`;
  } catch (err) {
    if (!opts.force) await redis.del(lockKey).catch(() => 0);
    throw err;
  }
}

const QUAD_NAME: Record<string, string> = { leading: "領先", weakening: "轉弱", lagging: "落後", improving: "改善" };

/** 類股輪動（RRG）預測：rrgOutlook 依最近一週尾跡直線外推，下週可能進入領先／轉弱的類股。帳本日期＝RRG 資料週（同一週重跑不會重複） */
async function saveRrgPredictions(rrg: Awaited<ReturnType<typeof getSectorRrg>> | null, createdAt: string): Promise<number> {
  if (!rrg || rrg.partial || !rrg.asOf || rrg.items.length === 0) return 0;
  const o = rrgOutlook(rrg.items);
  let n = 0;
  for (const [expect, list] of [["leading", o.toLeading], ["weakening", o.toWeakening]] as const) {
    for (const it of list) {
      const p: Prediction = {
        id: `rrg-${it.name}-${expect}`, source: "system", kind: "rrg-rotation", date: rrg.asOf, createdAt,
        target: it.name, targetName: it.name, expect, horizon: 1, baseDate: rrg.asOf, expectedMove: null, leader: null,
        basis: `${it.name} 目前在${QUAD_NAME[it.from]}象限，最近一週尾跡直線外推，下週落點（相對強弱 ${it.ratio}、動能 ${it.momentum}）在${QUAD_NAME[expect]}象限；這個推估方式尚未回測，命中率靠事後計分累積`,
        hitRate: null, baseRate: null, sampleSize: null,
      };
      if (await savePrediction(p)) n++;
    }
  }
  return n;
}
