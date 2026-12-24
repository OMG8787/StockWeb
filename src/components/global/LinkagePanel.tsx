"use client";

import type { LinkageResult } from "@/lib/global/linkage";
import { pctTextClass } from "@/components/market/marketFormat";
import { LoadState, Panel, useJson } from "./shared";

const MARK = { 符合: "✓", 相反: "✕", 變動不大: "–" } as const;

export default function LinkagePanel() {
  const { data, error, retry } = useJson<LinkageResult>("/api/global/linkage");
  if (!data) return <LoadState error={error} retry={retry} height="h-96" />;
  return (
    <div className="space-y-4">
      <Panel title="哪個市場動了，其他市場有沒有跟著動" note="用近 1 週的漲跌核對常見的連鎖反應；變動小於平常波動一半時不判斷。依固定規則計算，沒出現就照實寫沒出現。">
        {data.items.length === 0 && <p className="text-sm">這週主要市場的變動都在平常範圍內，沒有明顯的連鎖反應。</p>}
        <ul className="space-y-3">
          {data.items.map((i) => (
            <li key={i.id} className="rounded-xl border border-(--gridline) p-3">
              <p className="text-sm font-bold">{i.title}</p>
              <p className="text-[13px] text-(--text-secondary)">起點：{i.trigger}</p>
              <ul className="mt-2 space-y-1 text-[13px]">
                {i.steps.map((s) => (
                  <li key={s.name}>
                    <span aria-hidden className="mr-1 inline-block w-4 text-center font-bold">{MARK[s.result]}</span>
                    {s.name} <span className={`tabular-nums ${pctTextClass(parseFloat(s.change))}`}>{s.change}</span>
                    <span className="text-(--text-muted)">（照理會{s.expected}，{s.result}；{s.why}）</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm font-semibold">{i.verdict}</p>
              {i.steps.some((s) => s.result === "符合") && (i.good.length > 0 || i.bad.length > 0) && (
                <p className="text-[13px] text-(--text-secondary)">
                  {i.good.length > 0 && `通常有利：${i.good.join("、")}。`}
                  {i.bad.length > 0 && `通常不利：${i.bad.join("、")}。`}
                </p>
              )}
            </li>
          ))}
        </ul>
        {data.quiet.length > 0 && <p className="mt-3 text-xs text-(--text-muted)">這週變動不大、不判斷：{data.quiet.join("、")}</p>}
      </Panel>
      {data.macro.length > 0 && (
        <Panel title="總經數據透露的方向">
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {data.macro.map((m) => <li key={m}>{m}</li>)}
          </ul>
        </Panel>
      )}
    </div>
  );
}
