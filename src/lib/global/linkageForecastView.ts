import { ASSET_BY_KEY } from "./assets";
import { LINKAGE_ASSETS } from "./linkageForecastConfig";
import { TRIGGER_NAMES, moveOf, round4, type Dir, type Series, type TriggerType } from "./linkageForecastCalc";
import { bigMoveThreshold, detectAnomalies, detectLiveAnomalies, gradeMove, impactsFor, LINKAGE_FORECAST_NOTE, linkageForecastMeta, pairsView, type LiveMove } from "./linkageForecast";
import { getLinkageSeries, laggingAssets } from "./linkageForecastData";
import { getGlobalMarkets } from "./markets";

export const NO_ANOMALY_TEXT = "今日無達門檻異動（依各資產最近一個已收盤日；門檻＝單日變動 ≥ 前 60 日標準差 2 倍，或站上／跌破 20 日均線且變動 ≥ 1 倍）";

/** /api/global/linkage-forecast 與 /global「🔗 連動預測」用的整包資料（今日異動用已收盤的資料判斷，跟每日預測同一套） */
export async function getLinkageForecastView(q: { asset?: string; dir?: string; type?: string; move?: string }) {
  const now = Date.now();
  let dataError: string | null = null;
  const [series, markets] = await Promise.all([
    getLinkageSeries(now).catch((err) => {
      dataError = `行情暫時取不到（${err instanceof Error ? err.message : String(err)}），今日異動無法判斷`;
      return {} as Record<string, Series>;
    }),
    // 即時報價只是輔助，抓不到不影響收盤判斷
    getGlobalMarkets().catch(() => null),
  ]);
  const missing = LINKAGE_ASSETS.filter((k) => !series[k]?.dates.length);
  if (!dataError && missing.length === LINKAGE_ASSETS.length) dataError = "行情暫時取不到，今日異動無法判斷";
  // 每檔判斷用到的最後一根已收盤日期（讓使用者知道「今日異動」是看哪一天的收盤）
  const dataDates = Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.dates[v.dates.length - 1] ?? null]));
  const live: Record<string, LiveMove> = {};
  for (const it of markets?.items ?? []) if (it.tradeDay && it.change != null) live[it.key] = { date: it.tradeDay, move: it.change };
  const closed = detectAnomalies(series);
  const liveAnomalies = detectLiveAnomalies(series, live);
  const lagging = laggingAssets(series, now);
  const moves = LINKAGE_ASSETS.flatMap((k) => {
    const s = series[k];
    if (!s || s.dates.length < 2) return [];
    const i = s.dates.length - 1;
    const l = live[k];
    return [{
      key: k, name: ASSET_BY_KEY.get(k)!.name, date: s.dates[i],
      move: round4(moveOf(s.closes[i - 1], s.closes[i], !!ASSET_BY_KEY.get(k)!.isRate)),
      liveDate: l && l.date > s.dates[i] ? l.date : null,
      liveMove: l && l.date > s.dates[i] ? round4(l.move) : null,
      threshold: bigMoveThreshold(k, s),
    }];
  });
  const notes: string[] = [];
  if (!dataError && closed.length === 0) notes.push(NO_ANOMALY_TEXT);
  if (lagging.length) notes.push(`資料落後：${lagging.map((x) => `${x.name}只到 ${x.lastDate}`).join("、")}（當地休市或來源尚未給收盤；當日變動另看即時報價 moves[].liveMove 與 anomalies 裡標 live 的項目）`);

  const asset = q.asset && (LINKAGE_ASSETS as readonly string[]).includes(q.asset) ? q.asset : undefined;
  const move = q.move != null && q.move.trim() !== "" && Number.isFinite(Number(q.move)) && Number(q.move) !== 0 ? Number(q.move) : undefined;
  const dir: Dir = move != null ? (move > 0 ? "up" : "down") : q.dir === "down" ? "down" : "up";
  const type = q.type === "bigMove" || q.type === "maBreak" ? (q.type as TriggerType) : undefined;
  const grade = asset && move != null ? gradeMove(asset, series[asset], move) : null;
  const gradedImpacts = grade?.impacts.filter((x) => !type || x.type === type) ?? [];
  return {
    meta: linkageForecastMeta(),
    assets: LINKAGE_ASSETS.map((k) => ({ key: k, name: ASSET_BY_KEY.get(k)!.name })),
    triggers: TRIGGER_NAMES,
    anomalies: [...closed, ...liveAnomalies],
    anomalyNote: notes.join("；") || null,
    lagging,
    moves,
    dataError,
    missingAssets: dataError ? [] : missing,
    dataDates,
    simulate: asset
      ? {
          asset, name: ASSET_BY_KEY.get(asset)!.name, dir, type: type ?? null,
          move: move ?? null,
          grade: grade ? { z: grade.z, threshold: grade.threshold, types: grade.types, text: grade.text } : null,
          impacts: move != null ? gradedImpacts : impactsFor(asset, dir, type),
        }
      : null,
    pairs: pairsView(asset),
    note: LINKAGE_FORECAST_NOTE,
    generatedAt: new Date(now).toISOString(),
  };
}
