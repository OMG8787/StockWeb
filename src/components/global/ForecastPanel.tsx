"use client";

import { useState } from "react";
import type { getLinkageForecastView } from "@/lib/global/linkageForecastView";
import type { LinkageImpact } from "@/lib/global/linkageForecast";
import type { predictionsReport } from "@/lib/predictions/ledger";
import { LoadState, Panel, useJson } from "./shared";

type View = Awaited<ReturnType<typeof getLinkageForecastView>>;
type Report = Awaited<ReturnType<typeof predictionsReport>>;

const pct = (x: number | null) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const DIR = { up: "上漲", down: "下跌" } as const;
const SOURCE = { system: "系統", muse: "小奧（Muse）" } as const;
const KIND = { all: "全部", linkage: "跨指數連動", "rrg-rotation": "類股輪動", stock: "個股" } as const;
const TRIG: Record<string, string> = { bigMove: "大漲跌後", maBreak: "突破均線後" };
const QUAD: Record<string, string> = { leading: "進入領先", weakening: "進入轉弱", lagging: "進入落後", improving: "進入改善" };

const IMPACT_SHOW = 12;

function ImpactList({ items }: { items: Array<LinkageImpact & { type?: string }> }) {
  if (items.length === 0) return <p className="text-[13px] text-(--text-secondary)">回測沒有找到穩定牽動的資產。</p>;
  return (
    <ul className="space-y-1 text-[13px]">
      {items.slice(0, IMPACT_SHOW).map((x, i) => (
        <li key={`${x.target}-${x.horizon}-${x.type}-${i}`}>
          <span className={`mr-1 rounded px-1 text-[11px] ${x.verified ? "bg-(--accent) text-white" : "border border-(--gridline) text-(--text-muted)"}`}>{x.verified ? "已驗證" : "未驗證"}</span>
          {x.type && <span className="mr-1 text-[11px] text-(--text-muted)">{TRIG[x.type]}</span>}
          <span className={x.expect === "up" ? "text-(--price-up)" : "text-(--price-down)"}>{x.targetName} {DIR[x.expect]}</span>
          <span className="text-(--text-secondary)">
            {" "}
            · {x.horizon} 個交易日內 · 命中 {pct(x.hitRate)}（基準 {pct(x.baseRate)}、{x.sampleSize ?? 0} 次）
            {x.expectedMove != null ? ` · 平均 ${x.expectedMove > 0 ? "+" : ""}${x.expectedMove.toFixed(2)}%` : ""}
          </span>
        </li>
      ))}
      {items.length > IMPACT_SHOW && <li className="text-[12px] text-(--text-muted)">還有 {items.length - IMPACT_SHOW} 條（完整清單見 GET /api/global/linkage-forecast）</li>}
    </ul>
  );
}

/**
 * 全球市場「🔗 連動預測」：關係庫、今日異動牽動清單、模擬某指數異動、系統與小奧雙方預測與計分（程式計算、不用 AI）。
 * 2026-12-26 使用者（Muse 轉述）：「哪個指數變化會牽動哪個、哪個開始動會影響誰，要能預測、回測」；布告欄定案雙方都預測、看誰準。
 */
