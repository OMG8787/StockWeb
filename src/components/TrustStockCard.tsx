"use client";

import { useEffect, useState } from "react";
import type { TrustFlowItem } from "@/lib/data/investmentTrust";
import type { TrustHoldingsSymbolView } from "@/lib/data/trustHoldings";
import { CHANGE_CLASS, trustStreakText } from "./market/InvestmentTrustPanel";
import { fmtInt, fmtMoney, fmtPct } from "./market/marketFormat";

interface FlowResp {
  dataDate: string | null;
  historyDays: number;
  stat: TrustFlowItem | null;
}

const fmtYm = (ym: string | null) => (ym ? `${ym.slice(0, 4)}/${ym.slice(4, 6)}` : "—");

/**
 * 個股頁「投信動向」：投信連買／連賣、近 5／20 日累計，以及被哪幾家投信列在基金月前十大。
 * 外層用 RequirePerm（投信動向權限）包住，沒有權限不顯示、也不會打 API。
 */
export default function TrustStockCard({ symbol }: { symbol: string }) {
  const [flow, setFlow] = useState<FlowResp | null>(null);
  const [holders, setHolders] = useState<TrustHoldingsSymbolView | null>(null);
  const [holdersErr, setHoldersErr] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/market/investment-trust?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !cancelled && setFlow(j))
      .catch(() => undefined);
    fetch(`/api/market/trust-holdings?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => !cancelled && setHolders(j))
      .catch(() => !cancelled && setHoldersErr(true));
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  const s = flow?.stat;
  const date = flow?.dataDate ?? "—";
  const tip = (what: string, v: string) => `資料日 ${date}｜${what}：${v}`;
  return (
    <div className="rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
      <h2 className="mb-3 font-semibold">投信動向{flow?.dataDate ? `（${flow.dataDate}）` : ""}</h2>
      {!flow ? (
        <div className="h-16 animate-pulse rounded bg-(--gridline)" />
      ) : !s ? (
        <p className="text-sm text-(--text-muted)">近 {flow.historyDays} 個交易日投信沒有買賣這檔股票。</p>
      ) : (
        <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div title={tip("投信連續天數", trustStreakText(s.streakDays, s.streakCapped))}>
            <dt className="text-(--text-muted)">投信連續</dt>
            <dd className="font-medium">{trustStreakText(s.streakDays, s.streakCapped)}{s.turnToBuy ? "（由賣轉買）" : ""}</dd>
          </div>
          <div title={tip("近 5 日投信買賣超", `${fmtInt(s.net5Lots)} 張，估算 ${fmtMoney(s.est5Value)} 元`)}>
            <dt className="text-(--text-muted)">近 5 日</dt>
            <dd className={`font-medium tabular-nums ${s.net5Lots >= 0 ? "text-(--price-up)" : "text-(--price-down)"}`}>{fmtInt(s.net5Lots)} 張</dd>
          </div>
          <div title={tip(`近 ${flow.historyDays} 日投信買賣超`, `${fmtInt(s.net20Lots)} 張，估算 ${fmtMoney(s.est20Value)} 元`)}>
            <dt className="text-(--text-muted)">近 {flow.historyDays} 日</dt>
            <dd className={`font-medium tabular-nums ${s.net20Lots >= 0 ? "text-(--price-up)" : "text-(--price-down)"}`}>{fmtInt(s.net20Lots)} 張</dd>
          </div>
          <div title={tip("占量比／占股本比", `5 日占量 ${fmtPct(s.volRatio5Pct)}、${flow.historyDays} 日占股本 ${fmtPct(s.shareRatio20Pct, 3)}`)}>
            <dt className="text-(--text-muted)">5日占量／占股本</dt>
            <dd className="font-medium tabular-nums">
              {fmtPct(s.volRatio5Pct)}／{fmtPct(s.shareRatio20Pct, 3)}
            </dd>
          </div>
        </dl>
      )}
      <h3 className="mb-1 mt-4 text-sm font-semibold">被哪幾家投信列在基金前十大{holders ? `（${fmtYm(holders.month)}）` : ""}</h3>
      {holdersErr ? (
        <p className="text-sm text-(--text-muted)">投信投顧公會資料暫時取不到，請稍後再試。</p>
      ) : !holders ? (
        <p className="text-sm text-(--text-muted)">載入中（第一次查詢可能需要數十秒）…</p>
      ) : holders.holders.length === 0 ? (
        <p className="text-sm text-(--text-muted)">這個月沒有投信把它列在國內股票型基金／ETF 的前十大。</p>
      ) : (
        <ul className="flex flex-wrap gap-2 text-xs">
          {holders.holders.map((h) => (
            <li
              key={`${h.companyId ?? h.companyName}`}
              className={`rounded-full px-2 py-1 ${CHANGE_CLASS[h.change]}`}
              title={`${fmtYm(holders.month)}｜${h.companyName}：前十大合計 ${fmtMoney(h.amount)} 元${h.prevAmount != null ? `（上月 ${fmtMoney(h.prevAmount)} 元）` : ""}｜${h.funds.map((f) => `${f.fund} 第${f.rank}名 ${f.pct}%`).join("、") || "這個月掉出前十大"}`}
            >
              {h.companyName}
              {holders.prevMonth ? `・${h.change}` : ""}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-(--text-muted)">投信合計買賣超來自證交所／櫃買；前十大來自投信投顧公會（每月公布、只含每檔基金前十大，金額增減含股價漲跌）。僅供參考，回測未顯示穩定預測力。</p>
    </div>
  );
}
