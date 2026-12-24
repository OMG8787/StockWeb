"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { squarify } from "@/lib/market/treemap";
import type { SectorHeatmap } from "@/lib/data/sectorHeatmap";
import type { HeatmapSector } from "@/lib/market/heatmap";
import { fmtMoney, fmtPct, heatColors, pctTextClass } from "./marketFormat";

type Exchange = "all" | "TWSE" | "TPEX";
const EXCHANGES: Array<{ id: Exchange; label: string }> = [
  { id: "all", label: "上市＋上櫃" },
  { id: "TWSE", label: "上市" },
  { id: "TPEX", label: "上櫃" },
];
const LIVE_REFRESH_MS = 30_000;
/** 寬度小於這個值改用縱向條列（手機） */
const LIST_BREAKPOINT = 640;

async function fetchHeatmap(ex: Exchange): Promise<SectorHeatmap> {
  const res = await fetch(`/api/market/sector-heatmap?exchange=${ex}`, { cache: "no-store" });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json as SectorHeatmap;
}

function useElementWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export default function SectorHeatmapPanel() {
  const [exchange, setExchange] = useState<Exchange>("all");
  const [data, setData] = useState<SectorHeatmap | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [openSector, setOpenSector] = useState<string | null>(null);
  const [boxRef, width] = useElementWidth<HTMLDivElement>();

  const load = useCallback((ex: Exchange, isCancelled: () => boolean = () => false) => {
    fetchHeatmap(ex)
      .then((d) => {
        if (isCancelled()) return;
        setData(d);
        setError("");
      })
      .catch((e: Error) => !isCancelled() && setError(e.message || "取得類股熱力圖失敗"))
      .finally(() => !isCancelled() && setLoading(false));
  }, []);

  useEffect(() => {
    let cancelled = false;
    load(exchange, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [exchange, load]);

  // 盤中每 30 秒更新（分頁在背景時不更新）
  useEffect(() => {
    if (!data?.live) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load(exchange);
    }, LIVE_REFRESH_MS);
    return () => clearInterval(id);
  }, [data?.live, exchange, load]);

  const sector = data?.sectors.find((s) => s.name === openSector) ?? null;
  const sizeLabel = data?.sizeBy === "turnover" ? "成交值" : "市值";
  const isList = width > 0 && width < LIST_BREAKPOINT;

  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 shadow-(--shadow-soft) sm:p-5" aria-labelledby="heatmap-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="heatmap-title" className="text-lg font-bold">
          🍬 類股熱力圖
        </h2>
        <div className="flex gap-1 rounded-full bg-(--gridline) p-1 text-sm" role="group" aria-label="市場">
          {EXCHANGES.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => {
                if (e.id !== exchange) setLoading(true);
                setExchange(e.id);
                setOpenSector(null);
              }}
              aria-pressed={exchange === e.id}
              className={`rounded-full px-3 py-1 ${exchange === e.id ? "bg-(--surface-2) font-semibold shadow-(--shadow-soft)" : "text-(--text-secondary)"}`}
            >
              {e.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-(--text-muted)">
        方塊大小＝{sizeLabel}、顏色＝{data?.live ? "盤中即時" : "最近一個交易日"}漲跌幅（紅漲綠跌，±5% 以上最深）；類股漲跌幅以昨日市值加權。
        {data?.tradeDate && ` 資料日 ${data.tradeDate}。`}
        {data?.live && " 每 30 秒自動更新。"}
      </p>

      {data && data.quoteCoverage < 80 && (
        <p className="mt-2 rounded-xl bg-(--candy-lemon-soft) px-3 py-2 text-sm">
          這次只取得 {data.quoteCoverage}% 股票的報價（證交所即時報價部分沒回應），類股漲跌幅可能不完整，稍後會自動重抓。
        </p>
      )}

      {sector && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <button type="button" onClick={() => setOpenSector(null)} className="rounded-full border border-(--gridline) px-3 py-1 hover:bg-(--gridline)">
            ← 全部類股
          </button>
          <span className="font-semibold">{sector.name}</span>
          <span className={pctTextClass(sector.changePercent)}>{fmtPct(sector.changePercent)}</span>
          <span className="text-(--text-muted)">
            {sector.count} 檔・漲 {sector.up}／跌 {sector.down}・{sizeLabel} {fmtMoney(sector.size)}
          </span>
        </div>
      )}

      <div ref={boxRef} className="mt-3 w-full">
        {error && <p className="text-sm text-(--price-up)">{error}</p>}
        {loading && !data && <div className="h-80 animate-pulse rounded-2xl bg-(--gridline)" aria-busy="true" aria-label="類股熱力圖載入中" />}
        {data && data.sectors.length === 0 && <p className="text-sm text-(--text-muted)">目前沒有可用的報價資料，請稍後再試。</p>}
        {data && width > 0 && data.sectors.length > 0 &&
          (isList ? (
            sector ? (
              <StockList sector={sector} />
            ) : (
              <SectorList sectors={data.sectors} onOpen={setOpenSector} />
            )
          ) : sector ? (
            <StockTreemap sector={sector} width={width} />
          ) : (
            <SectorTreemap sectors={data.sectors} width={width} onOpen={setOpenSector} />
          ))}
      </div>
    </section>
  );
}

function treemapHeight(width: number): number {
  return Math.round(Math.max(360, Math.min(620, width * 0.56)));
}

