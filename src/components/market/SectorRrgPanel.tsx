"use client";

import { useEffect, useMemo, useState } from "react";
import type { SectorRrg, SectorRrgItem } from "@/lib/data/sectorIndices";
import ChartHover from "@/components/charts/ChartHover";
import { RRG_QUADRANT_LABEL, rrgQuadrant, type RrgQuadrant } from "@/lib/market/rrg";
import { fmtPct, pctTextClass } from "./marketFormat";

const QUADRANT_STYLE: Record<RrgQuadrant, { fill: string; dot: string; hint: string }> = {
  leading: { fill: "var(--candy-mint-soft)", dot: "var(--candy-mint)", hint: "相對大盤強、且還在變強" },
  weakening: { fill: "var(--candy-lemon-soft)", dot: "var(--candy-peach)", hint: "相對大盤強、但動能轉弱" },
  lagging: { fill: "var(--candy-pink-soft)", dot: "var(--candy-pink)", hint: "相對大盤弱、且還在變弱" },
  improving: { fill: "var(--candy-sky-soft)", dot: "var(--candy-sky)", hint: "相對大盤弱、但動能轉強" },
};
const ORDER: RrgQuadrant[] = ["leading", "weakening", "improving", "lagging"];

/** 未點選時每個類股只畫最近幾點尾跡 */
const SHORT_TAIL = 2;
const W = 640;
const H = 520;
const PAD = 36;