export default function ForecastPanel() {
  const [asset, setAsset] = useState("vix");
  const [dir, setDir] = useState<"up" | "down">("up");
  const [move, setMove] = useState("");
  const { data, error, retry } = useJson<View>(`/api/global/linkage-forecast?asset=${asset}&dir=${dir}${move && Number(move) ? `&move=${Number(move)}` : ""}`);
  const rep = useJson<Report>("/api/global/predictions");
  if (!data) return <LoadState error={error} retry={retry} height="h-96" />;
  const m = data.meta;
  return (
    <div className="space-y-4">
      <Panel title="今日異動與牽動" note={data.note}>
        <p className="mb-2 text-[13px] text-(--text-secondary)">
          回測 {m.combos} 組「誰先動 → 牽動誰」：樣本內候選 {m.candidates} 條、2019 年起樣本外驗證通過 {m.verified} 條（同源配對 {m.sameSourcePairs} 組已排除）。以已收盤的資料判斷。
        </p>
        {data.anomalyNote && <p className="mb-2 text-sm">{data.anomalyNote}</p>}
        {data.dataError ? (
          <p className="text-sm text-(--price-down)">{data.dataError}</p>
        ) : data.anomalies.length === 0 ? null : (
          <ul className="space-y-3">
            {data.anomalies.map((a) => (
              <li key={`${a.key}-${a.trigger.type}-${a.date}`} className="rounded-xl border border-(--gridline) p-3">
                <p className="mb-1 text-sm font-bold">{a.text}</p>
                <ImpactList items={a.impacts} />
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="模擬指數異動" note="選一個資產與方向，看歷史上它大動之後會牽動誰（兩種異動都列）。">
        <div className="mb-3 flex flex-wrap gap-2 text-sm">
          <select value={asset} onChange={(e) => setAsset(e.target.value)} className="rounded-lg border border-(--gridline) bg-(--surface-1) px-2 py-1" aria-label="資產">
            {data.assets.map((a) => (
              <option key={a.key} value={a.key}>
                {a.name}
              </option>
            ))}
          </select>
          {(["up", "down"] as const).map((d) => (
            <button key={d} type="button" onClick={() => setDir(d)} className={`rounded-full px-3 py-1 ${dir === d ? "bg-(--accent) text-white" : "ring-1 ring-(--gridline)"}`}>
              大{d === "up" ? "漲" : "跌"}
            </button>
          ))}
          <label className="flex items-center gap-1">
            或輸入漲跌幅
            <input type="number" step="0.1" value={move} onChange={(e) => setMove(e.target.value)} placeholder="-2.3" className="w-20 rounded-lg border border-(--gridline) bg-(--surface-1) px-2 py-1" />
            %（殖利率填百分點）
          </label>
        </div>
        {data.simulate?.grade && <p className="mb-2 text-[13px]">{data.simulate.grade.text}</p>}
        {data.simulate && (data.simulate.grade?.types.length !== 0) && <ImpactList items={data.simulate.impacts} />}
      </Panel>

      <Panel title="雙方預測與計分" note={rep.data?.note}>
        {!rep.data ? (
          <LoadState error={rep.error} retry={rep.retry} height="h-40" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="text-(--text-muted)">
                  <tr>
                    <th className="py-1 text-left">來源</th>
                    <th className="text-left">類別</th>
                    <th className="text-right">預測</th>
                    <th className="text-right">已計分</th>
                    <th className="text-right">方向正確率</th>
                    <th className="text-right">命中率</th>
                  </tr>
                </thead>
                <tbody>
                  {rep.data.summary.bySource
                    .filter((s) => s.total > 0 || s.kind === "all")
                    .map((s) => (
                      <tr key={`${s.source}-${s.kind}`} className="border-t border-(--gridline)">
                        <td className="py-1">{SOURCE[s.source]}</td>
                        <td>{KIND[s.kind]}</td>
                        <td className="text-right">{s.total}</td>
                        <td className="text-right">
                          {s.scored}
                          {s.smallSample && <span className="ml-1 text-[11px] text-(--text-muted)">樣本少</span>}
                        </td>
                        <td className="text-right">{s.directionAccuracy == null ? "—" : `${s.directionAccuracy}%`}</td>
                        <td className="text-right">{s.hitRate == null ? "—" : `${s.hitRate}%`}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[12px] text-(--text-muted)">
              最近 {rep.data.summary.days} 天；同一題雙方都有預測 {rep.data.summary.headToHead.count} 題、已計分 {rep.data.summary.headToHead.scored} 題（系統答對 {rep.data.summary.headToHead.systemCorrect}、小奧答對 {rep.data.summary.headToHead.museCorrect}）。
              {rep.data.summary.stockVsRating.scored > 0 &&
                `個股預測已計分 ${rep.data.summary.stockVsRating.scored} 題：小奧方向答對 ${rep.data.summary.stockVsRating.museCorrect}、同一時間的本站評等答對 ${rep.data.summary.stockVsRating.systemCorrect}${rep.data.summary.stockVsRating.smallSample ? "（樣本少，僅供參考）" : ""}。`}
            </p>
            <ul className="mt-3 space-y-2 text-[13px]">
              {rep.data.predictions.slice(0, 40).map((p) => (
                <li key={`${p.source}-${p.date}-${p.id}`} className="rounded-lg border border-(--gridline) p-2">
                  <p>
                    <span className="mr-1 text-[11px] text-(--text-muted)">{p.date}</span>
                    <b>{SOURCE[p.source]}</b>：{p.targetName}{" "}
                    {p.kind === "stock" && <span className="text-(--text-muted)">（{p.target}）</span>}
                    {p.kind === "linkage" || p.kind === "stock"
                      ? `${p.horizon} 個交易日內${DIR[p.expect as "up" | "down"] ?? p.expect}${p.expectedMove != null ? ` ${p.expectedMove > 0 ? "+" : ""}${p.expectedMove}%` : ""}`
                      : `下週${QUAD[p.expect] ?? p.expect}`}
                    {p.hitRate != null && <span className="text-(--text-secondary)">（歷史命中 {pct(p.hitRate)}、基準 {pct(p.baseRate)}、{p.sampleSize} 次）</span>}
                    {"　"}
                    {p.score ? (
                      <span className={p.score.directionCorrect ? "text-(--price-up)" : "text-(--price-down)"}>
                        {p.score.directionCorrect ? "✔ 方向正確" : "✘ 方向錯誤"}
                        {typeof p.score.actual === "number" ? `（實際 ${p.score.actual > 0 ? "+" : ""}${p.score.actual.toFixed(2)}）` : `（實際 ${QUAD[p.score.actual]?.replace("進入", "") ?? p.score.actual}）`}
                      </span>
                    ) : (
                      <span className="text-(--text-muted)">待計分</span>
                    )}
                  </p>
                  {p.systemRating && (
                    <p className="text-[12px]">
                      同時間本站評等：<b>{p.systemRating.label}</b>（支持 {p.systemRating.supportCount}、不支持 {p.systemRating.againstCount}
                      {p.systemRating.confidence ? `、${p.systemRating.confidence}` : ""}，寫入時價格 {p.systemRating.price}）
                      {p.score?.systemCorrect != null && (
                        <span className={p.score.systemCorrect ? "text-(--price-up)" : "text-(--price-down)"}>{p.score.systemCorrect ? "　評等 ✔" : "　評等 ✘"}</span>
                      )}
                    </p>
                  )}
                  <p className="text-[12px] text-(--text-secondary)">{p.basis}</p>
                </li>
              ))}
              {rep.data.predictions.length === 0 && <li className="text-(--text-secondary)">最近 14 天還沒有預測。系統每個交易日台北早上 8:00～8:25 產生一次（沒有達門檻的異動那天就沒有連動預測）。</li>}
            </ul>
          </>
        )}
      </Panel>

      <Panel title="連動關係庫" note="2019 年起日漲跌的相關係數：同日＝同一天一起動；領先 N 日＝先動資產今天的變化跟後動資產 N 天後的變化。同源＝同一市場或互相計算出來的資產，不當預測。">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-(--text-muted)">
              <tr>
                <th className="py-1 text-left">先動 → 後動</th>
                <th className="text-right">同日</th>
                <th className="text-right">領先 1 日</th>
                <th className="text-right">領先 2 日</th>
                <th className="text-right">領先 3 日</th>
                <th className="text-right">已驗證規則</th>
              </tr>
            </thead>
            <tbody>
              {data.pairs
                .filter((p) => p.leader === asset)
                .sort((a, b) => Math.abs(b.lead[0] ?? 0) - Math.abs(a.lead[0] ?? 0))
                .map((p) => (
                  <tr key={`${p.leader}-${p.target}`} className="border-t border-(--gridline)">
                    <td className="py-1">
                      {p.leaderName} → {p.targetName}
                      {p.sameSource && <span className="ml-1 text-[11px] text-(--text-muted)">同源</span>}
                    </td>
                    <td className="text-right">{p.sync ?? "—"}</td>
                    {p.lead.map((v, i) => (
                      <td key={i} className={`text-right ${p.bestLead === i + 1 ? "font-bold" : ""}`}>
                        {v ?? "—"}
                      </td>
                    ))}
                    <td className="text-right">{p.verifiedRules || ""}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
