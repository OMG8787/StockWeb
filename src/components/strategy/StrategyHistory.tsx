"use client";

import type { HistoryView } from "@/lib/strategy/historyTest";

const LABEL: Record<HistoryView["status"], string> = { verified: "已回測", untested: "未驗證", unsupported: "未驗證", inconclusive: "未驗證" };
const pct = (n: number | null) => (n == null ? "—" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)}%`);
const tone = (n: number | null) => (n == null || n === 0 ? "" : n > 0 ? "text-(--price-up)" : "text-(--price-down)");

/** 策略旁的歷年回測：一行結論，點開看年化、回撤、勝率、樣本內外與測試條件。 */
export default function StrategyHistory({ history: h }: { history: HistoryView }) {
  const badge = (
    <span className={`mr-1.5 inline-block rounded border px-1.5 text-[12px] ${h.status === "verified" ? "border-(--gridline)" : "border-(--text-muted) text-(--text-muted)"}`}>{LABEL[h.status]}</span>
  );
  const text = h.text.replace(/^未驗證：/, "");
  if (!h.result) {
    return (
      <p className="mt-2 text-xs text-(--text-secondary)">
        {badge}
        {text}
      </p>
    );
  }
  const r = h.result;
  const rows = [
    { label: "全部期間", start: r.start, end: r.end, returnPct: r.totalReturnPct, benchReturnPct: r.benchReturnPct, excessReturnPct: r.excessReturnPct, maxDrawdownPct: r.maxDrawdownPct, winRate: r.winRate },
    ...r.segments,
  ];
  return (
    <details className="mt-2 text-xs text-(--text-secondary)">
      <summary className="cursor-pointer">
        {badge}
        {text}
      </summary>
      <div className="mt-2 space-y-2">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[30rem] text-right tabular-nums">
            <thead className="text-(--text-muted)">
              <tr>
                {["期間", "策略", "0050", "差距", "最大回撤", "勝率"].map((c, i) => (
                  <th key={c} className={`py-1 font-normal ${i === 0 ? "text-left" : "pl-3"}`}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.label} className="border-t border-(--gridline)">
                  <td className="py-1 text-left">
                    {x.label} <span className="text-(--text-muted)">{x.start.slice(0, 7)}～{x.end.slice(0, 7)}</span>
                  </td>
                  <td className={`pl-3 ${tone(x.returnPct)}`}>{pct(x.returnPct)}</td>
                  <td className="pl-3">{pct(x.benchReturnPct)}</td>
                  <td className={`pl-3 ${tone(x.excessReturnPct)}`}>{pct(x.excessReturnPct)}</td>
                  <td className="pl-3">{pct(x.maxDrawdownPct)}</td>
                  <td className="pl-3">{x.winRate == null ? "—" : `${x.winRate.toFixed(0)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          年化 {pct(r.cagrPct)}，買 {r.buys} 筆、賣 {r.sells} 筆，手續費與證交稅佔本金 {r.costPct ?? "—"}%；因漲跌停鎖死沒成交：買 {r.limitBlocked.buys}、賣 {r.limitBlocked.sells}。
        </p>
        <p className="text-(--text-muted)">
          用固定 {r.symbols} 檔大型股測試，隔日開盤成交，價格不含股息；樣本外是最近 1 年。你實際挑的股票不同，結果也會不同，可到「策略回測」用自己的名單再測。
        </p>
        {r.warning && <p>{r.warning}</p>}
      </div>
    </details>
  );
}
