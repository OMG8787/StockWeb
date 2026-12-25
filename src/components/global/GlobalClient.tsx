"use client";

import { useState } from "react";
import type { AssetGroup } from "@/lib/global/assets";
import CalendarPanel from "./CalendarPanel";
import ForecastPanel from "./ForecastPanel";
import LinkagePanel from "./LinkagePanel";
import MacroPanel from "./MacroPanel";
import MarketsPanel from "./MarketsPanel";
import SectorOutlookPanel from "./SectorOutlookPanel";

const EQUITY: AssetGroup[] = ["equity"];
const GOODS: AssetGroup[] = ["metal", "energy", "agri", "industrial", "crypto"];
const RATES: AssetGroup[] = ["bond", "fx", "vol"];

const TABS = [
  { id: "equity", label: "🌏 各國股市" },
  { id: "goods", label: "🛢 原物料與加密" },
  { id: "rates", label: "💱 匯率與債券" },
  { id: "linkage", label: "🔗 連動判斷" },
  { id: "forecast", label: "🔗 連動預測" },
  { id: "outlook", label: "🔮 產業推估" },
  { id: "macro", label: "🏛 總體經濟" },
  { id: "calendar", label: "📅 總經行事曆" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** 手機上從連結直接開後面的分頁時，把目前分頁捲進畫面 */
const centerTab = (el: HTMLButtonElement | null) => el?.scrollIntoView({ inline: "center", block: "nearest" });

/** /global「全球市場」 */
export default function GlobalClient({ initialTab }: { initialTab?: string }) {
  const [tab, setTab] = useState<TabId>(TABS.find((t) => t.id === initialTab)?.id ?? "equity");
  const pick = (id: TabId) => {
    setTab(id);
    window.history.replaceState(null, "", id === "equity" ? "/global" : `/global?tab=${id}`);
  };
  return (
    <div className="space-y-4 pb-24">
      <div>
        <h1 className="text-2xl font-bold">全球市場</h1>
        <p className="mt-1 text-sm text-(--text-muted)">各國股市、原物料、加密貨幣、匯率與總經數據，以及它們對台股通常是利多還是利空。這頁描述市場現況，不是買賣建議。</p>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="全球市場分頁">
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={tab === t.id ? centerTab : undefined}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => pick(t.id)}
            className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm transition-colors motion-reduce:transition-none ${tab === t.id ? "bg-(--accent) font-semibold text-white shadow-(--shadow-soft)" : "bg-(--surface-1) text-(--text-secondary) ring-1 ring-(--gridline) hover:bg-(--gridline)"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "equity" && <MarketsPanel key="equity" groups={EQUITY} title="各國股市" defaultKeys={["taiex", "spx", "sox", "n225"]} />}
        {tab === "goods" && <MarketsPanel key="goods" groups={GOODS} title="原物料與加密貨幣" defaultKeys={["taiex", "gold", "brent", "btc"]} />}
        {tab === "rates" && <MarketsPanel key="rates" groups={RATES} title="匯率、債券與恐慌指數" defaultKeys={["taiex", "dxy", "usdtwd"]} />}
        {tab === "linkage" && <LinkagePanel />}
        {tab === "forecast" && <ForecastPanel />}
        {tab === "macro" && <MacroPanel />}
        {tab === "outlook" && <SectorOutlookPanel />}
        {tab === "calendar" && <CalendarPanel />}
      </div>
    </div>
  );
}
