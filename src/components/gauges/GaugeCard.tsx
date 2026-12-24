import type { Gauge, GaugeKey } from "@/lib/indicators/types";
import { priceDirectionClass } from "@/lib/format";
import CountUpNumber from "./CountUpNumber";
import GaugeDial from "./GaugeDial";
import { GAUGE_SEGMENT_COLORS, clampScore, decimalsOf, scoreToSegment } from "./gaugeMath";

/** 儀表兩端的小字（只是方向提示，不是結論；結論看資料層的 summary）。 */
const END_LABELS: Partial<Record<GaugeKey, [string, string]>> = {
  fear: ["恐懼", "貪婪"],
  retail: ["冷清", "積極"],
  mainForce: ["偏賣", "偏買"],
  relStrength: ["弱", "強"],
};

/**
 * 一張儀表卡：名稱、半圓儀表、主要數字（跳動）、較上期變化、一句話解說、資料時間＋頻率＋來源，
 * 有組成項目時可展開看。所有文字與分數都來自資料層（Gauge），這裡不重算。
 * 變化值只有「大盤指數」照台股慣例紅漲綠跌；其他指標（使用率、分數）的升降不代表股價漲跌，用中性色。
 */
export default function GaugeCard({ gauge, compact = false }: { gauge: Gauge; compact?: boolean }) {
  const [low, high] = END_LABELS[gauge.key] ?? ["低", "高"];
  const changeClass =
    gauge.change && gauge.key === "index" ? priceDirectionClass(gauge.change.value) : "text-(--text-secondary)";
  const seg = scoreToSegment(clampScore(gauge.score));
  return (
    <div
      className="candy-lift flex h-full flex-col rounded-xl border border-(--gridline) bg-(--surface-1) p-3 sm:p-4"
      data-gauge-key={gauge.key}
    >
      <div className="flex items-center gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-bold leading-tight">
          <span
            aria-hidden
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: seg >= 0 ? GAUGE_SEGMENT_COLORS[seg] : "var(--gridline)" }}
          />
          <span>{gauge.label}</span>
        </h3>
      </div>

      <div className="mt-1">
        <GaugeDial score={gauge.score} level={gauge.level} label={gauge.label} lowLabel={low} highLabel={high} />
      </div>

      {(gauge.raw || gauge.change) && (
        <p className="mt-1 flex flex-wrap items-baseline justify-center gap-x-2 text-center">
          {gauge.raw && (
            <span className="text-base font-bold">
              {Number.isFinite(gauge.raw.value) ? (
                <CountUpNumber value={gauge.raw.value} finalText={gauge.raw.text} decimals={decimalsOf(gauge.raw.text)} />
              ) : (
                <span className="tabular-nums">{gauge.raw.text}</span>
              )}
            </span>
          )}
          {gauge.change && (
            <span className={`text-xs font-medium tabular-nums ${changeClass}`}>
              {gauge.change.value > 0 ? "▲" : gauge.change.value < 0 ? "▼" : "–"} {gauge.change.text}
            </span>
          )}
        </p>
      )}

      {!compact && <p className="mt-2 text-[13px] leading-snug text-(--text-secondary)">{gauge.summary}</p>}
      {!compact && gauge.impact && (
        <p className="mt-1.5 text-[13px] leading-snug">
          <b>{gauge.impact.tone}</b>（{gauge.impact.target}）：{gauge.impact.text}
        </p>
      )}

      {gauge.components && gauge.components.length > 0 && (
        <details className="group mt-2 text-[13px]">
          <summary className="cursor-pointer list-none text-(--accent) select-none hover:underline">
            <span className="inline-block transition-transform group-open:rotate-90" aria-hidden>
              ▸
            </span>{" "}
            看組成（{gauge.components.length} 項）
          </summary>
          <ul className="mt-2 space-y-1.5">
            {gauge.components.map((c) => {
              const cs = clampScore(c.score);
              const cseg = scoreToSegment(cs);
              return (
                <li key={c.label}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-(--text-secondary)">{c.label}</span>
                    <span className="tabular-nums text-xs">{cs === null ? "暫缺" : Math.round(cs)}</span>
                  </div>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-(--gridline)">
                    {cs !== null && (
                      <div className="h-full rounded-full" style={{ width: `${cs}%`, backgroundColor: GAUGE_SEGMENT_COLORS[cseg] }} />
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-(--text-muted)">{c.text}</p>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      <p className="mt-auto pt-2 text-[11px] leading-snug text-(--text-muted)">
        {gauge.asOf ? `資料 ${gauge.asOf}` : "資料時間未知"} · {gauge.frequency} · {gauge.source}
      </p>
    </div>
  );
}
