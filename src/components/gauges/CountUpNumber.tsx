"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 數字跳動：從上一個值（第一次是 from）滑到新值，結束時顯示 finalText（資料層排好的文字，
 * 例如「37,927.16」「13.44%」），保證最後看到的數字跟資料一字不差。
 * 伺服器渲染與「減少動態效果」時直接顯示 finalText，不跳動。
 */
export default function CountUpNumber({
  value,
  finalText,
  decimals = 0,
  from = 0,
  durationMs = 900,
  flash = false,
  className,
}: {
  value: number;
  /** 動畫結束後顯示的文字；省略時用 value 依 decimals 格式化。 */
  finalText?: string;
  decimals?: number;
  from?: number;
  durationMs?: number;
  /** 報價用：數字變大／變小時短暫閃淡紅／淡綠底色（台股紅漲綠跌）。 */
  flash?: boolean;
  className?: string;
}) {
  const format = (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const final = finalText ?? format(value);
  // null＝不在動畫中，顯示 final。
  const [shown, setShown] = useState<string | null>(null);
  const lastValue = useRef<number>(from);
  // n 每次遞增當 key，讓同方向連續更新也會重新播放閃爍動畫。
  const [flashState, setFlashState] = useState<{ dir: "up" | "down"; n: number } | null>(null);

  useEffect(() => {
    const start = lastValue.current;
    lastValue.current = value;
    if (start === value || !Number.isFinite(value)) return;
    let flashRaf = 0;
    if (flash && Number.isFinite(start)) {
      const dir = value > start ? "up" : "down";
      flashRaf = requestAnimationFrame(() => setFlashState((f) => ({ dir, n: (f?.n ?? 0) + 1 })));
    }
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    let done = false;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      if (p >= 1) {
        done = true;
        setShown(null);
        return;
      }
      setShown(format(start + (value - start) * eased));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(flashRaf);
      // 開發模式 StrictMode 會「掛載→清除→再掛載」一次：還原起點，第二次掛載才會照樣跳動。
      if (!done) lastValue.current = start;
      setShown(null);
    };
    // format 只依 decimals，避免每次渲染重啟動畫
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, durationMs, decimals, flash]);

  return (
    <span className={`tabular-nums ${className ?? ""}`}>
      <span className="sr-only">{final}</span>
      <span
        aria-hidden
        key={flashState?.n ?? 0}
        className={flashState ? (flashState.dir === "up" ? "price-flash-up" : "price-flash-down") : undefined}
      >
        {shown ?? final}
      </span>
    </span>
  );
}
