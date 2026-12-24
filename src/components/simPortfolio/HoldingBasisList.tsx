"use client";

import type { SimHoldingView } from "@/lib/simPortfolio/view";
import { fmtTime, pct, tone } from "./useSimPortfolio";

const VERDICT_CLS: Record<string, string> = { 支持: "text-(--price-up)", 不支持: "text-(--price-down)" };

/** 每檔模擬持股「為什麼買、為什麼還抱著」：下單當下存的紀錄，點開看各面向、價位與資料來源。 */
export default function HoldingBasisList({ holdings }: { holdings: SimHoldingView[] }) {
  if (holdings.length === 0) return null;
  return (
    <div className="mt-5">
      <h3 className="font-medium">為什麼買、為什麼還抱著</h3>
      <p className="mt-1 text-[12px] text-(--text-muted)">內容是下單當下存的紀錄，不是事後補寫。買得到起漲股是照評等規則選到的結果，其他檔也可能虧損。</p>
      <ul className="mt-2 divide-y divide-(--gridline) border-y border-(--gridline)">
        {holdings.map((h) => (
          <li key={h.symbol} className="py-2 text-sm [overflow-wrap:anywhere]">
            <details>
              <summary className="cursor-pointer">
                <span className="font-medium">{h.name}</span> <span className="text-(--text-muted) tabular-nums">{h.symbol}</span>
                <span className={`ml-2 tabular-nums ${tone(h.pnlPct)}`}>{pct(h.pnlPct)}</span>
                <span className="mt-0.5 block text-[13px] text-(--text-secondary)">{h.reason ?? "買進紀錄較早，沒有保存理由文字"}</span>
              </summary>
              {h.basis ? <Basis h={h} /> : <p className="mt-2 text-[13px] text-(--text-muted)">詳細紀錄暫時讀不到，請稍後重新整理。</p>}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Basis({ h }: { h: SimHoldingView }) {
  const b = h.basis!;
  return (
    <div className="mt-2 space-y-3 text-[13px] leading-relaxed text-(--text-secondary)">
      {b.buys.map((t) => (
        <div key={t.at}>
          <div className="font-medium text-(--text-primary)">
            {fmtTime(t.at)} {t.kind} {t.shares.toLocaleString("en-US")} 股 @ {t.price}
          </div>
          <div>當時評等：{t.label}</div>
          <div>觸發條件：{t.reason}</div>
          {t.facets ? (
            <div>
              各面向（支持 {t.supportCount}、不支持 {t.againstCount}）：
              {Object.entries(t.facets).map(([k, v], i) => (
                <span key={k}>
                  {i > 0 && "、"}
                  {k} <span className={VERDICT_CLS[v] ?? ""}>{v}</span>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-(--text-muted)">這筆沒有保存各面向快照。</div>
          )}
          {(t.zone || t.exit != null) && (
            <div>
              當時價位：{t.zone ? `買點 ${t.zone.low}～${t.zone.high}` : ""}
              {t.zone && t.exit != null ? "、" : ""}
              {t.exit != null ? `跌破 ${t.exit} 出場` : ""}
            </div>
          )}
          {(t.riskNote || t.marketNote) && <div>反方理由：{[t.riskNote, t.marketNote].filter(Boolean).join("；")}</div>}
        </div>
      ))}
      <div>
        <span className={b.stillValid ? "" : "text-(--price-down)"}>目前訊號：{b.stillValidNote}</span>
        {b.latest && (
          <div>
            最近檢視（{fmtTime(b.latest.at)}）：{b.latest.label}
            {b.latest.action !== "—" ? `，${b.latest.action}` : ""}。{b.latest.why !== "—" ? b.latest.why : ""}
          </div>
        )}
      </div>
      <div className="text-[12px] text-(--text-muted)">
        資料來源：
        {Object.entries(b.sources).map(([k, v]) => `${k}＝${v}`).join("；")}
      </div>
    </div>
  );
}
