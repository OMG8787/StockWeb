/**
 * 即時性量測（2026-12-22 使用者：「即時資料超級不及時」）：每個來源「上游資料時間」距離「現在」多久。
 * 純函式、有測試（src/__tests__/dataConsensus.test.ts）。/api/agent/data-check 回傳、scripts/measure-latency.ts 彙整成中位數／最大值。
 *
 * 拆成兩段才知道延遲出在哪：
 * - upstreamLagSec＝抓取當下（fetchedAt）− 上游資料時間：上游本身多舊（MIS 節點落後、Yahoo 延遲）。
 * - cacheAgeSec＝現在 − 抓取當下：我們的快取多舊（TTL／SWR 造成）。
 * - ageSec＝現在 − 上游資料時間＝兩段相加，就是使用者看到的資料年齡。
 */

export interface FreshnessInput {
  source: string;
  label: string;
  /** 上游資料時間（ISO），例如 MIS tlong、Yahoo regularMarketTime。 */
  dataTime?: string;
  /** 我們抓到這份資料的時間（ISO），例如 Quote.updatedAt；第二來源沒有快取資訊時不填。 */
  fetchedAt?: string;
}

export interface Freshness {
  source: string;
  label: string;
  dataTime?: string;
  fetchedAt?: string;
  ageSec: number | null;
  upstreamLagSec: number | null;
  cacheAgeSec: number | null;
}

const sec = (ms: number) => Math.round(ms / 100) / 10;

export function measureFreshness(inputs: FreshnessInput[], now: Date = new Date()): Freshness[] {
  const t = now.getTime();
  return inputs.map((i) => {
    const d = i.dataTime ? Date.parse(i.dataTime) : NaN;
    const f = i.fetchedAt ? Date.parse(i.fetchedAt) : NaN;
    return {
      source: i.source,
      label: i.label,
      dataTime: i.dataTime,
      fetchedAt: i.fetchedAt,
      ageSec: Number.isFinite(d) ? sec(t - d) : null,
      upstreamLagSec: Number.isFinite(d) && Number.isFinite(f) ? sec(f - d) : null,
      cacheAgeSec: Number.isFinite(f) ? sec(t - f) : null,
    };
  });
}

/** 一串數字的中位數／90 百分位／最大值（量測腳本彙整用；空陣列回 null）。 */
export function summarizeAges(values: Array<number | null | undefined>): { n: number; median: number; p90: number; max: number } | null {
  const xs = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const at = (q: number) => xs[Math.min(xs.length - 1, Math.floor(q * xs.length))];
  const median = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
  return { n: xs.length, median: Math.round(median * 10) / 10, p90: at(0.9), max: xs[xs.length - 1] };
}
