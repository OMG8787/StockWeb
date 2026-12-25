import { ASSET_BY_KEY } from "./assets";
import { LINKAGE_ASSETS } from "./linkageForecastConfig";
import { completedSeries, TRIGGER_NAMES, type Dir, type Series, type TriggerType } from "./linkageForecastCalc";
import { detectAnomalies, impactsFor, LINKAGE_FORECAST_NOTE, linkageForecastMeta, pairsView } from "./linkageForecast";
import { getGlobalHistories } from "./markets";

/** /api/global/linkage-forecast 與 /global「🔗 連動預測」用的整包資料（今日異動用已收盤的資料判斷，跟每日預測同一套） */
export async function getLinkageForecastView(q: { asset?: string; dir?: string; type?: string }) {
  const now = Date.now();
  const hist = await getGlobalHistories().catch(() => ({}) as Awaited<ReturnType<typeof getGlobalHistories>>);
  const series: Record<string, Series> = {};
  for (const k of LINKAGE_ASSETS) if (hist[k]) series[k] = completedSeries(k, { dates: hist[k].dates, closes: hist[k].closes }, now);
  const asset = q.asset && (LINKAGE_ASSETS as readonly string[]).includes(q.asset) ? q.asset : undefined;
  const dir: Dir = q.dir === "down" ? "down" : "up";
  const type = q.type === "bigMove" || q.type === "maBreak" ? (q.type as TriggerType) : undefined;
  return {
    meta: linkageForecastMeta(),
    assets: LINKAGE_ASSETS.map((k) => ({ key: k, name: ASSET_BY_KEY.get(k)!.name })),
    triggers: TRIGGER_NAMES,
    anomalies: detectAnomalies(series),
    simulate: asset ? { asset, name: ASSET_BY_KEY.get(asset)!.name, dir, type: type ?? null, impacts: impactsFor(asset, dir, type) } : null,
    pairs: pairsView(asset),
    note: LINKAGE_FORECAST_NOTE,
    generatedAt: new Date(now).toISOString(),
  };
}
