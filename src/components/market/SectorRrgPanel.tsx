"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { RrgExchange, SectorRrg, SectorRrgItem } from "@/lib/data/sectorIndices";
import type { RrgSummary } from "@/lib/market/rrgSummary";
import ChartHover from "@/components/charts/ChartHover";
import { RRG_QUADRANT_LABEL, RRG_QUADRANT_PLAIN, rrgQuadrant, type RrgQuadrant } from "@/lib/market/rrg";
import { RRG_GUIDE } from "@/lib/market/rrgGuide";
import { labelWidth, placeLabels, type LabelPlacement } from "@/lib/market/rrgLabels";
import { fmtPct, pctTextClass } from "./marketFormat";
import { RrgBreakdown, RrgConclusions } from "./SectorRrgSummary";

const QUADRANT_STYLE: Record<RrgQuadrant, { fill: string; dot: string; hint: string }> = {
  leading: { fill: "var(--candy-mint-soft)", dot: "var(--candy-mint)", hint: RRG_QUADRANT_PLAIN.leading },
  weakening: { fill: "var(--candy-lemon-soft)", dot: "var(--candy-peach)", hint: RRG_QUADRANT_PLAIN.weakening },
  lagging: { fill: "var(--candy-pink-soft)", dot: "var(--candy-pink)", hint: RRG_QUADRANT_PLAIN.lagging },
  improving: { fill: "var(--candy-sky-soft)", dot: "var(--candy-sky)", hint: RRG_QUADRANT_PLAIN.improving },
};
const ORDER: RrgQuadrant[] = ["leading", "weakening", "improving", "lagging"];

