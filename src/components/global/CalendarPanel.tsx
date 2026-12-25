"use client";

import type { CalendarItem } from "@/lib/global/calendar";
import { LoadState, Panel, useJson } from "./shared";

interface Data { today: string; items: CalendarItem[]; missing: string[]; unavailable: string[] }

const weekday = (d: string) => "日一二三四五六"[new Date(`${d}T00:00:00Z`).getUTCDay()];

export default function CalendarPanel() {
  const { data, error, retry } = useJson<Data>("/api/global/calendar");
  if (!data) return <LoadState error={error} retry={retry} height="h-96" />;
  const upcoming = data.items.filter((i) => i.status === "未公布");
  const past = data.items.filter((i) => i.status !== "未公布").reverse();
  return (
    <div className="space-y-4">
      <Panel title="接下來 5 週" note="時間是台北時間。重要數據公布前後價格波動常變大。">
        <List items={upcoming} today={data.today} empty="目前沒有排定的重要數據" />
        {data.missing.length > 0 && <p className="mt-2 text-xs text-(--text-muted)">數字暫時抓不到：{data.missing.join("、")}</p>}
      </Panel>
      <Panel title="最近 2 週已公布" note="沒有免費的市場預期值，所以「結果」是跟前一期比，不是跟預期比。">
        <List items={past} today={data.today} empty="最近兩週沒有重要數據" />
      </Panel>
    </div>
  );
}

function List({ items, today, empty }: { items: CalendarItem[]; today: string; empty: string }) {
  if (!items.length) return <p className="text-sm text-(--text-muted)">{empty}</p>;
  return (
    <ul className="divide-y divide-(--gridline)">
      {items.map((i) => (
        <li key={`${i.date}-${i.title}`} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:gap-4">
          <span className="w-40 shrink-0 text-[13px] tabular-nums text-(--text-secondary)">
            {i.date === today ? "今天" : i.date.slice(5).replace("-", "/")}（{weekday(i.date)}）{i.time ?? "時間不固定"}
          </span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold">
              {i.title}
              {i.importance === 3 && <span className="ml-1.5 rounded-full bg-(--candy-lemon-soft) px-2 py-0.5 text-xs font-medium">重要</span>}
              {i.status === "等待更新" && <span className={`ml-1.5 text-xs font-normal ${i.waitNote?.delayed ? "text-amber-600" : "text-(--text-muted)"}`}>{i.waitNote?.text ?? "已到公布時間，資料來源還沒更新"}</span>}
            </p>
            {i.status === "已公布" && i.values.length === 0 && <p className="text-[13px] text-(--text-muted)">這項數字目前沒有可用的免費來源</p>}
            {i.status !== "等待更新" && i.values.map((v) => (
              <p key={v.name} className="text-[13px] text-(--text-secondary)">
                {v.name}：{v.actual ? `實際 ${v.actual}，前值 ${v.prev ?? "—"}` : v.prev ? `目前 ${v.prev}` : "這次的數字已被更新的一期取代，請看「總經」分頁"}
                {v.surprise && `。${v.surprise}`}
              </p>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}
