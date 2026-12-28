"use client";

import { useEffect, useState } from "react";
import type { SimCompare } from "@/lib/simPortfolio/compare";
import { ntd, pct, tone } from "./useSimPortfolio";

const card = "rounded-lg border border-(--gridline) bg-(--surface-1) p-4 sm:p-5";

/**
 * 四方比較：積極派、保守派、Muse 提案、Muse 自己的策略模擬倉（GET /api/sim-portfolio/compare）。
 * 只在打開頁面時抓一次（比較表不需要每 30 秒更新，省伺服器與資料庫）。
 */
export default function SimCompareTable() {
  const [data, setData] = useState<SimCompare | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/sim-portfolio/compare", { cache: "no-store", signal: AbortSignal.timeout(30_000) })
      .then((r) => (r.ok ? (r.json() as Promise<SimCompare>) : Promise.reject(new Error(String(r.status)))))
      .then((j) => alive && setData(j))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <section className={card}>
      <h2 className="font-semibold">路線比較</h2>
      {!data ? (
        <p className="mt-2 text-sm text-(--text-muted)">{failed ? "比較資料暫時抓不到，請稍後重新整理。" : "載入中…"}</p>
      ) : (
        <>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-[13px]">
              <thead className="text-(--text-muted)">
                <tr>
                  <th className="py-1 text-left font-normal">路線</th>
                  <th className="text-right font-normal">起跑日</th>
                  <th className="text-right font-normal">淨值</th>
                  <th className="text-right font-normal">累計報酬</th>
                  <th className="text-right font-normal">vs 0050（點）</th>
                  <th className="text-right font-normal">最大回撤</th>
                  <th className="text-right font-normal">{data.shadowStartDay ? `${data.shadowStartDay} 起` : "影子起跑以來"}</th>
                </tr>
              </thead>
              <tbody>
                {data.lanes.map((l) => (
                  <tr key={l.profile} className="border-t border-(--gridline)">
                    <td className="py-1">{l.label}</td>
                    <td className="text-right">{l.started ? l.startDay : "尚未開始"}</td>
                    <td className="text-right">{l.nav != null ? ntd(l.nav) : "—"}</td>
                    <td className={`text-right ${tone(l.totalReturnPct)}`}>{pct(l.totalReturnPct)}</td>
                    <td className={`text-right ${tone(l.vsEtfPct)}`}>{l.vsEtfPct == null ? "—" : `${l.vsEtfPct > 0 ? "+" : ""}${l.vsEtfPct.toFixed(2)}`}</td>
                    <td className="text-right">{l.maxDrawdownPct != null ? `${l.maxDrawdownPct.toFixed(2)}%` : "—"}</td>
                    <td className={`text-right ${tone(l.sinceShadowPct)}`}>{pct(l.sinceShadowPct)}</td>
                  </tr>
                ))}
                {data.museOwn?.sims.map((s) => (
                  <tr key={s.id} className="border-t border-(--gridline)">
                    <td className="py-1">
                      {data.museOwn!.name || data.museOwn!.account} 的模擬倉：{s.name}
                      <span className="block text-[11px] text-(--text-muted)">{s.strategyName}</span>
                    </td>
                    <td className="text-right">{s.from ?? "—"}</td>
                    <td className="text-right">{ntd(s.equity)}</td>
                    <td className={`text-right ${tone(s.returnPct)}`}>{pct(s.returnPct)}</td>
                    <td className={`text-right ${tone(s.excessVs0050Pct)}`}>{s.excessVs0050Pct == null ? "—" : `${s.excessVs0050Pct > 0 ? "+" : ""}${s.excessVs0050Pct.toFixed(2)}`}</td>
                    <td className="text-right">{s.maxDrawdownPct != null ? `${s.maxDrawdownPct.toFixed(2)}%` : "—"}</td>
                    <td className="text-right text-(--text-muted)">—</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[12px] text-(--text-muted)">
            三個 AI 組合起跑日不同，累計報酬不能直接比；最右欄是影子組合（Muse 提案）起跑以來同一段期間的報酬。Muse 自己的模擬倉是策略庫的模擬倉，資金與起跑日各自不同，只當參考。
            {data.adopt.why ? ` 採用條件：${data.adopt.why}。` : ""}
          </p>
        </>
      )}
    </section>
  );
}
