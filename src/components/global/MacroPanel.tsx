"use client";

import ChartHover from "@/components/charts/ChartHover";
import type { GlobalMacroResult, MacroItem } from "@/lib/global/macro";
import { MACRO_GROUPS, type MacroGroup } from "@/lib/global/macroDefs";
import { LoadState, Panel, useJson } from "./shared";

const fmt = (v: number, unit: string) => `${v.toLocaleString("zh-TW", { minimumFractionDigits: unit === "萬人" ? 1 : unit === "%" ? 2 : 1, maximumFractionDigits: 3 })}${unit === "萬人" ? " 萬人" : unit}`;
const period = (d: string, freq: string) => (freq === "每月" ? `${d.slice(0, 7).replace("-", "/")} 月` : d);

/** 前值跟最新一期不相鄰（中間那個月算不出來）時寫明是哪個月，才不會被看成一個月的變化 */
function gapLabel(i: MacroItem): string {
  if (i.frequency !== "每月" || !i.prevDate) return "";
  const n = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  return n(i.date) - n(i.prevDate) > 1 ? `（${period(i.prevDate, i.frequency)}）` : "";
}

function Spark({ item }: { item: MacroItem }) {
  const v = item.history.map((p) => p.value);
  if (v.length < 3) return null;
  const lo = Math.min(...v);
  const span = Math.max(...v) - lo || 1;
  const x = (i: number) => (i / (v.length - 1)) * 118 + 1;
  const y = (value: number) => 29 - ((value - lo) / span) * 26;
  const hoverPoints = item.history.map((p, i) => ({
    key: p.date,
    x: x(i),
    title: period(p.date, item.frequency),
    rows: [{ name: item.name, color: "var(--series-1)", value: fmt(p.value, item.unit), y: y(p.value) }],
    note: `區間最高 ${fmt(Math.max(...v), item.unit)}、最低 ${fmt(lo, item.unit)}`,
  }));
  return (
    <ChartHover width={120} height={32} points={hoverPoints} label={`${item.name}走勢`}>
      <svg viewBox="0 0 120 32" className="block h-8 w-full" preserveAspectRatio="none" role="img" aria-label={`${item.name}走勢，${item.history[0].date} 到 ${item.date}`}>
        <polyline points={v.map((value, i) => `${x(i)},${y(value)}`).join(" ")} fill="none" stroke="var(--series-1)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
    </ChartHover>
  );
}

export default function MacroPanel() {
  const { data, error, retry } = useJson<GlobalMacroResult>("/api/global/macro");
  if (!data) return <LoadState error={error} retry={retry} height="h-96" />;
  return (
    <div className="space-y-4">
      {(Object.keys(MACRO_GROUPS) as MacroGroup[]).map((g) => {
        const items = data.items.filter((i) => i.group === g);
        if (!items.length) return null;
        return (
          <Panel key={g} title={MACRO_GROUPS[g]}>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {items.map((i) => (
                <div key={i.key} className="rounded-xl border border-(--gridline) p-3">
                  <dt className="text-[13px] text-(--text-secondary)">{i.name}</dt>
                  <dd className="mt-1 text-xl font-bold">{fmt(i.value, i.unit)}</dd>
                  <dd className="text-xs text-(--text-muted)">
                    {i.prev == null ? "沒有前值" : `前值${gapLabel(i)} ${fmt(i.prev, i.unit)}`}・{i.group === "rate" && i.frequency !== "每月" ? `資料到 ${i.date}` : period(i.date, i.frequency)}
                  </dd>
                  <dd className="mt-1"><Spark item={i} /></dd>
                  {i.meaning && <dd className="mt-1 text-[13px]">{i.meaning}</dd>}
                  {i.note && <dd className="text-xs text-(--text-muted)">{i.note}</dd>}
                  <dd className="mt-1 text-[11px] text-(--text-muted)">{i.frequency}・{i.source}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        );
      })}
      <p className="text-xs text-(--text-muted)">
        {data.missing.length > 0 && `暫時抓不到：${data.missing.join("、")}${data.reasons.length ? `（${data.reasons.join("；")}）` : ""}。`}沒有提供的項目：{data.unavailable.join("；")}。
      </p>
    </div>
  );
}
