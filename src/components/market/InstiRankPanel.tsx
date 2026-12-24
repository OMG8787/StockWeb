"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { InstiRank } from "@/lib/data/institutionalRank";
import type { InstiInvestor, InstiSide } from "@/lib/market/instiRank";
import { fmtInt, fmtMoney, fmtPct, pctTextClass } from "./marketFormat";

const INVESTORS: Array<{ id: InstiInvestor; label: string }> = [
  { id: "total", label: "三大法人" },
  { id: "foreign", label: "外資" },
  { id: "trust", label: "投信" },
  { id: "dealer", label: "自營商" },
];
const DAYS: Array<{ id: 1 | 5; label: string }> = [
  { id: 1, label: "單日" },
  { id: 5, label: "近 5 日" },
];
const EXCHANGES: Array<{ id: "all" | "TWSE" | "TPEX"; label: string }> = [
  { id: "all", label: "上市＋上櫃" },
  { id: "TWSE", label: "上市" },
  { id: "TPEX", label: "上櫃" },
];

function Seg<T extends string | number>({ items, value, onChange, label }: { items: Array<{ id: T; label: string }>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex gap-1 rounded-full bg-(--gridline) p-1 text-sm" role="group" aria-label={label}>
      {items.map((it) => (
        <button
          key={String(it.id)}
          type="button"
          onClick={() => onChange(it.id)}
          aria-pressed={value === it.id}
          className={`whitespace-nowrap rounded-full px-2.5 py-1 ${value === it.id ? "bg-(--surface-2) font-semibold shadow-(--shadow-soft)" : "text-(--text-secondary)"}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

function streakText(days: number, capped: boolean): string {
  if (days === 0) return "—";
  return `${days > 0 ? "買" : "賣"}${capped ? "≥" : ""}${Math.abs(days)}天`;
}

export default function InstiRankPanel() {
  const [investor, setInvestor] = useState<InstiInvestor>("total");
  const [days, setDays] = useState<1 | 5>(1);
  const [exchange, setExchange] = useState<"all" | "TWSE" | "TPEX">("all");
  const [data, setData] = useState<Record<InstiSide, InstiRank | null>>({ buy: null, sell: null });
  const [error, setError] = useState("");
  const reqKey = `${investor}|${days}|${exchange}`;
  const [loadedKey, setLoadedKey] = useState("");
  const loading = loadedKey !== reqKey;

  useEffect(() => {
    let cancelled = false;
    const q = (side: InstiSide) => `/api/market/institutional-rank?investor=${investor}&side=${side}&days=${days}&exchange=${exchange}`;
    Promise.all(
      (["buy", "sell"] as const).map(async (side) => {
        const res = await fetch(q(side), { cache: "no-store" });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
        return json as InstiRank;
      })
    )
      .then(([buy, sell]) => {
        if (cancelled) return;
        setData({ buy, sell });
        setError("");
      })
      .catch((e: Error) => !cancelled && setError(e.message || "取得法人買賣超排行失敗"))
      .finally(() => !cancelled && setLoadedKey(`${investor}|${days}|${exchange}`));
    return () => {
      cancelled = true;
    };
  }, [investor, days, exchange]);

  const meta = data.buy ?? data.sell;

  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 shadow-(--shadow-soft) sm:p-5" aria-labelledby="insti-title">
      <h2 id="insti-title" className="text-lg font-bold">
        🏦 法人買賣超雙榜
      </h2>
      <div className="mt-2 flex flex-wrap gap-2">
        <Seg items={INVESTORS} value={investor} onChange={setInvestor} label="法人" />
        <Seg items={DAYS} value={days} onChange={setDays} label="期間" />
        <Seg items={EXCHANGES} value={exchange} onChange={setExchange} label="市場" />
      </div>
      {meta && (
        <p className="mt-2 text-xs text-(--text-muted)">
          法人資料日 {meta.periodDates.length > 1 ? `${meta.periodDates[0]}～${meta.periodDates[meta.periodDates.length - 1]}` : meta.dataDate ?? "—"}
          ；「連續」欄＝連續買超／賣超天數（例：買3天＝連買 3 天），依最近 {meta.historyDays} 個交易日計算。{meta.note}
        </p>
      )}
      {meta?.partial && (
        <p className="mt-2 rounded-xl bg-(--candy-lemon-soft) px-3 py-2 text-sm">歷史資料補齊中，連續天數可能偏短，請稍後重新整理。</p>
      )}
      {error && <p className="mt-2 text-sm text-(--price-up)">{error}</p>}
      <div className={`mt-3 grid gap-3 lg:grid-cols-2 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
        <RankTable title="買超前 20" side="buy" rank={data.buy} />
        <RankTable title="賣超前 20" side="sell" rank={data.sell} />
      </div>
    </section>
  );
}

function RankTable({ title, side, rank }: { title: string; side: InstiSide; rank: InstiRank | null }) {
  const tone = side === "buy" ? "var(--candy-pink-soft)" : "var(--candy-mint-soft)";
  return (
    <div className="overflow-hidden rounded-xl border border-(--gridline)">
      <h3 className="px-3 py-2 text-sm font-bold" style={{ background: tone }}>
        {rank?.investorLabel ?? ""}
        {title}
      </h3>
      {!rank ? (
        <div className="h-40 animate-pulse bg-(--gridline)" />
      ) : rank.items.length === 0 ? (
        <p className="p-3 text-sm text-(--text-muted)">目前沒有資料（法人報表約 15:00 後公布）。</p>
      ) : (
        <table className="w-full table-fixed text-sm">
          <thead className="text-xs text-(--text-muted)">
            <tr className="border-b border-(--gridline)">
              <th className="w-6 py-1.5 pl-2 text-left font-normal sm:w-7">#</th>
              <th className="py-1.5 text-left font-normal">股票</th>
              <th className="w-[4.25rem] py-1.5 text-right font-normal sm:w-[5.5rem]">張數</th>
              <th className="hidden w-20 py-1.5 text-right font-normal sm:table-cell">估算金額</th>
              <th className="hidden w-[4.5rem] py-1.5 text-right font-normal sm:table-cell">漲跌</th>
              <th className="w-[3.5rem] py-1.5 pr-2 text-right font-normal sm:w-[4.75rem]">連續</th>
            </tr>
          </thead>
          <tbody>
            {rank.items.map((it) => (
              <tr key={it.symbol} className="border-b border-(--gridline) last:border-0">
                <td className="py-1.5 pl-2 text-xs text-(--text-muted) tabular-nums">{it.rank}</td>
                <td className="truncate py-1.5">
                  <Link href={`/stock/${it.symbol}`} prefetch={false} className="block truncate hover:underline">
                    <span className="font-medium">{it.name}</span> <span className="text-xs text-(--text-muted)">{it.symbol}</span>
                  </Link>
                  {/* 手機：漲跌幅併到名稱下方（漲跌欄隱藏），名稱才有空間 */}
                  <span className={`block text-[11px] tabular-nums sm:hidden ${pctTextClass(it.changePercent)}`}>{fmtPct(it.changePercent)}</span>
                </td>
                <td className={`py-1.5 text-right tabular-nums ${it.netLots >= 0 ? "text-(--price-up)" : "text-(--price-down)"}`}>{fmtInt(it.netLots)}</td>
                <td className="hidden py-1.5 text-right text-xs tabular-nums sm:table-cell">{fmtMoney(it.estValue)}</td>
                <td className={`hidden py-1.5 text-right text-xs tabular-nums sm:table-cell ${pctTextClass(it.changePercent)}`}>{fmtPct(it.changePercent)}</td>
                <td className="whitespace-nowrap py-1.5 pr-2 text-right text-xs">{streakText(it.streakDays, it.streakCapped)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
