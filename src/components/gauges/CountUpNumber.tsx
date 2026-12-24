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
  className,
}: {
  value: number;
  /** 動畫結束後顯示的文字；省略時用 value 依 decimals 格式化。 */
  finalText?: string;
  decimals?: number;
  from?: number;
  durationMs?: number;
  className?: string;
}) {
  const format = (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const final = finalText ?? format(value);
  // null＝不在動畫中，顯示 final。
  const [shown, setShown] = useState<string | null>(null);
  const lastValue = useRef<number>(from);

  useEffect(() => {
    const start = lastValue.current;
    lastValue.current = value;
    if (start === value || !Number.isFinite(value)) return;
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
      // 開發模式 StrictMode 會「掛載→清除→再掛載」一次：還原起點，第二次掛載才會照樣跳動。
      if (!done) lastValue.current = start;
      setShown(null);
    };
    // format 只依 decimals，避免每次渲染重啟動畫
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, durationMs, decimals]);

  return (
    <span className={`tabular-nums ${className ?? ""}`}>
      <span className="sr-only">{final}</span>
      <span aria-hidden>{shown ?? final}</span>
    </span>
  );
}
