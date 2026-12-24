"use client";

import { useState } from "react";
import PctLineChart from "@/components/charts/PctLineChart";
import type { getGlobalSeries, GlobalItem } from "@/lib/global/markets";
import { Chips, LoadState, Panel, useJson } from "./shared";

const RANGES = [
  { id: "1m", label: "1 個月" },
  { id: "3m", label: "3 個月" },
  { id: "6m", label: "6 個月" },
  { id: "1y", label: "1 年" },
] as const;
const SLOTS = 6;

/** 走勢疊圖：最多 6 條，都從區間第一天算起的漲跌幅；每個市場選進來後顏色固定，移除別條也不會換色。 */
export default function OverlayPanel({ items, options, defaultKeys }: { items: GlobalItem[]; options: GlobalItem[]; defaultKeys: string[] }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("3m");
  const [slots, setSlots] = useState<Array<string | null>>(() => Array.from({ length: SLOTS }, (_, i) => defaultKeys[i] ?? null));
  const keys = slots.filter((k): k is string => !!k);
  const nameOf = (k: string) => items.find((i) => i.key === k)?.name ?? k;
  const color = (k: string) => `var(--series-${slots.indexOf(k) + 1})`;
  const toggle = (k: string) =>
    setSlots((s) => {
      if (s.includes(k)) return keys.length > 1 ? s.map((x) => (x === k ? null : x)) : s;
      const free = s.indexOf(null);
      return free < 0 ? s : s.map((x, i) => (i === free ? k : x));
    });
  return (
    <Panel title="走勢疊圖" note={`點名稱加入或移除，最多 ${SLOTS} 條。都從區間第一天算起；殖利率看的是百分點變化。`}>
      <Chips options={RANGES} value={range} onChange={setRange} label="區間" />
      <div className="my-3 flex flex-wrap gap-1.5" role="group" aria-label="選擇市場">
        {options.map((o) => {
          const on = slots.includes(o.key);
          return (
            <button
              key={o.key}
              type="button"
              aria-pressed={on}
              disabled={!on && keys.length >= SLOTS}
              onClick={() => toggle(o.key)}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 ring-(--gridline) disabled:opacity-40 ${on ? "bg-(--accent-soft) font-semibold" : "text-(--text-secondary) hover:bg-(--gridline)"}`}
            >
              {on && <span className="h-2 w-2 rounded-full" style={{ background: color(o.key) }} aria-hidden />}
              {o.name}
            </button>
          );
        })}
      </div>
      <Chart url={`/api/global/series?range=${range}&keys=${[...keys].sort().join(",")}`} order={keys} color={color} nameOf={nameOf} />
    </Panel>
  );
}

function Chart({ url, order, color, nameOf }: { url: string; order: string[]; color: (k: string) => string; nameOf: (k: string) => string }) {
  const { data, error, retry } = useJson<Awaited<ReturnType<typeof getGlobalSeries>>>(url);
  if (!data) return <LoadState error={error} retry={retry} />;
  const series = order.flatMap((k) => {
    const s = data.series.find((x) => x.key === k);
    return s ? [{ key: s.name, color: color(k), values: s.values, bold: true, ...(s.isRate ? { unit: "百分點" } : {}) }] : [];
  });
  return (
    <>
      <PctLineChart series={series} xLabels={data.dates} ariaLabel={`${order.map(nameOf).join("、")}走勢比較`} />
      {data.missing.length > 0 && <p className="mt-1 text-xs text-(--text-muted)">暫時抓不到：{data.missing.map(nameOf).join("、")}</p>}
    </>
  );
}
