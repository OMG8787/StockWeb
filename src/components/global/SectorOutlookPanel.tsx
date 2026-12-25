"use client";

import type { MacroSectorOutlook } from "@/lib/global/macroSector";
import { pctTextClass } from "@/components/market/marketFormat";
import { LoadState, Panel, useJson } from "./shared";

const fmt = (v: number | null, unit: string) =>
  v == null ? "—" : `${v > 0 ? "+" : ""}${Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)}${unit === "%" ? "%" : ` ${unit}`}`;
const STATE = { up: "大漲", down: "大跌" } as const;
const TONE_CLASS = { 偏強: "text-(--price-up)", 偏弱: "text-(--price-down)", 訊號分歧: "text-(--text-secondary)" } as const;

/**
 * 全球市場「🔮 產業推估」：數據變化 → 台股產業（本站回測規則＋最新數據，程式計算、不用 AI）。
 * 2026-12-25 使用者：「我希望UI可以看到數據……當哪個數據有哪些變化時會造成哪個產業……回測後就推估未來」。
 */
export default function SectorOutlookPanel() {
  const { data, error, retry } = useJson<MacroSectorOutlook>("/api/global/macro-sector");
  if (!data) return <LoadState error={error} retry={retry} height="h-96" />;
  return (
    <div className="space-y-4">
      <Panel title="目前的產業推估" note={data.note}>
        <p className="mb-2 text-[13px] text-(--text-secondary)">
          回測 {data.meta.pairs} 組「數據 × 產業」：嚴格驗證通過 {data.meta.verified} 條、兩段期間方向一致的參考級 {data.meta.reference} 條，其餘組合歷史上沒有穩定關係。
        </p>
        {data.outlooks.length === 0 ? (
          <p className="text-sm">目前沒有數據的變化觸發回測規則，沒有產業推估。下面可以看各數據現在離「大漲／大跌」門檻多遠。</p>
        ) : (
          <ul className="space-y-3">
            {data.outlooks.map((o) => (
              <li key={o.sector} className="rounded-xl border border-(--gridline) p-3">
                <p className="text-sm font-bold">
                  {o.name}　<span className={TONE_CLASS[o.tone]}>{o.tone}（相對大盤）</span>
                </p>
                <ul className="mt-1 space-y-1 text-[13px] text-(--text-secondary)">
                  {o.signals.map((s) => (
                    <li key={`${s.driver}-${s.dir}`}>
                      <span className={`mr-1 rounded px-1 text-[11px] ${s.level === "verified" ? "bg-(--accent) text-white" : "border border-(--gridline)"}`}>{s.level === "verified" ? "已驗證" : "參考"}</span>
                      {s.text}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="各數據現在的變化" note="變化到達門檻（歷史前／後 20％）才算大漲或大跌；門檻用 2010～2018 的資料定好後就不再調整。">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-(--gridline) text-left text-xs text-(--text-muted)">
                <th className="py-2 pr-3 font-medium">數據</th>
                <th className="px-2 text-right font-medium">最新數值</th>
                <th className="px-2 text-right font-medium">現在的變化</th>
                <th className="px-2 text-right font-medium">大跌門檻</th>
                <th className="px-2 text-right font-medium">大漲門檻</th>
                <th className="px-2 font-medium">狀態</th>
                <th className="px-2 font-medium">資料日期</th>
              </tr>
            </thead>
            <tbody>
              {data.drivers.map((d) => (
                <tr key={d.id} className="border-b border-(--gridline) align-top">
                  <th scope="row" className="py-2 pr-3 text-left font-medium">
                    {d.name}
                    <span className="block text-xs font-normal text-(--text-muted)">{d.basis}</span>
                  </th>
                  <td className="px-2 py-2 text-right tabular-nums" title={d.latest ? `${d.source.kind === "fred" ? "FRED" : "Yahoo"} ${d.source.code}，${d.latest.date}` : undefined}>{d.latest ? d.latest.value.toLocaleString("en-US", { maximumFractionDigits: 3 }) : "—"}</td>
                  <td className={`px-2 py-2 text-right tabular-nums ${pctTextClass(d.change)}`} title={d.error}>{d.error ? "抓不到" : fmt(d.change, d.unit)}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-(--text-muted)">{fmt(d.low, d.unit)}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-(--text-muted)">{fmt(d.high, d.unit)}</td>
                  <td className="px-2 py-2">{d.state ? <span className="font-semibold">{STATE[d.state]}</span> : <span className="text-(--text-muted)">平常範圍</span>}</td>
                  <td className="px-2 py-2 text-xs text-(--text-muted)">{d.asOf ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="回測找到的關係（全部）" note="不管現在有沒有觸發都列出來；「樣本外」是 2019 年以後的實際結果，比 2010～2018 更能代表現在。">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-(--gridline) text-left text-xs text-(--text-muted)">
                <th className="py-2 pr-3 font-medium">條件</th>
                <th className="px-2 font-medium">產業</th>
                <th className="px-2 text-right font-medium">2010～2018</th>
                <th className="px-2 text-right font-medium">2019 起（樣本外）</th>
                <th className="px-2 font-medium">等級</th>
                <th className="px-2 font-medium">現在</th>
              </tr>
            </thead>
            <tbody>
              {data.rules.map((r) => (
                <tr key={`${r.driver}-${r.dir}-${r.sector}`} className="border-b border-(--gridline)">
                  <td className="py-2 pr-3">{r.driverName}{STATE[r.dir]}</td>
                  <td className="px-2">{r.sectorName}</td>
                  <td className={`px-2 text-right tabular-nums ${pctTextClass(r.train.mean)}`} title={`t ${r.train.t}、方向對 ${r.train.hit}%、${r.train.n} 天`}>{fmt(r.train.mean, "%")}</td>
                  <td className={`px-2 text-right tabular-nums ${pctTextClass(r.test.mean)}`} title={`t ${r.test.t}、方向對 ${r.test.hit}%、${r.test.n} 天`}>{fmt(r.test.mean, "%")}</td>
                  <td className="px-2">{r.level === "verified" ? "已驗證" : "參考"}</td>
                  <td className="px-2">{r.active ? <span className="font-semibold">觸發中</span> : <span className="text-(--text-muted)">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-(--text-muted)">數字＝未來 20 個交易日相對加權指數多漲（＋）或少漲（－），已扣掉該產業平常的表現。完整方法與所有檢定結果見 docs/backtest/2026-12-macro-sector.md。</p>
      </Panel>
    </div>
  );
}
