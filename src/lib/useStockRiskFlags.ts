"use client";

import { useEffect, useState } from "react";
import type { StockRiskFlag } from "@/lib/data/events/types";

/**
 * 清單卡片用：批次查詢名單裡哪些是處置股／注意股（/api/events/flags，一份名單一個請求）。
 * 建議清單、今日建議、模擬組合持股共用這一個 hook＋StockRiskBadge，不各頁各寫一份。
 * 同一組代號 10 分鐘內共用結果（處置／注意是盤後公告，一天才變一次）。
 */
export interface RiskFlagsResult {
  today: string;
  flags: Record<string, StockRiskFlag>;
}

const TTL_MS = 10 * 60_000;
const memo = new Map<string, { at: number; promise: Promise<RiskFlagsResult | null> }>();

function load(key: string): Promise<RiskFlagsResult | null> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = fetch(`/api/events/flags?symbols=${encodeURIComponent(key)}`)
    .then((r) => (r.ok ? (r.json() as Promise<RiskFlagsResult>) : null))
    .catch(() => null);
  memo.set(key, { at: Date.now(), promise });
  // 失敗不留快取，下次再試
  promise.then((v) => {
    if (!v) memo.delete(key);
  });
  return promise;
}

export function useStockRiskFlags(symbols: string[]): RiskFlagsResult | null {
  const key = [...new Set(symbols.filter((s) => /^\d{4,6}[A-Z]?$/i.test(s)).map((s) => s.toUpperCase()))].sort().join(",");
  const [state, setState] = useState<{ key: string; value: RiskFlagsResult | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    load(key).then((value) => {
      if (alive) setState({ key, value });
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return state && state.key === key ? state.value : null;
}
