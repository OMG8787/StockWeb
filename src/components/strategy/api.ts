"use client";

import type { HistoryView } from "@/lib/strategy/historyTest";
import type { SimCheck } from "@/lib/strategy/simSlots";
import { useCallback, useEffect, useState } from "react";

/** 三個頁面共用的資料型別（對應 /api/strategy/* 的回應） */
export type ParamDef =
  | { key: string; label: string; type: "number"; default: number; min: number; max: number; step?: number; unit?: string }
  | { key: string; label: string; type: "select"; default: string; options: Array<{ value: string; label: string }> };

export interface IndicatorTypeInfo {
  id: string;
  label: string;
  group: string;
  description: string;
  params: ParamDef[];
  twOnly: boolean;
}

export interface Indicator {
  id: string;
  name: string;
  typeId: string;
  params: Record<string, number | string>;
  summary: string;
  note: string;
}

export interface StrategyConfig {
  mode: "rules" | "score";
  buy: { ids: string[]; match: number };
  sell: { ids: string[]; match: number };
  weights: Record<string, number>;
  buyScore: number;
  sellScore: number;
  stopLossPct: number;
  takeProfitPct: number;
  maxHoldDays: number;
  positionPct: number;
  maxPositions: number;
  screens: StockSource[];
  screenMode: SourceMode;
}

// 股票來源的型別與說明文字跟後端共用同一份（screenConfig.ts 是純資料與純函式）
export type { StockSource, SourceMode } from "@/lib/strategy/screenConfig";
import { describeSource as describeSourceBase, describeSources, type SourceMode, type StockSource } from "@/lib/strategy/screenConfig";

/** 來源說明；「依策略選股」帶出策略名稱 */
export function describeSource(s: StockSource, strategy?: Pick<Strategy, "name">): string {
  if (s.source === "strategy" && strategy) return `依策略選股（策略「${strategy.name}」的股票篩選）`;
  return describeSourceBase(s);
}

export interface Strategy {
  id: string;
  name: string;
  config: StrategyConfig;
  summary: string;
  note: string;
  /** 系統自動跑的歷年回測 */
  history?: HistoryView;
}

export interface SimPosition {
  symbol: string;
  market: "TW" | "US";
  name: string;
  shares: number;
  avgCost: number;
  buyDay: string;
}

export interface Sim {
  id: string;
  name: string;
  strategyId: string;
  universe: "list" | "market" | "strategy" | "sources";
  symbols: Array<{ symbol: string; market: "TW" | "US"; name: string }>;
  marketTopN: number;
  sources: StockSource[];
  sourceMode: SourceMode;
  initialCash: number;
  cash: number;
  equity: number;
  returnPct: number;
  autoTrade: boolean;
  schedule: "close" | "intraday";
  checkLog: SimCheck[];
  lastRunDay: string;
  lastRunNote: string;
  positions: SimPosition[];
  createdAt: string;
  /** 即時估值（列表／明細 API 附帶，lib/strategy/simLive.ts；估值失敗時沒有） */
  equityLive?: number;
  returnPctLive?: number;
  asOf?: string;
  intraday?: boolean;
  costBasedSymbols?: string[];
  excessVs0050Live?: number | null;
}

// ============================================================
// 「處理中」遮罩的計數（BusyOverlay 顯示）。所有寫入類請求（POST／DELETE）自動計入，
// 讀取（GET）不算；整段「儲存＋重新載入列表」想一起遮住時用 runBusy 包起來。
// ============================================================
export interface BusyState {
  count: number;
  text: string;
}
let busyState: BusyState = { count: 0, text: "處理中…" };
const busyListeners = new Set<() => void>();
const setBusyState = (next: BusyState) => {
  busyState = next;
  busyListeners.forEach((fn) => fn());
};
export const subscribeBusy = (fn: () => void) => {
  busyListeners.add(fn);
  return () => void busyListeners.delete(fn);
};
export const getBusyState = () => busyState;
const SERVER_BUSY: BusyState = { count: 0, text: "處理中…" };
export const getServerBusyState = () => SERVER_BUSY;

function busyStart(text?: string) {
  setBusyState({ count: busyState.count + 1, text: text ?? (busyState.count > 0 ? busyState.text : "處理中…") });
}
function busyEnd() {
  setBusyState({ count: Math.max(0, busyState.count - 1), text: busyState.text });
}

/** 把一段操作（例如「儲存→重新載入列表」）整個包在「處理中」遮罩裡，成功或失敗都會收起 */
export async function runBusy<T>(text: string, fn: () => Promise<T>): Promise<T> {
  busyStart(text);
  try {
    return await fn();
  } finally {
    busyEnd();
  }
}

export async function api<T>(url: string, init?: { method?: string; body?: unknown; busyText?: string }): Promise<T> {
  const mutating = (init?.method ?? (init?.body !== undefined ? "POST" : "GET")) !== "GET";
  if (mutating) busyStart(init?.busyText);
  try {
    return await apiRequest<T>(url, init);
  } finally {
    if (mutating) busyEnd();
  }
}

async function apiRequest<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(url, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `操作失敗（${res.status}）`);
  return data as T;
}

/** 讀取一個清單 API；reload 重新讀。第一次讀放在 timer 回呼裡（不在 effect 本體同步 setState）。 */
export function useList<T>(url: string): { items: T[] | null; error: string; reload: () => Promise<void> } {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try {
      setItems((await api<{ items: T[] }>(url)).items);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [url]);
  useEffect(() => {
    const t = setTimeout(reload, 0);
    return () => clearTimeout(t);
  }, [reload]);
  return { items, error, reload };
}

/** 模擬倉股票範圍的顯示文字 */
export function universeLabel(s: Pick<Sim, "sources" | "sourceMode">): string {
  return s.sources.length ? `股票：${describeSources(s.sources, s.sourceMode)}` : "股票：未設定（只手動下單）";
}

export const money = (v: number) => Math.round(v).toLocaleString("zh-TW");
export const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
/** 台股紅漲綠跌 */
export const upDownCls = (v: number) => (v > 0 ? "text-(--price-up)" : v < 0 ? "text-(--price-down)" : "");