function Tile({
  x,
  y,
  w,
  h,
  pct,
  title,
  sub,
  aria,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  pct: number;
  title: string;
  sub: string;
  aria: string;
}) {
  const { bg, fg } = heatColors(pct);
  const showTitle = w > 42 && h > 22;
  const showSub = w > 54 && h > 40;
  const big = w > 150 && h > 80;
  return (
    <span
      className="absolute flex flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-(--surface-1) text-center leading-tight transition-[filter] hover:brightness-110 motion-reduce:transition-none"
      style={{ left: x, top: y, width: w, height: h, background: bg, color: fg }}
      title={aria}
    >
      {showTitle && <span className={`max-w-full truncate px-1 font-semibold ${big ? "text-base" : "text-xs"}`}>{title}</span>}
      {showSub && <span className={`px-1 tabular-nums ${big ? "text-sm" : "text-[11px]"}`}>{sub}</span>}
    </span>
  );
}

function SectorTreemap({ sectors, width, onOpen }: { sectors: HeatmapSector[]; width: number; onOpen: (name: string) => void }) {
  const height = treemapHeight(width);
  const rects = useMemo(() => squarify(sectors.map((s) => ({ value: s.size, item: s })), 0, 0, width, height), [sectors, width, height]);
  return (
    <div className="relative w-full" style={{ height }} role="list" aria-label="類股方塊（點選看組內個股）">
      {rects.map((r) => (
        <button
          key={r.item.name}
          type="button"
          role="listitem"
          onClick={() => onOpen(r.item.name)}
          className="absolute cursor-pointer focus-visible:outline-2 focus-visible:outline-(--accent)"
          style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
          aria-label={`${r.item.name} ${fmtPct(r.item.changePercent)}，${r.item.count} 檔`}
        >
          <Tile x={0} y={0} w={r.w} h={r.h} pct={r.item.changePercent} title={r.item.name} sub={fmtPct(r.item.changePercent)} aria={`${r.item.name} ${fmtPct(r.item.changePercent)}`} />
        </button>
      ))}
    </div>
  );
}

function StockTreemap({ sector, width }: { sector: HeatmapSector; width: number }) {
  const height = treemapHeight(width);
  const rects = useMemo(() => {
    const items: Array<{ value: number; item: { key: string; symbol?: string; name: string; pct: number } }> = sector.stocks.map((s) => ({
      value: s.size,
      item: { key: s.symbol, symbol: s.symbol, name: s.name, pct: s.changePercent },
    }));
    if (sector.others) items.push({ value: sector.others.size, item: { key: "__others", name: `其他 ${sector.others.count} 檔`, pct: sector.others.changePercent } });
    return squarify(items, 0, 0, width, height);
  }, [sector, width, height]);
  return (
    <div className="relative w-full" style={{ height }} role="list" aria-label={`${sector.name} 個股方塊`}>
      {rects.map((r) =>
        r.item.symbol ? (
          <Link
            key={r.item.key}
            href={`/stock/${r.item.symbol}`}
            prefetch={false}
            role="listitem"
            className="absolute focus-visible:outline-2 focus-visible:outline-(--accent)"
            style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
            aria-label={`${r.item.name}（${r.item.symbol}）${fmtPct(r.item.pct)}`}
          >
            <Tile x={0} y={0} w={r.w} h={r.h} pct={r.item.pct} title={r.item.name} sub={fmtPct(r.item.pct)} aria={`${r.item.name} ${r.item.symbol} ${fmtPct(r.item.pct)}`} />
          </Link>
        ) : (
          <span key={r.item.key} role="listitem" className="absolute" style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
            <Tile x={0} y={0} w={r.w} h={r.h} pct={r.item.pct} title={r.item.name} sub={fmtPct(r.item.pct)} aria={r.item.name} />
          </span>
        )
      )}
    </div>
  );
}

function SectorList({ sectors, onOpen }: { sectors: HeatmapSector[]; onOpen: (name: string) => void }) {
  const max = sectors[0]?.size ?? 1;
  return (
    <ul className="space-y-1.5" aria-label="類股（依大小排序，點選看組內個股）">
      {sectors.map((s) => {
        const { bg } = heatColors(s.changePercent);
        return (
          <li key={s.name}>
            <button type="button" onClick={() => onOpen(s.name)} className="flex w-full items-center gap-2 text-left text-sm">
              <span className="w-24 shrink-0 truncate font-medium">{s.name}</span>
              <span className="relative h-7 min-w-0 flex-1 overflow-hidden rounded-full bg-(--gridline)">
                <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(6, (s.size / max) * 100)}%`, background: bg }} />
                {/* 文字不放在色條裡（色條可能很短），固定用主要文字色疊在上面 */}
                <span className={`absolute inset-y-0 left-2 flex items-center text-xs font-bold tabular-nums ${pctTextClass(s.changePercent)}`}>
                  <span className="rounded-full bg-(--surface-1)/80 px-1.5">{fmtPct(s.changePercent)}</span>
                </span>
              </span>
              <span className="w-10 shrink-0 text-right text-xs text-(--text-muted)">{s.count}檔</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function StockList({ sector }: { sector: HeatmapSector }) {
  return (
    <div>
      <ul className="grid grid-cols-2 gap-1.5" aria-label={`${sector.name} 個股`}>
        {sector.stocks.map((s) => {
          const { bg, fg } = heatColors(s.changePercent);
          return (
            <li key={s.symbol}>
              <Link href={`/stock/${s.symbol}`} prefetch={false} className="flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 text-sm" style={{ background: bg, color: fg }}>
                <span className="min-w-0 truncate font-medium">
                  {s.name} <span className="text-xs opacity-80">{s.symbol}</span>
                </span>
                <span className="shrink-0 text-xs font-semibold tabular-nums">{fmtPct(s.changePercent)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {sector.others && (
        <p className="mt-2 text-xs text-(--text-muted)">
          另有 {sector.others.count} 檔較小的股票，合計 {fmtPct(sector.others.changePercent)}
        </p>
      )}
    </div>
  );
}
