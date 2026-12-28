"use client";

import { useState } from "react";
import { isAdmin } from "@/lib/auth/permissions";
import { useProfile } from "@/lib/auth/useProfile";
import type { SimPortfolioView } from "@/lib/simPortfolio/view";
import { fmtTime, pct, tone } from "./useSimPortfolio";

const card = "rounded-lg border border-(--gridline) bg-(--surface-1) p-4 sm:p-5";
const yesNo = (v: boolean | null) => (v == null ? "—" : v ? "✅ 贏過" : "❌ 沒贏");

/**
 * Muse 提案頁的提案區塊：提案內容（改了哪些參數、理由）、回測結果、採用條件、之前的提案；管理員看得到「採用」按鈕。
 * 資料來自 GET /api/sim-portfolio?profile=muse（view.ts museExtras），採用走 PATCH /api/sim-portfolio/proposal。
 */
export default function MuseProposalPanel({ data, onChanged }: { data: SimPortfolioView; onChanged: () => void }) {
  const me = useProfile();
  const admin = !!me && isAdmin(me.perms);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const p = data.proposal;
  const adopt = data.adopt;

  async function doAdopt() {
    if (!p || !adopt) return;
    const force = !adopt.ok;
    const text = force
      ? `還沒達到採用條件（${adopt.why}）。確定還是要讓保守派改用這份提案的參數嗎？`
      : "確定讓保守派改用這份提案的參數嗎？保守派的持股與歷史不動，下一個盤中時點起照新參數；影子組合會結束、等下一份提案。";
    if (!window.confirm(text)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/sim-portfolio/proposal", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "adopt", proposalId: p.id, force }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setMsg(`採用失敗：${j.error ?? res.status}`);
      else {
        setMsg("已採用，保守派下一個盤中時點起照新參數。");
        onChanged();
      }
    } catch {
      setMsg("採用失敗：連線錯誤，請稍後再試");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={card}>
      <h2 className="font-semibold">提案內容</h2>
      {!p ? (
        <p className="mt-2 text-sm text-(--text-secondary)">
          目前沒有提案。Muse 用 API 送出參數調整（POST /api/sim-portfolio/proposal）後，影子組合會在下一個盤中時點從 100 萬開始照新參數跑。
        </p>
      ) : (
        <div className="mt-2 space-y-3 text-sm">
          <p className="text-(--text-secondary)">
            {p.id}｜{p.by.name || p.by.account}｜{fmtTime(p.at)} 送出
          </p>
          <div>
            <h3 className="text-[13px] font-semibold">跟現行保守派不同的參數</h3>
            <ul className="mt-1 space-y-0.5">
              {(data.proposalDiff ?? []).map((d) => (
                <li key={d.key}>
                  {d.label}：{d.from} → <b>{d.to}</b>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-[13px] font-semibold">提案理由</h3>
            <p className="mt-1 whitespace-pre-wrap text-(--text-secondary)">{p.reason}</p>
          </div>
          <div>
            <h3 className="text-[13px] font-semibold">回測（提案 vs 現行保守派）</h3>
            {!p.backtest ? (
              <p className="mt-1 text-(--text-muted)">開發端還沒跑回測。</p>
            ) : (
              <div className="mt-1 overflow-x-auto">
                <table className="w-full min-w-[420px] text-[13px]">
                  <thead className="text-(--text-muted)">
                    <tr>
                      <th className="py-1 text-left font-normal">區段</th>
                      <th className="text-right font-normal">提案報酬</th>
                      <th className="text-right font-normal">現行報酬</th>
                      <th className="text-right font-normal">提案最大回撤</th>
                      <th className="text-right font-normal">現行最大回撤</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.backtest.periods.map((r) => (
                      <tr key={r.label} className="border-t border-(--gridline)">
                        <td className="py-1">{r.label}</td>
                        <td className={`text-right ${tone(r.proposalPct)}`}>{pct(r.proposalPct)}</td>
                        <td className={`text-right ${tone(r.currentPct)}`}>{pct(r.currentPct)}</td>
                        <td className="text-right">{r.proposalMddPct.toFixed(1)}%</td>
                        <td className="text-right">{r.currentMddPct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {p.backtest.note && <p className="mt-1 text-[12px] text-(--text-muted)">{p.backtest.note}</p>}
              </div>
            )}
          </div>
          {adopt && (
            <div className="rounded-md border border-(--gridline) bg-(--page-plane) px-3 py-2">
              <p>
                採用條件：回測 {yesNo(adopt.backtest)}｜同期實盤 {yesNo(adopt.live)}
                {adopt.proposalReturnPct != null && adopt.consReturnPct != null && (
                  <span className="text-(--text-muted)">
                    （提案 {pct(adopt.proposalReturnPct)}、保守派 {pct(adopt.consReturnPct)}）
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-[12px] text-(--text-muted)">{adopt.why}</p>
              {admin && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={doAdopt}
                  className={`mt-2 rounded px-3 py-1 text-sm text-white disabled:opacity-50 ${adopt.ok ? "bg-(--accent)" : "bg-(--text-muted)"}`}
                >
                  {busy ? "處理中…" : adopt.ok ? "採用這份提案" : "仍要採用（未達條件）"}
                </button>
              )}
              {msg && <p className="mt-1 text-[13px]">{msg}</p>}
            </div>
          )}
        </div>
      )}
      {(data.proposalHistory?.length ?? 0) > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-(--text-secondary)">之前的提案（{data.proposalHistory!.length}）</summary>
          <ul className="mt-2 space-y-1">
            {data.proposalHistory!.map((h) => (
              <li key={h.id} className="text-[13px]">
                {h.id}｜{h.startDay}～{h.endedAt.slice(0, 10)}｜{h.endReason === "adopted" ? "已採用" : "被新提案取代"}｜影子 {pct(h.returnPct)}、同期保守派 {pct(h.consReturnPct)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