/** 未點選時每個類股只畫最近幾點尾跡 */
const SHORT_TAIL = 2;
/** 手機用較小的 viewBox，文字才不會跟著整張圖縮到看不清 */
const LAYOUT = {
  wide: { W: 640, H: 520, PAD: 36, FONT: 11, KEY: 3 },
  compact: { W: 360, H: 440, PAD: 22, FONT: 12, KEY: 2 },
};
const COMPACT_QUERY = "(max-width: 639px)";
const subscribeCompact = (cb: () => void) => {
  const m = window.matchMedia(COMPACT_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

const EXCHANGES: Array<{ id: RrgExchange; label: string; bench: string }> = [
  { id: "TWSE", label: "上市", bench: "加權指數" },
  { id: "TPEX", label: "上櫃", bench: "櫃買指數" },
];

type RrgData = SectorRrg & { summary?: RrgSummary };

export default function SectorRrgPanel() {
  const [exchange, setExchange] = useState<RrgExchange>("TWSE");
  // 兩個市場各存一份，切回來不用重抓
  const [loaded, setLoaded] = useState<Partial<Record<RrgExchange, { data?: RrgData; error?: string }>>>({});
  const data = loaded[exchange]?.data ?? null;
  const error = loaded[exchange]?.error ?? "";
  const meta = EXCHANGES.find((e) => e.id === exchange) ?? EXCHANGES[0];
  const compact = useSyncExternalStore(subscribeCompact, () => window.matchMedia(COMPACT_QUERY).matches, () => false);
  const { W, H, PAD, FONT, KEY } = compact ? LAYOUT.compact : LAYOUT.wide;
  // picked＝點下方名稱固定標示；hovered＝游標／手指指到的類股（優先）
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const focus = hovered ?? picked;
  const [showTail, setShowTail] = useState(true);
  /** 從文字結論點類股：在圖上標出並捲到圖 */
  const pickFromText = (name: string) => {
    setPicked(name);
    setHovered(null);
    document.getElementById("rrg-chart")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const fetched = loaded[exchange] != null;
  useEffect(() => {
    if (fetched) return;
    fetch(`/api/market/sector-rrg?exchange=${exchange}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
        setLoaded((s) => ({ ...s, [exchange]: { data: json as RrgData } }));
      })
      .catch((e: Error) => setLoaded((s) => ({ ...s, [exchange]: { error: e.message || "取得類股輪動圖失敗" } })));
  }, [exchange, fetched]);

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
  // 名稱避讓：離中心越遠（越有代表性）越先放；放不下的不標，滑過或點下方名稱時才顯示
  const labels = (() => {
    const head = (it: SectorRrgItem) => it.tail[it.tail.length - 1];
    const far = (it: SectorRrgItem) => Math.hypot(head(it).ratio - 100, head(it).momentum - 100);
    const corner = { w: labelWidth("弱但轉強中", 11) + 14, h: 36 };
    // 只標各象限離中心最遠的幾個重點類股；其他類股的點也要避開
    const key = new Set(ORDER.flatMap((q) => [...grouped[q]].sort((a, b) => far(b) - far(a)).slice(0, KEY).map((it) => it.name)));
    const point = (it: SectorRrgItem) => ({ name: it.name, x: sx(head(it).ratio), y: sy(head(it).momentum) });
    const others = (data?.items ?? []).filter((it) => !key.has(it.name)).map((it) => ({ x: point(it).x - 6, y: point(it).y - 6, w: 12, h: 12 }));
    return placeLabels(
      (data?.items ?? []).filter((it) => key.has(it.name)).sort((a, b) => far(b) - far(a)).map(point),
      FONT,
      { x: PAD, y: PAD, w: W - PAD * 2, h: H - PAD * 2 },
      [...others, ...[PAD, W - PAD - corner.w].flatMap((x) => [PAD, H - PAD - corner.h].map((y) => ({ x, y, ...corner })))],
    );
  })();
  /** 指到的類股一定要有名稱：避讓時放不下就直接貼在點旁邊 */
  const labelOf = (it: SectorRrgItem): LabelPlacement | undefined => {
    const placed = labels.get(it.name);
    if (placed || focus !== it.name) return placed;
    const head = it.tail[it.tail.length - 1];
    const x = sx(head.ratio);
    const right = x + 7 + labelWidth(it.name, FONT) <= W - PAD;
    return { name: it.name, x: right ? x + 7 : x - 7, y: sy(head.momentum) + 4, anchor: right ? "start" : "end", box: { x, y: 0, w: 0, h: 0 }, leader: false };
  };
  // 平常只畫最近 SHORT_TAIL 點的淡尾跡，避免 30 多條線糊在一起；指到（或點選）某類股才畫完整 6 週尾跡
  const tailOf = (it: SectorRrgItem) => (focus === it.name ? it.tail : it.tail.slice(showTail ? -SHORT_TAIL : -1));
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="rrg-title" className="text-lg font-bold">
          🔄 類股輪動（RRG 相對輪動圖）
        </h2>
        <div className="flex gap-1" role="group" aria-label="上市或上櫃">
          {EXCHANGES.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => {
                setExchange(e.id);
                setPicked(null);
                setHovered(null);
              }}
              aria-pressed={exchange === e.id}
              className={`rounded-full px-3 py-1 text-sm ${exchange === e.id ? "bg-(--accent) text-white" : "border border-(--gridline) text-(--text-secondary)"}`}
            >
              {e.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-(--text-muted)">
        {meta.label}類股對{meta.bench}的相對強度（橫軸 RS-Ratio）與相對動能（縱軸 RS-Momentum），週資料。尾跡＝這個類股最近走過的路徑，點類股可看 6 週；類股常依「改善 → 領先 → 轉弱 → 落後」順時針輪動。
        {data?.asOf && ` 最新一週：${data.asOf}。`}
      </p>
      <details className="mt-2 rounded-xl border border-(--gridline) px-3 py-2">
        <summary className="cursor-pointer text-sm font-semibold">❓ 怎麼看這張圖</summary>
        <div className="mt-2 space-y-2 text-sm">
          {RRG_GUIDE.map((s) => (
            <div key={s.title}>
              <p className="font-bold">{s.title}</p>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-(--text-secondary)">
                {s.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
      {error && <p className="mt-3 text-sm text-(--price-up)">{error}</p>}
      {!data && !error && <div className="mt-3 h-80 animate-pulse rounded-2xl bg-(--gridline)" aria-busy="true" aria-label="類股輪動圖載入中" />}
      {data?.partial && (
        <p className="mt-3 rounded-xl bg-(--candy-lemon-soft) px-3 py-2 text-sm">
          歷史資料補齊中（已取得 {data.loadedWeeks}／{data.neededWeeks} 週），{data.items.length === 0 ? "暫時畫不出來，" : "結果可能還不完整，"}請稍後重新整理。
          {data.reason && ` 原因：${data.reason}。`}
        </p>
      )}
      {data && data.items.length > 0 && (
        <>
          {data.summary && <RrgConclusions summary={data.summary} onPick={pickFromText} />}
          <div id="rrg-chart" className="mt-3 flex justify-end">
            <label className="flex items-center gap-1.5 text-xs text-(--text-secondary)">
              <input type="checkbox" checked={showTail} onChange={(e) => setShowTail(e.target.checked)} />
              顯示尾跡
            </label>
          </div>
          <ChartHover
            width={W}
            height={H}
            points={hoverPoints}
            label={`${meta.label}類股相對輪動圖`}
            mode="xy"
            className="mx-auto mt-1 max-w-3xl"
            key={exchange}
            // 游標移到空白處時保留目前類股的完整尾跡，才滑得到較早的點；移出圖表才收起
            onActive={(k) => k && setHovered(k.split("|")[0])}
            onLeave={() => setHovered(null)}
          >
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full select-none" role="img" aria-label={`${meta.label}類股相對輪動圖`}>
            <rect x={cx} y={PAD} width={W - PAD - cx} height={cy - PAD} fill={QUADRANT_STYLE.leading.fill} rx="10" />
            <rect x={cx} y={cy} width={W - PAD - cx} height={H - PAD - cy} fill={QUADRANT_STYLE.weakening.fill} rx="10" />
            <rect x={PAD} y={cy} width={cx - PAD} height={H - PAD - cy} fill={QUADRANT_STYLE.lagging.fill} rx="10" />
            <rect x={PAD} y={PAD} width={cx - PAD} height={cy - PAD} fill={QUADRANT_STYLE.improving.fill} rx="10" />
            <line x1={cx} x2={cx} y1={PAD} y2={H - PAD} stroke="var(--baseline)" />
            <line x1={PAD} x2={W - PAD} y1={cy} y2={cy} stroke="var(--baseline)" />
            {(
              [
                ["leading", W - PAD - 8, PAD + 18, "end"],
                ["weakening", W - PAD - 8, H - PAD - 22, "end"],
                ["lagging", PAD + 8, H - PAD - 22, "start"],
                ["improving", PAD + 8, PAD + 18, "start"],
              ] as const
            ).map(([q, x, y, anchor]) => (
              <text key={q} x={x} y={y} textAnchor={anchor} fontSize="13" fontWeight="700" fill="var(--text-secondary)">
                {RRG_QUADRANT_LABEL[q]}
                <tspan x={x} dy="14" fontSize="11" fontWeight="400">
                  {RRG_QUADRANT_PLAIN[q]}
                </tspan>
              </text>
            ))}
            <g fontSize="11" fill="var(--text-muted)">
              <text x={W / 2} y={H - 8} textAnchor="middle">RS-Ratio 相對強度（相對大盤走強或走弱）→</text>
              <text x={12} y={H / 2} textAnchor="middle" transform={`rotate(-90 12 ${H / 2})`}>RS-Momentum 相對動能（在變強或變弱）→</text>
            </g>
            {data.items.map((it) => {
              const dim = focus != null && focus !== it.name;
              const tail = tailOf(it);
              const head = it.tail[it.tail.length - 1];
              const color = QUADRANT_STYLE[it.quadrant].dot;
              const label = labelOf(it);
              return (
                <g key={it.name} opacity={dim ? 0.15 : 1} style={{ cursor: "pointer" }}>
                  <polyline points={tail.map((p) => `${sx(p.ratio)},${sy(p.momentum)}`).join(" ")} fill="none" stroke={color} strokeWidth={focus === it.name ? 2.5 : 1.5} strokeLinejoin="round" opacity={focus === it.name ? 0.9 : 0.45} />
                  {tail.slice(0, -1).map((p) => (
                    <circle key={p.date} cx={sx(p.ratio)} cy={sy(p.momentum)} r="2.2" fill={color} opacity="0.6" />
                  ))}
                  {label?.leader && (
                    <line x1={sx(head.ratio)} y1={sy(head.momentum)} x2={label.box.x + label.box.w / 2} y2={label.box.y + label.box.h / 2} stroke={color} strokeWidth="0.8" />
                  )}
                  <circle cx={sx(head.ratio)} cy={sy(head.momentum)} r="5.5" fill={color} stroke="var(--surface-1)" strokeWidth="1.5" />
                  {label && (
                    <text x={label.x} y={label.y} textAnchor={label.anchor} fontSize={FONT} fill="var(--text-primary)" stroke="var(--surface-1)" strokeWidth="3" paintOrder="stroke">
                      {it.name}
                    </text>
                  )}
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
            類股名稱旁的百分比為最近一週類股指數漲跌幅。圖上只標各區最突出的幾個類股（避免重疊），其餘把游標移到點上、或點下方名稱查看。計算方式：{data.method}。輪動位置描述相對強弱，不是買賣建議。
          </p>
          {data.summary && <RrgBreakdown summary={data.summary} onPick={pickFromText} />}
        </>
      )}
    </section>
  );
}
