"use client";

import { useState } from "react";
import SectorHeatmapPanel from "./SectorHeatmapPanel";
import SectorRrgPanel from "./SectorRrgPanel";
import InstiRankPanel from "./InstiRankPanel";

const TABS = [
  { id: "heatmap", label: "🍬 類股熱力圖" },
  { id: "rrg", label: "🔄 類股輪動" },
  { id: "insti", label: "🏦 法人雙榜" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** /market「市場熱度」：類股熱力圖、類股輪動（RRG）、法人買賣超雙榜三個分頁。 */
export default function MarketHeatClient() {
  const [tab, setTab] = useState<TabId>("heatmap");
  return (
    <div className="space-y-4 pb-24">
      <div>
        <h1 className="text-2xl font-bold">市場熱度</h1>
        <p className="mt-1 text-sm text-(--text-muted)">一眼看今天資金往哪個類股跑、哪些類股正在輪動轉強、三大法人在買賣什麼。資料皆來自證交所／櫃買中心公開資料，僅描述市場現況，不是買賣建議。</p>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="市場熱度分頁">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm transition-colors motion-reduce:transition-none ${tab === t.id ? "bg-(--accent) font-semibold text-white shadow-(--shadow-soft)" : "bg-(--surface-1) text-(--text-secondary) ring-1 ring-(--gridline) hover:bg-(--gridline)"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "heatmap" && <SectorHeatmapPanel />}
        {tab === "rrg" && <SectorRrgPanel />}
        {tab === "insti" && <InstiRankPanel />}
      </div>
    </div>
  );
}
