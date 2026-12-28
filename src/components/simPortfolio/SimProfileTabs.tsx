"use client";

import { SIM_PROFILE_IDS, SIM_PROFILES, type SimProfileId } from "@/lib/simPortfolio/profiles";

/** 積極派／保守派／Muse 提案切換（首頁卡片與 /portfolio 共用；2026-12-28 使用者要各路線各自看買什麼）。 */
export default function SimProfileTabs({ value, onChange }: { value: SimProfileId; onChange: (p: SimProfileId) => void }) {
  return (
    <div role="tablist" aria-label="AI 模擬組合路線" className="inline-flex rounded-md border border-(--gridline) p-0.5 text-sm">
      {SIM_PROFILE_IDS.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={value === id}
          onClick={() => onChange(id)}
          className={`rounded px-3 py-1 ${value === id ? "bg-(--accent) text-white" : "text-(--text-secondary) hover:text-(--text-primary)"}`}
        >
          {SIM_PROFILES[id].label}
        </button>
      ))}
    </div>
  );
}
