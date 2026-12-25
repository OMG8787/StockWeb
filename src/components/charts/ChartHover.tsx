"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { nearestPoint, placeTooltip } from "@/lib/chartHover";

/**
 * 全站自繪圖表共用的「滑過看數據」：滑鼠移動／手指點或拖／鍵盤左右鍵，找最近的資料點，
 * 畫垂直參考線與各系列圓點，並顯示小框（樣式同 K 線圖 StockChart 的十字線提示）。
 * 做法是把 HTML 疊在 SVG 上（位置用百分比），不改圖本身、不佔版面；所以包住任何 viewBox 的 SVG 都能用。
 */
export interface HoverRow {
  name: string;
  value: ReactNode;
  color?: string;
  /** 在圖上畫圓點的位置（viewBox 座標）；省略就不畫 */
  y?: number;
}
export interface HoverPoint {
  /** 穩定的識別（資料點集合會變動時，選中的點才不會跳掉） */
  key: string;
  x: number;
  /** 散點圖用 */
  y?: number;
  title: string;
  rows: HoverRow[];
  note?: string;
}

/** 散點圖：游標離點超過這個螢幕像素就不算指到 */
const SCATTER_RADIUS_PX = 24;

/** 小框看得到的左右範圍（相對圖表）：扣掉畫面邊緣與可捲動外框裁掉的部分 */
function visibleRange(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  let left = 0;
  let right = document.documentElement.clientWidth;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (getComputedStyle(p).overflowX === "visible") continue;
    const r = p.getBoundingClientRect();
    left = Math.max(left, r.left);
    right = Math.min(right, r.right);
  }
  return { minX: Math.max(0, left - rect.left), maxX: Math.min(rect.width, right - rect.left) };
}

export default function ChartHover({
  width,
  height,
  points,
  children,
  label,
  mode = "x",
  top = 0,
  bottom = height,
  hitLeft = 0,
  touchAction = "pan-y",
  className = "",
  onActive,
  onLeave,
}: {
  /** SVG viewBox 的寬高 */
  width: number;
  height: number;
  points: HoverPoint[];
  children: ReactNode;
  /** 給螢幕閱讀器的名稱 */
  label: string;
  mode?: "x" | "xy";
  /** 垂直參考線的上下端（viewBox 座標） */
  top?: number;
  bottom?: number;
  /** 游標在這個 x（viewBox 座標）左邊不顯示（例如左側是文字欄） */
  hitLeft?: number;
  /** 觸控時保留給瀏覽器捲動的方向 */
  touchAction?: "pan-y" | "pan-x pan-y";
  /** 外框要跟 SVG 同寬高：SVG 有最小寬度、置中或最大寬度時，寫在這裡 */
  className?: string;
  onActive?: (key: string | null) => void;
  onLeave?: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  // cursor 是像素座標；鍵盤操作時沒有游標，小框跟著資料點走
  const [state, setState] = useState<{ key: string; cursor: { x: number; y: number } | null } | null>(null);
  const index = state ? points.findIndex((p) => p.key === state.key) : -1;
  const active = index >= 0 ? points[index] : null;

  function select(next: typeof state) {
    setState(next);
    onActive?.(next?.key ?? null);
  }
  function leave() {
    select(null);
    onLeave?.();
  }

  function pick(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cursor = { x: e.clientX - r.left, y: e.clientY - r.top };
    if ((cursor.x / r.width) * width < hitLeft) return select(null);
    const scaled = points.map((p) => ({ x: (p.x / width) * r.width, y: ((p.y ?? 0) / height) * r.height }));
    const i = nearestPoint(scaled, cursor, mode, mode === "xy" ? SCATTER_RADIUS_PX : Infinity);
    select(i < 0 ? null : { key: points[i].key, cursor });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") return leave();
    const last = points.length - 1;
    if (last < 0) return;
    let next: number;
    if (e.key === "ArrowLeft") next = index < 0 ? last : Math.max(0, index - 1);
    else if (e.key === "ArrowRight") next = index < 0 ? 0 : Math.min(last, index + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    else return;
    e.preventDefault();
    select({ key: points[next].key, cursor: null });
  }

  // 手指點過後小框會停著，點圖表以外的地方才收掉
  const open = state != null;
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (boxRef.current?.contains(e.target as Node)) return;
      setState(null);
      onActive?.(null);
      onLeave?.();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, onActive, onLeave]);

  // 量到小框實際大小後才能決定位置；直接改 style，不多觸發一次 render
  useLayoutEffect(() => {
    const box = boxRef.current;
    const tip = tipRef.current;
    if (!box || !tip || !active) return;
    const r = box.getBoundingClientRect();
    const anchor = state?.cursor ?? {
      x: (active.x / width) * r.width,
      y: ((active.y ?? active.rows.find((row) => row.y != null)?.y ?? height / 2) / height) * r.height,
    };
    const range = visibleRange(box);
    // 窄圖（手機）上小框不可比圖寬，長說明讓它換行
    if (range.maxX - range.minX > 160) tip.style.maxWidth = `min(16rem, ${range.maxX - range.minX}px)`;
    const pos = placeTooltip(anchor, { w: tip.offsetWidth, h: tip.offsetHeight }, { h: r.height, ...range });
    tip.style.left = `${pos.left}px`;
    tip.style.top = `${pos.top}px`;
    tip.style.visibility = "visible";
  });

  const pctX = (v: number) => `${(v / width) * 100}%`;
  const pctY = (v: number) => `${(v / height) * 100}%`;
  return (
    <div
      ref={boxRef}
      tabIndex={0}
      role="group"
      aria-label={`${label}（可用左右鍵查看各點數值）`}
      className={`relative outline-none focus-visible:ring-2 focus-visible:ring-(--accent) ${className}`}
      style={{ touchAction }}
      data-no-gloss
      onPointerMove={pick}
      onPointerDown={pick}
      // 觸控點一下之後瀏覽器會馬上送出 pointerleave：只有滑鼠移出才清掉
      onPointerLeave={(e) => e.pointerType === "mouse" && leave()}
      onKeyDown={onKeyDown}
      onBlur={leave}
    >
      {children}
      {active && (
        <>
          {mode === "x" && (
            <div aria-hidden className="pointer-events-none absolute w-px bg-(--text-muted)" style={{ left: pctX(active.x), top: pctY(top), height: pctY(bottom - top) }} />
          )}
          {(mode === "xy" ? [{ color: active.rows[0]?.color, y: active.y }] : active.rows).map((row, i) =>
            row.y == null ? null : (
              <span
                key={i}
                aria-hidden
                className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-(--surface-1) ${mode === "xy" ? "h-3.5 w-3.5" : "h-2.5 w-2.5"}`}
                style={{ left: pctX(active.x), top: pctY(row.y), background: row.color ?? "var(--accent)" }}
              />
            ),
          )}
          <div
            ref={tipRef}
            role="status"
            className="pointer-events-none invisible absolute left-0 top-0 z-20 w-max max-w-64 rounded-md border border-(--gridline) bg-(--surface-2) px-3 py-2 text-left text-xs font-normal text-(--text-primary) shadow-lg"
          >
            <div className="mb-0.5 font-medium tabular-nums">{active.title}</div>
            {active.rows.map((row, i) => (
              <div key={i} className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-1.5 text-(--text-secondary)">
                  {row.color && <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: row.color }} />}
                  {row.name}
                </span>
                <span className="whitespace-nowrap tabular-nums">{row.value}</span>
              </div>
            ))}
            {active.note && <div className="mt-0.5 text-(--text-muted)">{active.note}</div>}
          </div>
        </>
      )}
    </div>
  );
}
