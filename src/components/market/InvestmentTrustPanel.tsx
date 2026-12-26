"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { TrustFlow, TrustFlowItem } from "@/lib/data/investmentTrust";
import type { TrustHoldingsCompanyView, TrustHoldingsSummary } from "@/lib/data/trustHoldings";
import type { TrustListKind } from "@/lib/market/investmentTrust";
import type { HoldingChange } from "@/lib/market/trustHoldings";
import { fmtInt, fmtMoney, fmtPct } from "./marketFormat";

const KINDS: TrustListKind[] = ["buy5", "sell5", "streakBuy", "streakSell", "turnToBuy"];
const CAVEAT = "僅供參考，回測未顯示穩定預測力：2022～2026 投信連買、大買、由賣轉買等訊號都沒有穩定贏過 0050（詳見回測報告），不能單獨拿來預測漲跌。";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
  return json as T;
}

export function trustStreakText(days: number, capped: boolean): string {
  if (days === 0) return "—";
  return `${days > 0 ? "連買" : "連賣"}${capped ? "≥" : ""}${Math.abs(days)}天`;
}

const lotsClass = (n: number) => (n > 0 ? "text-(--price-up)" : n < 0 ? "text-(--price-down)" : "text-(--text-secondary)");

/** /market「投信動向」分頁：每日投信買賣超名單＋投信基金月前十大。 */
export default function InvestmentTrustPanel() {
  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-(--candy-lemon-soft) px-3 py-2 text-sm">{CAVEAT}</p>
      <TrustFlowSection />
      <TrustHoldingsSection />
    </div>
  );
}

