"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { CalendarItem, EventCalendar } from "@/lib/data/events";
import type { TwBoard } from "@/lib/data/events/types";
import { disposalLabel } from "@/lib/data/events/risk";

type BoardFilter = "all" | TwBoard;

const FILTERS: Array<[BoardFilter, string]> = [
  ["all", "全部"],
  ["TWSE", "上市"],
  ["TPEx", "上櫃"],
];

const TYPE_LABEL: Record<CalendarItem["type"], { text: string; cls: string }> = {
  disposalStart: { text: "處置開始", cls: "bg-red-500/15 text-red-500" },
  disposalEnd: { text: "處置結束", cls: "bg-red-500/10 text-red-500" },
  exDividend: { text: "除權息", cls: "bg-(--candy-mint-soft) text-emerald-700" },
  conference: { text: "法說會", cls: "bg-(--candy-sky-soft) text-sky-700" },
  financialReport: { text: "財報期限", cls: "bg-(--candy-lilac-soft) text-violet-700" },
  monthlyRevenue: { text: "月營收期限", cls: "bg-(--candy-lemon-soft) text-amber-700" },
};

const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];

function dayHeading(iso: string, today: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAY[d.getUTCDay()]}）`;
  return iso === today ? `${md} 今天` : md;
}

function StockLink({ symbol, name }: { symbol?: string; name?: string }) {
  if (!symbol) return null;
  return (
    <Link href={`/stock/${symbol}?market=TW`} prefetch={false} className="font-medium hover:text-(--accent)">
      {name} <span className="text-xs tabular-nums text-(--text-muted)">{symbol}</span>
    </Link>
  );
}

/** 手機版：同一天同一類超過這個筆數就先收合（桌機全部顯示） */
const MOBILE_FOLD = 3;

function DayEvents({ items }: { items: CalendarItem[] }) {
  const [open, setOpen] = useState<CalendarItem["type"][]>([]);
  const groups = new Map<CalendarItem["type"], CalendarItem[]>();
  for (const it of items) groups.set(it.type, [...(groups.get(it.type) ?? []), it]);
  return (
    <ul className="space-y-1 text-sm">
      {[...groups].flatMap(([type, list]) => {
        const fold = list.length > MOBILE_FOLD;
        const shown = open.includes(type);
        const rows = list.map((it, i) => (
          <li key={`${type}:${i}`} className={`min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 ${fold && !shown ? "hidden sm:flex" : "flex"}`}>
            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${TYPE_LABEL[type].cls}`}>{TYPE_LABEL[type].text}</span>
            <StockLink symbol={it.symbol} name={it.name} />
            <span className="min-w-0 break-words text-(--text-secondary)">{it.text}</span>
          </li>
        ));
        if (!fold) return rows;
        return [
          <li key={`${type}:toggle`} className="sm:hidden">
            <button type="button" onClick={() => setOpen(shown ? open.filter((t) => t !== type) : [...open, type])} aria-expanded={shown} className="flex w-full items-center gap-2 py-1 text-left">
              <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${TYPE_LABEL[type].cls}`}>{TYPE_LABEL[type].text}</span>
              <span className="text-(--accent)">
                {list.length} 筆（{shown ? "收合" : "展開"}）
              </span>
            </button>
          </li>,
          ...rows,
        ];
      })}
    </ul>
  );
}

export default function CalendarClient({ data }: { data: EventCalendar }) {
  const [board, setBoard] = useState<BoardFilter>("all");
  const [allDisposals, setAllDisposals] = useState(false);
  const keep = <T extends { board?: TwBoard }>(x: T) => board === "all" || !x.board || x.board === board;
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const it of data.items) {
      if (!(board === "all" || !it.board || it.board === board)) continue;
      map.set(it.date, [...(map.get(it.date) ?? []), it]);
    }
    return [...map.entries()];
  }, [data.items, board]);
  const disposals = data.disposals.filter(keep);
  const attention = data.attention.filter(keep);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="市場篩選">
        {FILTERS.map(([v, label]) => (
          <button
            key={v}
            type="button"
            onClick={() => setBoard(v)}
            aria-pressed={board === v}
            className={`rounded-full px-3 py-1 text-sm transition-colors motion-reduce:transition-none ${
              board === v ? "bg-(--accent) text-white" : "border border-(--gridline) bg-(--surface-1) text-(--text-secondary)"
            }`}
          >
            {label}
          </button>
        ))}
        {data.partial && <span className="text-xs text-(--text-muted)">（部分資料來源暫時取不到，清單可能不完整）</span>}
      </div>

      <section className="rounded-2xl border border-red-500/30 bg-(--surface-1) p-4">
        <h2 className="mb-2 font-semibold text-red-500">⚠ 處置股（{disposals.length}）</h2>
        {disposals.length === 0 ? (
          <p className="text-sm text-(--text-muted)">目前沒有生效中的處置股。</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {disposals.map((d, i) => (
              <li key={`${d.board}:${d.symbol}`} className={`min-w-0 ${i >= MOBILE_FOLD && !allDisposals ? "hidden sm:list-item" : ""}`}>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <StockLink symbol={d.symbol} name={d.name} />
                  <span className="rounded-full bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-500">{disposalLabel(d, data.today)}</span>
                  <span className="text-xs text-(--text-muted)">{d.board === "TWSE" ? "上市" : "上櫃"}</span>
                </div>
                <p className="break-words text-xs text-(--text-secondary)">{d.measuresText}</p>
              </li>
            ))}
          </ul>
        )}
        {disposals.length > MOBILE_FOLD && (
          <button type="button" onClick={() => setAllDisposals(!allDisposals)} aria-expanded={allDisposals} className="mt-2 text-sm text-(--accent) sm:hidden">
            {allDisposals ? "收合" : `展開其餘 ${disposals.length - MOBILE_FOLD} 檔`}
          </button>
        )}
      </section>

      <section className="rounded-2xl border border-amber-500/30 bg-(--surface-1) p-4">
        <h2 className="mb-2 font-semibold text-amber-600">
          注意股（{attention.length}）{attention[0] && <span className="text-xs font-normal text-(--text-muted)"> {attention[0].date.slice(5).replace("-", "/")} 公布</span>}
        </h2>
        {attention.length === 0 ? (
          <p className="text-sm text-(--text-muted)">最近一個公布日沒有注意股。</p>
        ) : (
          <details>
            <summary className="cursor-pointer text-sm text-(--accent)">展開 {attention.length} 檔與原因</summary>
            <ul className="mt-2 space-y-1.5 text-sm">
              {attention.map((a) => (
                <li key={`${a.board}:${a.symbol}`} className="min-w-0">
                  <StockLink symbol={a.symbol} name={a.name} />
                  <p className="break-words text-xs text-(--text-secondary)">{a.reason}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4">
        <h2 className="mb-2 font-semibold">未來兩週（{data.from.slice(5).replace("-", "/")}～{data.to.slice(5).replace("-", "/")}）</h2>
        {byDay.length === 0 ? (
          <p className="text-sm text-(--text-muted)">這段期間沒有事件。</p>
        ) : (
          <ol className="space-y-3">
            {byDay.map(([date, items]) => (
              <li key={date}>
                <h3 className="mb-1 text-sm font-semibold text-(--text-secondary)">{dayHeading(date, data.today)}</h3>
                <DayEvents items={items} />
              </li>
            ))}
          </ol>
        )}
        <p className="mt-3 text-xs text-(--text-muted)">財報、月營收為法定最晚公布日（遇週末順延；國定假日另依主管機關公告）。</p>
      </section>
    </div>
  );
}
