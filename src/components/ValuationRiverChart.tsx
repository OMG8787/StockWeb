"use client";

import { useEffect, useRef, useState } from "react";
import ChartHover from "@/components/charts/ChartHover";
import type { River } from "@/lib/valuation/river";

interface Props {
  per: River;
  yld: River;
  asOf: string;
}

/** 量到容器寬度前（伺服器端）先用的寬度；之後依實際像素寬重畫，手機上座標文字才不會被縮到看不清。 */
const DEFAULT_W = 640;
const H = 260;
const PAD = { l: 44, r: 8, t: 10, b: 22 };

/** 5 個色帶用同一個強調色的不同透明度（由便宜到昂貴漸深），深淺色模式都看得清楚。 */
const BAND_OPACITY = [0.1, 0.18, 0.26, 0.34, 0.42];

export default function ValuationRiverChart({ per, yld, asOf }: Props) {
  const [kind, setKind] = useState<"per" | "yield">(per.lines.length > 0 ? "per" : "yield");
  const river = kind === "per" ? per : yld;
  const pts = river.points;
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(DEFAULT_W);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.width);
      if (next > 0) setW(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const unit = kind === "per" ? "倍" : "%";

  const content = (() => {
    if (pts.length < 2 || river.lines.length === 0) {
      return <p className="rounded-xl bg-(--page-plane) px-3 py-6 text-center text-sm text-(--text-muted)">{kind === "per" ? "本益比" : "殖利率"}資料不足（虧損或沒有配息），無法畫河流圖。</p>;
    }
    const closes = pts.map((p) => p.close);
    const lo = Math.min(...closes) * 0.75;
    const hi = Math.max(...closes) * 1.25;
    const t0 = Date.parse(pts[0].date);
    const t1 = Date.parse(pts[pts.length - 1].date);
    const x = (d: string) => PAD.l + ((Date.parse(d) - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r);
    const y = (v: number) => PAD.t + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
    const nLines = river.lines.length;
    const bands = [];
    for (let k = 0; k < nLines - 1; k++) {
      const top = pts.map((p) => `${x(p.date).toFixed(1)},${y(p.bands[k + 1]).toFixed(1)}`);
      const bottom = [...pts].reverse().map((p) => `${x(p.date).toFixed(1)},${y(p.bands[k]).toFixed(1)}`);
      bands.push(<polygon key={k} points={[...top, ...bottom].join(" ")} fill="var(--accent)" fillOpacity={BAND_OPACITY[k]} />);
    }
    const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
    const years = Array.from(new Set(pts.map((p) => p.date.slice(0, 4))));
    const hoverPoints = pts.map((p) => ({
      key: p.date,
      x: x(p.date),
      title: p.date,
      rows: [
        { name: "股價（收盤）", color: "var(--text-primary)", value: `${p.close.toLocaleString("zh-TW", { maximumFractionDigits: 2 })} 元`, y: y(p.close) },
        // 由高到低列出，跟圖上色帶的上下順序一致
        ...river.lines.map((l, k) => ({ name: l.label, value: `${p.bands[k].toFixed(1)} 元`, price: p.bands[k] })).sort((a, b) => b.price - a.price),
      ],
    }));
    return (
      <ChartHover width={W} height={H} points={hoverPoints} label={`${kind === "per" ? "本益比" : "殖利率"}河流圖`} top={PAD.t} bottom={H - PAD.b}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`${kind === "per" ? "本益比" : "殖利率"}河流圖`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--gridline)" strokeWidth={1} />
            <text x={PAD.l - 4} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--text-muted)">
              {t.toFixed(0)}
            </text>
          </g>
        ))}
        {bands}
        {river.lines.map((_, k) => (
          <polyline key={k} points={pts.map((p) => `${x(p.date).toFixed(1)},${y(p.bands[k]).toFixed(1)}`).join(" ")} fill="none" stroke="var(--accent)" strokeOpacity={0.55} strokeWidth={0.8} />
        ))}
        <polyline points={pts.map((p) => `${x(p.date).toFixed(1)},${y(p.close).toFixed(1)}`).join(" ")} fill="none" stroke="var(--text-primary)" strokeWidth={1.8} strokeLinejoin="round" />
        {years.map((yr) => {
          const first = pts.find((p) => p.date.startsWith(yr))!;
          return (
            <text key={yr} x={x(first.date)} y={H - 6} fontSize={10} fill="var(--text-muted)">
              {yr}
            </text>
          );
        })}
      </svg>
      </ChartHover>
    );
  })();

  const last = pts[pts.length - 1];
  return (
    <div className="space-y-3">
      <div className="flex gap-2" role="tablist" aria-label="河流圖種類">
        {(["per", "yield"] as const).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={kind === k}
            onClick={() => setKind(k)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              kind === k ? "border-(--accent) bg-(--accent-soft) text-(--text-primary)" : "border-(--gridline) text-(--text-secondary) hover:border-(--accent)"
            }`}
          >
            {k === "per" ? "本益比河流" : "殖利率河流"}
          </button>
        ))}
      </div>
      <div ref={boxRef} className="min-w-0">{content}</div>
      {last && river.lines.length > 0 && (
        <ul className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs text-(--text-secondary) sm:grid-cols-2">
          {river.lines.map((l, k) => (
            <li key={k} className="flex justify-between gap-2 border-b border-(--gridline) py-0.5">
              <span className="min-w-0 break-words">{l.label}</span>
              <span className="shrink-0 tabular-nums">{last.bands[k].toFixed(1)} 元</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-(--text-muted)">
        粗線＝每月月底收盤價；由淺到深的色帶＝若市場給{kind === "per" ? "歷史最低到最高本益比" : "歷史最高到最低殖利率"}（單位{unit}）時的股價區間，下方清單是 {last?.date.slice(0, 7) ?? asOf.slice(0, 7)} 各線價位。
        帶由近 5 年逐日{kind === "per" ? "本益比" : "殖利率"}的最{kind === "per" ? "低" : "高"}、20／40／60／80 百分位、最{kind === "per" ? "高" : "低"}值推算。超出圖框的帶貼齊上下緣顯示。
      </p>
    </div>
  );
}
