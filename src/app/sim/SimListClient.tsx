"use client";

import Link from "next/link";
import { useState } from "react";
import LabTabs from "@/components/strategy/LabTabs";
import SimForm from "@/components/strategy/SimForm";
import { money, pct, universeLabel, upDownCls, useList, type Sim, type Strategy } from "@/components/strategy/api";
import { btnPrimary, cardCls } from "@/components/auth/ui";

export default function SimListClient() {
  const sims = useList<Sim>("/api/strategy/sims");
  const strategies = useList<Strategy>("/api/strategy/strategies");
  const [creating, setCreating] = useState(false);
  const stName = (id: string) => strategies.items?.find((s) => s.id === id)?.name ?? (id ? "（策略已刪除）" : "只手動下單");

  return (
    <div className="space-y-5 pb-24">
      <LabTabs active="/sim" intro="模擬倉用虛擬資金依你選的策略自動買賣（預設每個交易日收盤後 16:40 以收盤價成交；也可選盤中：盤前 08:30 列觀察名單（不成交）、09:00～13:25 每 30 分鐘連續檢查（有買點就以即時價成交）、10:00／11:30／13:00 重點檢查，並留檢查紀錄），也可以手動下單（用最新報價），手續費與證交稅照實扣。" />
      {(sims.error || strategies.error) && <p className="text-sm text-(--price-up)">{sims.error || strategies.error}</p>}

      {creating ? (
        <SimForm
          strategies={strategies.items ?? []}
          strategiesLoading={strategies.items === null && !strategies.error}
          onCancel={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false);
            await sims.reload();
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btnPrimary} onClick={() => setCreating(true)}>
            ＋ 建立模擬倉
          </button>
          {strategies.items?.length === 0 && (
            <span className="text-sm text-(--text-muted)">
              還沒有策略，可以先到{" "}
              <Link href="/strategies" className="text-(--accent) underline">
                策略庫
              </Link>{" "}
              建立，或建立只手動下單的模擬倉。
            </span>
          )}
        </div>
      )}

      {sims.items === null && !sims.error && <p className="text-sm text-(--text-muted)">載入中…</p>}
      {sims.items?.length === 0 && !creating && <p className="text-sm text-(--text-muted)">還沒有模擬倉。</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {sims.items && sortByReturn(sims.items).map((s) => (
          <Link key={s.id} href={`/sim/${s.id}`} prefetch={false} className={`${cardCls} group relative block min-w-0 space-y-2 hover:border-(--accent)`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold">{s.name}</div>
                <div className="text-xs text-(--text-muted)">
                  {stName(s.strategyId)}・{universeLabel(s)}
                </div>
              </div>
              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${s.autoTrade ? "border-(--accent) text-(--accent)" : "border-(--gridline) text-(--text-muted)"}`}>
                {s.autoTrade ? "自動交易" : "手動"}
              </span>
            </div>
            <div className="flex items-end justify-between">
              <div>
                <div className="text-xs text-(--text-muted)">{s.asOf ? `總值（${s.intraday ? "盤中估值" : "最新價估值"} ${s.asOf.slice(11, 16)}）` : "總值"}</div>
                <div className="text-lg font-bold">{money(s.equityLive ?? s.equity)}</div>
              </div>
              <div className="text-right">
                <div className={`text-lg font-bold ${upDownCls(shownReturn(s))}`}>{pct(shownReturn(s))}</div>
                {s.excessVs0050Live != null && <div className="whitespace-nowrap text-xs text-(--text-muted)">vs 0050 {s.excessVs0050Live >= 0 ? "+" : ""}{s.excessVs0050Live.toFixed(2)} 百分點</div>}
              </div>
            </div>
            <div className="text-xs text-(--text-muted)">
              持有 {s.positions.length} 檔・現金 {money(s.cash)}
              {s.costBasedSymbols?.length ? `・${s.costBasedSymbols.join("、")} 暫無即時價，以成本估` : ""}
              {s.lastRunNote && <span className="block truncate">最近執行：{s.lastRunNote}</span>}
            </div>
            {/* 滑鼠移上去顯示目前持股與均價（2026-12-29 使用者要求） */}
            <div className="pointer-events-none absolute left-3 right-3 top-full z-20 mt-1 hidden rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-xs shadow-lg group-hover:block group-focus-visible:block">
              <div className="mb-1 font-semibold">目前持股</div>
              {s.positions.length === 0 ? (
                <div className="text-(--text-muted)">目前沒有持股</div>
              ) : (
                <table className="w-full">
                  <thead className="text-(--text-muted)">
                    <tr>
                      <th className="text-left font-normal">股票</th>
                      <th className="text-right font-normal">股數</th>
                      <th className="text-right font-normal">均價</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.positions.map((p) => (
                      <tr key={`${p.market}:${p.symbol}`}>
                        <td>
                          {p.name || p.symbol} <span className="text-(--text-muted)">{p.symbol}</span>
                        </td>
                        <td className="text-right tabular-nums">{p.shares.toLocaleString("en-US")}</td>
                        <td className="text-right tabular-nums">{Math.round(p.avgCost * 100) / 100}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

/** 卡片上顯示的報酬：盤中用即時估值，否則用最後結算值（排序與顯示共用同一個）。 */
function shownReturn(s: { returnPct: number; returnPctLive?: number }): number {
  return s.returnPctLive ?? s.returnPct;
}

/** 依最終成果排序：賺越多越前面（2026-12-29 使用者要求）；同報酬維持原順序。 */
function sortByReturn<T extends { returnPct: number; returnPctLive?: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => shownReturn(b) - shownReturn(a));
}
