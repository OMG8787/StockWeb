"use client";

import { useState } from "react";
import type { GlobalItem, GlobalMarkets } from "@/lib/global/markets";
import { ASSET_GROUPS, type AssetGroup } from "@/lib/global/assets";
import { pctTextClass } from "@/components/market/marketFormat";
import OverlayPanel from "./OverlayPanel";
import RankBars from "./RankBars";
import { Chips, LoadState, Panel, ToneBadge, fmtChange, fmtPrice, fmtTaipei, useJson } from "./shared";

const PERIODS = [
  { id: "d1", label: "今天" },
  { id: "w1", label: "1 週" },
  { id: "m1", label: "1 個月" },
  { id: "m3", label: "3 個月" },
  { id: "m6", label: "6 個月" },
  { id: "y1", label: "1 年" },
] as const;
type Period = (typeof PERIODS)[number]["id"];

const valueOf = (i: GlobalItem, p: Period) => (p === "d1" ? i.change : i.changes[p]);

/** 一組市場（各國股市／原物料與加密／匯率債券）：排行條圖＋走勢疊圖＋明細表 */
export default function MarketsPanel({ groups, title, defaultKeys }: { groups: AssetGroup[]; title: string; defaultKeys: string[] }) {
  const { data, error, retry } = useJson<GlobalMarkets>("/api/global/markets");
  const [period, setPeriod] = useState<Period>("d1");
  const [group, setGroup] = useState<AssetGroup | "all">("all");
  if (!data) return <LoadState error={error} retry={retry} height="h-96" />;

  const items = data.items.filter((i) => groups.includes(i.group) && (group === "all" || i.group === group));
  // 殖利率的單位是百分點，不能跟漲跌幅排在同一張圖
  const rank = (rate: boolean) =>
    items
      .filter((i) => i.isRate === rate && valueOf(i, period) != null)
      .sort((a, b) => valueOf(b, period)! - valueOf(a, period)!)
      .map((i) => ({ key: i.key, name: i.name, value: valueOf(i, period)!, isRate: i.isRate, hint: `${i.name} ${fmtPrice(i)} ${i.currency}` }));
  const pctRows = rank(false);
  const rateRows = rank(true);
  const missing = data.missing;

  return (
    <div className="space-y-4">
      <Panel title={`${title}漲跌排行`} note={`${data.note} 更新於 ${fmtTaipei(data.generatedAt)}。`}>
        <div className="mb-3 space-y-2">
          <Chips options={PERIODS} value={period} onChange={setPeriod} label="期間" />
          {groups.length > 1 && (
            <Chips options={[{ id: "all" as const, label: "全部" }, ...groups.map((g) => ({ id: g, label: ASSET_GROUPS[g] }))]} value={group} onChange={setGroup} label="類別" />
          )}
        </div>
        {pctRows.length > 0 && <RankBars rows={pctRows} />}
        {rateRows.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-1 text-sm font-semibold">殖利率變化</h3>
            <RankBars rows={rateRows} />
          </div>
        )}
        {missing.length > 0 && <p className="mt-2 text-xs text-(--text-muted)">暫時抓不到：{missing.join("、")}</p>}
      </Panel>

      <OverlayPanel items={data.items} options={data.items.filter((i) => groups.includes(i.group) || i.key === "taiex")} defaultKeys={defaultKeys} />

      <Panel title="明細" note="時間是台北時間。「對台股」是今天這個變動通常的影響；「跟加權」是近一年每 5 日變化的相關係數，越接近 1 越常同方向。">
        {/* 手機：一項一張卡片（2026-12-31 使用者：每頁都要手機版；表格 56rem 寬只看得到前三欄）；md 以上照舊表格 */}
        <ul className="space-y-2 md:hidden">
          {items.map((i) => (
            <li key={i.key} className="rounded-lg border border-(--gridline) p-3 text-[13px] tabular-nums">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium">{i.name}</div>
                  {i.contract && <div className="text-xs text-(--text-muted)">{i.contract.month.replace("-", "/")} 合約・{i.contract.symbol.split(".")[0]}</div>}
                  <div className="text-xs text-(--text-muted)">{i.status}・{fmtTaipei(i.tradeTime)}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="whitespace-nowrap font-medium">{fmtPrice(i)}</div>
                  <div className="text-xs text-(--text-muted)">{i.isRate ? "" : i.group === "equity" ? `${i.unit}・${i.currency}` : i.unit || i.currency}</div>
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                {PERIODS.map((p) => (
                  <span key={p.id} className="whitespace-nowrap">
                    <span className="text-(--text-muted)">{p.label} </span>
                    <span className={pctTextClass(valueOf(i, p.id))}>{fmtChange(valueOf(i, p.id)).replace(i.isRate ? "%" : "", "")}</span>
                  </span>
                ))}
              </div>
              {i.twImpact && (
                <div className="mt-1.5 text-xs">
                  <span className="text-(--text-muted)">對台股 </span>
                  <ToneBadge tone={i.twImpact.tone} />
                  <span className="ml-1 text-(--text-muted)">{i.twImpact.text}</span>
                </div>
              )}
              {i.twCorrelation != null && (
                <div className="mt-0.5 text-xs text-(--text-muted)">
                  跟加權 {i.twCorrelation.toFixed(2)}{i.twCorrelationText ? `（${i.twCorrelationText}）` : ""}
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[56rem] text-[13px] tabular-nums">
            <thead>
              <tr className="border-b border-(--gridline) text-left text-(--text-muted)">
                <th className="sticky left-0 bg-(--surface-1) py-2 pr-3 font-medium">名稱</th>
                <th className="px-2 text-right font-medium">現價</th>
                {PERIODS.map((p) => (
                  <th key={p.id} className="px-2 text-right font-medium">{p.label}</th>
                ))}
                <th className="px-2 font-medium">狀態</th>
                <th className="px-2 font-medium">對台股</th>
                <th className="px-2 font-medium">跟加權</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.key} className="border-b border-(--gridline) align-top">
                  <th scope="row" className="sticky left-0 whitespace-nowrap bg-(--surface-1) py-2 pr-3 text-left font-medium">
                    {i.name}
                    {i.contract && <span className="block text-xs font-normal text-(--text-muted)" title={i.contract.expires ? `到期日 ${i.contract.expires}` : undefined}>{i.contract.month.replace("-", "/")} 合約・{i.contract.symbol.split(".")[0]}</span>}
                  </th>
                  <td className="whitespace-nowrap px-2 py-2 text-right">
                    {fmtPrice(i)}
                    <span className="block text-xs text-(--text-muted)">{i.isRate ? "" : i.group === "equity" ? `${i.unit}・${i.currency}` : i.unit || i.currency}</span>
                  </td>
                  {PERIODS.map((p) => (
                    <td key={p.id} className={`whitespace-nowrap px-2 py-2 text-right ${pctTextClass(valueOf(i, p.id))}`}>{fmtChange(valueOf(i, p.id)).replace(i.isRate ? "%" : "", "")}</td>
                  ))}
                  <td className="whitespace-nowrap px-2 py-2">
                    {i.status}
                    <span className="block text-xs text-(--text-muted)">{fmtTaipei(i.tradeTime)}</span>
                  </td>
                  <td className="min-w-32 px-2 py-2">
                    {i.twImpact ? (
                      <>
                        <ToneBadge tone={i.twImpact.tone} />
                        <span className="mt-0.5 block text-xs text-(--text-muted)">{i.twImpact.text}</span>
                      </>
                    ) : "—"}
                  </td>
                  <td className="px-2 py-2">
                    {i.twCorrelation == null ? "—" : i.twCorrelation.toFixed(2)}
                    <span className="block text-xs text-(--text-muted)">{i.twCorrelationText}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