export default function SectorRrgPanel() {
  const [data, setData] = useState<SectorRrg | null>(null);
  const [error, setError] = useState("");
  // picked＝點下方名稱固定標示；hovered＝游標／手指指到的類股（優先）
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const focus = hovered ?? picked;

  useEffect(() => {
    fetch("/api/market/sector-rrg")
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
        setData(json as SectorRrg);
      })
      .catch((e: Error) => setError(e.message || "取得類股輪動圖失敗"));
  }, []);

  const domain = useMemo(() => {
    let span = 2;
    for (const it of data?.items ?? []) for (const p of it.tail) span = Math.max(span, Math.abs(p.ratio - 100), Math.abs(p.momentum - 100));
    span = Math.ceil(span * 1.1 * 2) / 2;
    return { min: 100 - span, max: 100 + span };
  }, [data]);

  const sx = (v: number) => PAD + ((v - domain.min) / (domain.max - domain.min)) * (W - PAD * 2);
  const sy = (v: number) => H - PAD - ((v - domain.min) / (domain.max - domain.min)) * (H - PAD * 2);

  const grouped = useMemo(() => {
    const g: Record<RrgQuadrant, SectorRrgItem[]> = { leading: [], weakening: [], lagging: [], improving: [] };
    for (const it of data?.items ?? []) g[it.quadrant].push(it);
    for (const q of ORDER) g[q].sort((a, b) => b.tail[b.tail.length - 1].ratio - a.tail[a.tail.length - 1].ratio);
    return g;
  }, [data]);

  const cx = sx(100);
  const cy = sy(100);
  // 平常只畫最近 SHORT_TAIL 點的淡尾跡，避免 30 多條線糊在一起；指到（或點選）某類股才畫完整 6 週尾跡
  const tailOf = (it: SectorRrgItem) => (focus === it.name ? it.tail : it.tail.slice(-SHORT_TAIL));
  const hoverPoints = (data?.items ?? []).flatMap((it) =>
    tailOf(it).map((p) => ({
      key: `${it.name}|${p.date}`,
      x: sx(p.ratio),
      y: sy(p.momentum),
      title: p.date,
      rows: [
        { name: "類股", color: QUADRANT_STYLE[it.quadrant].dot, value: it.name },
        { name: "RS-Ratio", value: p.ratio.toFixed(2) },
        { name: "RS-Momentum", value: p.momentum.toFixed(2) },
        { name: "象限", value: RRG_QUADRANT_LABEL[rrgQuadrant(p)] },
      ],
    })),
  );

  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 shadow-(--shadow-soft) sm:p-5" aria-labelledby="rrg-title">
      <h2 id="rrg-title" className="text-lg font-bold">
        🔄 類股輪動（RRG 相對輪動圖）
      </h2>
      <p className="mt-1 text-xs text-(--text-muted)">
        上市類股對加權指數的相對強度（橫軸 RS-Ratio）與相對動能（縱軸 RS-Momentum），週資料、點類股可看最近 6 週尾跡；類股常依「改善 → 領先 → 轉弱 → 落後」順時針輪動。
        {data?.asOf && ` 最新一週：${data.asOf}。`}
      </p>
      {error && <p className="mt-3 text-sm text-(--price-up)">{error}</p>}
      {!data && !error && <div className="mt-3 h-80 animate-pulse rounded-2xl bg-(--gridline)" aria-busy="true" aria-label="類股輪動圖載入中" />}
      {data?.partial && (
        <p className="mt-3 rounded-xl bg-(--candy-lemon-soft) px-3 py-2 text-sm">
          歷史資料補齊中（已取得 {data.loadedWeeks}／{data.neededWeeks} 週），{data.items.length === 0 ? "暫時畫不出來，" : "結果可能還不完整，"}請稍後重新整理。
        </p>
      )}
      {data && data.items.length > 0 && (
        <>
          <ChartHover
            width={W}
            height={H}
            points={hoverPoints}
            label="類股相對輪動圖"
            mode="xy"
            className="mx-auto mt-3 max-w-3xl"
            // 游標移到空白處時保留目前類股的完整尾跡，才滑得到較早的點；移出圖表才收起
            onActive={(k) => k && setHovered(k.split("|")[0])}
            onLeave={() => setHovered(null)}
          >
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full select-none" role="img" aria-label="類股相對輪動圖">
            <rect x={cx} y={PAD} width={W - PAD - cx} height={cy - PAD} fill={QUADRANT_STYLE.leading.fill} rx="10" />
            <rect x={cx} y={cy} width={W - PAD - cx} height={H - PAD - cy} fill={QUADRANT_STYLE.weakening.fill} rx="10" />
            <rect x={PAD} y={cy} width={cx - PAD} height={H - PAD - cy} fill={QUADRANT_STYLE.lagging.fill} rx="10" />
            <rect x={PAD} y={PAD} width={cx - PAD} height={cy - PAD} fill={QUADRANT_STYLE.improving.fill} rx="10" />
            <line x1={cx} x2={cx} y1={PAD} y2={H - PAD} stroke="var(--baseline)" />
            <line x1={PAD} x2={W - PAD} y1={cy} y2={cy} stroke="var(--baseline)" />
            <g fontSize="13" fontWeight="700" fill="var(--text-secondary)">
              <text x={W - PAD - 8} y={PAD + 18} textAnchor="end">領先</text>
              <text x={W - PAD - 8} y={H - PAD - 8} textAnchor="end">轉弱</text>
              <text x={PAD + 8} y={H - PAD - 8}>落後</text>
              <text x={PAD + 8} y={PAD + 18}>改善</text>
            </g>
            <g fontSize="11" fill="var(--text-muted)">
              <text x={W / 2} y={H - 8} textAnchor="middle">RS-Ratio（相對強度）→</text>
              <text x={12} y={H / 2} textAnchor="middle" transform={`rotate(-90 12 ${H / 2})`}>RS-Momentum（相對動能）→</text>
            </g>
            {data.items.map((it) => {
              const dim = focus != null && focus !== it.name;
              const tail = tailOf(it);
              const head = it.tail[it.tail.length - 1];
              const color = QUADRANT_STYLE[it.quadrant].dot;
              return (
                <g key={it.name} opacity={dim ? 0.15 : 1} style={{ cursor: "pointer" }}>
                  <polyline points={tail.map((p) => `${sx(p.ratio)},${sy(p.momentum)}`).join(" ")} fill="none" stroke={color} strokeWidth={focus === it.name ? 2.5 : 1.5} strokeLinejoin="round" opacity={focus === it.name ? 0.9 : 0.45} />
                  {tail.slice(0, -1).map((p) => (
                    <circle key={p.date} cx={sx(p.ratio)} cy={sy(p.momentum)} r="2.2" fill={color} opacity="0.6" />
                  ))}
                  <circle cx={sx(head.ratio)} cy={sy(head.momentum)} r="5.5" fill={color} stroke="var(--surface-1)" strokeWidth="1.5" />
                  <text x={sx(head.ratio) + 7} y={sy(head.momentum) + 4} fontSize="11" fill="var(--text-primary)">
                    {it.name}
                  </text>
                </g>
              );
            })}
          </svg>
          </ChartHover>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {ORDER.map((q) => (
              <div key={q} className="rounded-xl p-3" style={{ background: QUADRANT_STYLE[q].fill }}>
                <h3 className="text-sm font-bold">
                  {RRG_QUADRANT_LABEL[q]}（{grouped[q].length}）<span className="ml-1 text-xs font-normal text-(--text-secondary)">{QUADRANT_STYLE[q].hint}</span>
                </h3>
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {grouped[q].map((it) => (
                    <li key={it.name}>
                      <button
                        type="button"
                        onClick={() => {
                          setPicked(picked === it.name ? null : it.name);
                          setHovered(null);
                        }}
                        aria-pressed={picked === it.name}
                        className={`rounded-full bg-(--surface-1) px-2.5 py-1 text-xs ${focus === it.name ? "ring-2 ring-(--accent)" : ""}`}
                      >
                        {it.name} <span className={pctTextClass(it.weekChangePercent)}>{fmtPct(it.weekChangePercent, 1)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-(--text-muted)">
            括號內為最近一週類股指數漲跌幅。點類股名稱可在圖上單獨標示。計算方式：{data.method}。輪動位置描述相對強弱，不是買賣建議。
          </p>
        </>
      )}
    </section>
  );
}