function TrustFlowSection() {
  const [kind, setKind] = useState<TrustListKind>("buy5");
  const [data, setData] = useState<TrustFlow | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    getJson<TrustFlow>("/api/market/investment-trust?limit=30")
      .then((d) => !cancelled && setData(d))
      .catch((e: Error) => !cancelled && setError(e.message || "取得投信動向失敗"));
    return () => {
      cancelled = true;
    };
  }, []);
  const items = data?.lists[kind] ?? [];
  const d = data?.dataDate ?? "—";
  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 shadow-(--shadow-soft) sm:p-5" aria-labelledby="trust-flow-title">
      <h2 id="trust-flow-title" className="text-lg font-bold">
        🏛 投信每日動向
      </h2>
      <div className="mt-2 flex flex-wrap gap-1 rounded-full bg-(--gridline) p-1 text-sm" role="group" aria-label="名單">
        {KINDS.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className={`whitespace-nowrap rounded-full px-2.5 py-1 ${kind === k ? "bg-(--surface-2) font-semibold shadow-(--shadow-soft)" : "text-(--text-secondary)"}`}
          >
            {data?.listLabels[k] ?? k}
          </button>
        ))}
      </div>
      {data && (
        <p className="mt-2 text-xs text-(--text-muted)">
          投信資料日 {d}，依最近 {data.historyDays} 個交易日計算。{data.note}
        </p>
      )}
      {data?.partial && <p className="mt-2 rounded-xl bg-(--candy-lemon-soft) px-3 py-2 text-sm">歷史資料補齊中，連續天數與 20 日累計可能偏短，請稍後重新整理。</p>}
      {error && <p className="mt-2 text-sm text-(--price-up)">{error}</p>}
      {!data && !error ? (
        <div className="mt-3 h-40 animate-pulse rounded-xl bg-(--gridline)" />
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-(--text-muted)">目前沒有符合的股票。</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border border-(--gridline)">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="text-xs text-(--text-muted)">
              <tr className="border-b border-(--gridline)">
                <th className="py-1.5 pl-2 text-left font-normal">股票</th>
                <th className="py-1.5 text-right font-normal" title="投信連續買超（連買）或連續賣超（連賣）天數；≥ 代表已達查詢上限 20 天">連續</th>
                <th className="py-1.5 text-right font-normal" title="最新一個交易日投信買賣超張數">當日張</th>
                <th className="py-1.5 text-right font-normal" title="近 5 個交易日投信累計買賣超張數">5日張</th>
                <th className="py-1.5 text-right font-normal" title="近 20 個交易日投信累計買賣超張數">20日張</th>
                <th className="py-1.5 text-right font-normal" title="近 5 日買賣超股數 ÷（近期日均量 × 5）">5日占量</th>
                <th className="py-1.5 text-right font-normal" title="近 20 日買賣超股數 ÷ 已發行普通股數；取不到股數不顯示">20日占股本</th>
                <th className="py-1.5 pr-2 text-right font-normal" title="近 5 日買賣超股數 × 計算當時現價（報表本身沒有金額）">5日估算金額</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <FlowRow key={it.symbol} it={it} date={d} days={data?.historyDays ?? 20} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function FlowRow({ it, date, days }: { it: TrustFlowItem; date: string; days: number }) {
  const tip = (what: string, v: string) => `${it.name} ${it.symbol}｜資料日 ${date}｜${what}：${v}`;
  return (
    <tr className="border-b border-(--gridline) last:border-0">
      <td className="py-1.5 pl-2">
        <Link href={`/stock/${it.symbol}`} prefetch={false} className="hover:underline">
          <span className="font-medium">{it.name}</span> <span className="text-xs text-(--text-muted)">{it.symbol}</span>
        </Link>
      </td>
      <td className="whitespace-nowrap py-1.5 text-right text-xs" title={tip("投信連續天數", trustStreakText(it.streakDays, it.streakCapped))}>{trustStreakText(it.streakDays, it.streakCapped)}</td>
      <td className={`py-1.5 text-right tabular-nums ${lotsClass(it.net1Lots)}`} title={tip("當日投信買賣超", `${fmtInt(it.net1Lots)} 張`)}>{fmtInt(it.net1Lots)}</td>
      <td className={`py-1.5 text-right tabular-nums ${lotsClass(it.net5Lots)}`} title={tip("近 5 日投信買賣超", `${fmtInt(it.net5Lots)} 張`)}>{fmtInt(it.net5Lots)}</td>
      <td className={`py-1.5 text-right tabular-nums ${lotsClass(it.net20Lots)}`} title={tip(`近 ${days} 日投信買賣超`, `${fmtInt(it.net20Lots)} 張`)}>{fmtInt(it.net20Lots)}</td>
      <td className="py-1.5 text-right text-xs tabular-nums" title={tip("近 5 日占量比", fmtPct(it.volRatio5Pct))}>{fmtPct(it.volRatio5Pct)}</td>
      <td className="py-1.5 text-right text-xs tabular-nums" title={tip(`近 ${days} 日占股本比`, fmtPct(it.shareRatio20Pct, 3))}>{fmtPct(it.shareRatio20Pct, 3)}</td>
      <td className="py-1.5 pr-2 text-right text-xs tabular-nums" title={tip("近 5 日估算金額", fmtMoney(it.est5Value))}>{fmtMoney(it.est5Value)}</td>
    </tr>
  );
}

const fmtYm = (ym: string | null) => (ym ? `${ym.slice(0, 4)} 年 ${ym.slice(4, 6)} 月` : "—");
export const CHANGE_CLASS: Record<HoldingChange, string> = {
  新增: "bg-(--candy-pink-soft)",
  加碼: "bg-(--candy-pink-soft)",
  減碼: "bg-(--candy-mint-soft)",
  剔除: "bg-(--candy-mint-soft)",
  持平: "bg-(--gridline)",
};

function TrustHoldingsSection() {
  const [month, setMonth] = useState<string>("");
  const [company, setCompany] = useState<string>("");
  const [summary, setSummary] = useState<TrustHoldingsSummary | null>(null);
  const [viewState, setViewState] = useState<{ key: string; view: TrustHoldingsCompanyView } | null>(null);
  const [error, setError] = useState("");
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const loading = loadedMonth !== month;
  const viewKey = `${company}|${month}`;
  const view = viewState?.key === viewKey ? viewState.view : null;

  useEffect(() => {
    let cancelled = false;
    const q = month ? `?month=${month}` : "";
    getJson<TrustHoldingsSummary>(`/api/market/trust-holdings${q}`)
      .then((s) => {
        if (cancelled) return;
        setSummary(s);
        setError("");
      })
      .catch((e: Error) => !cancelled && setError(e.message || "取得投信持股失敗"))
      .finally(() => !cancelled && setLoadedMonth(month));
    return () => {
      cancelled = true;
    };
  }, [month]);

  useEffect(() => {
    if (!company) return;
    let cancelled = false;
    const key = `${company}|${month}`;
    getJson<TrustHoldingsCompanyView>(`/api/market/trust-holdings?company=${company}${month ? `&month=${month}` : ""}`)
      .then((v) => !cancelled && setViewState({ key, view: v }))
      .catch((e: Error) => !cancelled && setError(e.message || "取得投信持股失敗"));
    return () => {
      cancelled = true;
    };
  }, [company, month]);

  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 shadow-(--shadow-soft) sm:p-5" aria-labelledby="trust-holdings-title">
      <h2 id="trust-holdings-title" className="text-lg font-bold">
        📋 投信基金月前十大
      </h2>
      <div className="mt-2 flex flex-wrap gap-2 text-sm">
        <label className="flex items-center gap-1">
          月份
          <select className="rounded-lg border border-(--gridline) bg-(--surface-2) px-2 py-1" value={month || summary?.month || ""} onChange={(e) => setMonth(e.target.value)}>
            {(summary?.months ?? []).slice(0, 24).map((m) => (
              <option key={m} value={m}>
                {fmtYm(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          投信
          <select className="rounded-lg border border-(--gridline) bg-(--surface-2) px-2 py-1" value={company} onChange={(e) => setCompany(e.target.value)}>
            <option value="">全部概況</option>
            {(summary?.companies ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}（{c.fundCount} 檔基金）
              </option>
            ))}
          </select>
        </label>
      </div>
      {summary && <p className="mt-2 text-xs text-(--text-muted)">{summary.note}</p>}
      {summary && !summary.complete && <p className="mt-2 rounded-xl bg-(--candy-lemon-soft) px-3 py-2 text-sm">部分基金類型還沒抓到（投信投顧公會回應較慢），請稍後重新整理。</p>}
      {error && <p className="mt-2 text-sm text-(--price-up)">{error}</p>}
      {loading && !summary && <p className="mt-3 text-sm text-(--text-muted)">第一次查詢要向投信投顧公會抓資料，可能需要數十秒…</p>}
      {!company && summary && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {summary.companies.map((c) => (
            <button key={c.id} type="button" onClick={() => setCompany(c.id)} className="rounded-xl border border-(--gridline) p-3 text-left hover:bg-(--gridline)" title={`${c.name}｜${fmtYm(summary.month)}｜旗下 ${c.fundCount} 檔國內股票型基金／ETF 前十大合計；點一下看完整持股與上月比較`}>
              <div className="font-semibold">
                {c.name} <span className="text-xs font-normal text-(--text-muted)">{c.fundCount} 檔</span>
              </div>
              <ol className="mt-1 space-y-0.5 text-xs">
                {c.topHoldings.map((h) => (
                  <li key={h.code} className="flex justify-between gap-2" title={`${c.name}｜${fmtYm(summary.month)}｜${h.name} ${h.code}：前十大合計 ${fmtMoney(h.amount)} 元`}>
                    <span className="truncate">
                      {h.name} <span className="text-(--text-muted)">{h.code}</span>
                    </span>
                    <span className="tabular-nums">{fmtMoney(h.amount)}</span>
                  </li>
                ))}
              </ol>
            </button>
          ))}
        </div>
      )}
      {company && !view && !error && <div className="mt-3 h-40 animate-pulse rounded-xl bg-(--gridline)" />}
      {company && view && <CompanyTable view={view} />}
    </section>
  );
}

function CompanyTable({ view }: { view: TrustHoldingsCompanyView }) {
  return (
    <div className="mt-3">
      <h3 className="text-sm font-bold">
        投信持股明細：{view.company.name}　{fmtYm(view.month)}
        {view.prevMonth ? `（與 ${fmtYm(view.prevMonth)} 比較）` : "（上月資料暫缺，無法比較）"}
      </h3>
      <div className="mt-2 overflow-x-auto rounded-xl border border-(--gridline)">
        <table className="w-full min-w-[34rem] text-sm">
          <thead className="text-xs text-(--text-muted)">
            <tr className="border-b border-(--gridline)">
              <th className="py-1.5 pl-2 text-left font-normal">股票</th>
              <th className="py-1.5 text-right font-normal" title="旗下基金前十大合計的月底市值">金額</th>
              <th className="py-1.5 text-right font-normal" title="幾檔基金把它列在前十大">基金數</th>
              <th className="py-1.5 text-right font-normal" title="跟上月比的金額增減；同時含加減碼與股價漲跌">增減</th>
              <th className="py-1.5 pr-2 text-right font-normal" title="新增＝上月不在前十大；剔除＝這個月掉出前十大；金額變動 ±1% 內算持平">變化</th>
            </tr>
          </thead>
          <tbody>
            {view.holdings.map((h) => {
              const tip = `${view.company.name}｜${fmtYm(view.month)}｜${h.name} ${h.code}：${fmtMoney(h.amount)} 元（上月 ${fmtMoney(h.prevAmount)} 元，增減 ${fmtMoney(h.amountChange)} 元，${h.change}）`;
              return (
                <tr key={h.code} className="border-b border-(--gridline) last:border-0" title={tip}>
                  <td className="py-1.5 pl-2">
                    <Link href={`/stock/${h.code}`} prefetch={false} className="hover:underline">
                      <span className="font-medium">{h.name}</span> <span className="text-xs text-(--text-muted)">{h.code}</span>
                    </Link>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{fmtMoney(h.amount)}</td>
                  <td className="py-1.5 text-right tabular-nums">{h.fundCount || "—"}</td>
                  <td className={`py-1.5 text-right tabular-nums ${lotsClass(h.amountChange)}`}>{view.prevMonth ? fmtMoney(h.amountChange) : "—"}</td>
                  <td className="py-1.5 pr-2 text-right">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${CHANGE_CLASS[h.change]}`}>{view.prevMonth ? h.change : "—"}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
