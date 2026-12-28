import { getChart } from "@/lib/data/chart";
import { completedCandles } from "@/lib/data/liveCandle";
import { getStockRating } from "@/lib/ai/stockRating";
import { confidenceText } from "@/lib/ai/siteRating";
import type { Series } from "@/lib/global/linkageForecastCalc";
import { PredictionError, type Prediction } from "./ledger";

/**
 * 個股預測（kind＝stock）的 I/O 輔助：寫入前附上名稱與「當下的本站綜合評等快照」，計分時讀已收盤日K。
 * 2026-12-28 使用者「要做個股預測」：小奧寫個股預測，到期計分並跟系統評等比準（布告欄 BPc792acbb7d544aca）。
 * 評等快照用同一個 getStockRating（10 分鐘快取），跟個股頁、今日建議同一份結論。
 */
export async function attachStockContext(p: Prediction, at: string): Promise<Prediction> {
  if (p.kind !== "stock") return p;
  const r = await getStockRating(p.target, "TW", "other").catch(() => null);
  if (!r || r.market !== "TW") throw new PredictionError(`${at}：查不到台股 ${p.target} 的本站評等。本站評等涵蓋所有上市櫃股票（不限今日建議名單），查不到通常是代號錯誤或資料暫時讀不到：確認代號後約 1 分鐘再單獨重送這一筆（同批其他預測已照常寫入）`);
  return {
    ...p,
    targetName: r.name,
    systemRating: {
      code: r.rating.code,
      label: r.rating.label,
      holdingLabel: r.rating.holdingLabel,
      supportCount: r.rating.supportCount,
      againstCount: r.rating.againstCount,
      confidence: confidenceText(r.rating) || null,
      price: r.price,
    },
  };
}

/** 台股個股已收盤日K（不含盤中那根；計分只用定案收盤） */
export async function stockCloseSeries(symbol: string): Promise<Series | null> {
  const chart = await getChart(symbol, "6m", "TW").catch(() => null);
  const cs = completedCandles(chart?.candles ?? []);
  if (cs.length === 0) return null;
  return { dates: cs.map((c) => c.time.slice(0, 10)), closes: cs.map((c) => c.close) };
}
