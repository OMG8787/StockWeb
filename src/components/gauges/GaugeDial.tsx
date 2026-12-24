import type { GaugeLevel } from "@/lib/indicators/types";
import CountUpNumber from "./CountUpNumber";
import { GAUGE_SEGMENT_COLORS, arcPath, clampScore, scoreToAngle, scoreToSegment } from "./gaugeMath";

const CX = 100;
const CY = 100;
const R = 78;
const SEGMENTS = [0, 20, 40, 60, 80, 100];

/**
 * 半圓儀表：五段糖果色、指針從最左甩到分數位置（CSS 動畫，減少動態效果時直接停在定位）。
 * score=null 顯示「資料暫缺」、不畫指針，絕不用其他數字頂替。
 */
export default function GaugeDial({
  score,
  level,
  label,
  lowLabel = "低",
  highLabel = "高",
}: {
  score: number | null;
  level: GaugeLevel | null;
  /** 給螢幕閱讀器的名稱，例如「恐懼指數」。 */
  label: string;
  lowLabel?: string;
  highLabel?: string;
}) {
  const s = clampScore(score);
  const angle = scoreToAngle(s);
  const seg = scoreToSegment(s);
  const missing = s === null;
  return (
    <div className="flex flex-col items-center" data-gauge-missing={missing ? "true" : undefined}>
      <svg
        viewBox="0 0 200 112"
        className="w-full max-w-[11rem]"
        role="img"
        aria-label={missing ? `${label}：資料暫缺` : `${label}：${Math.round(s)} 分${level ? `，${level}` : ""}`}
      >
        <path d={arcPath(CX, CY, R, 0, 100)} fill="none" stroke="var(--gridline)" strokeWidth="22" strokeLinecap="round" />
        {SEGMENTS.slice(0, -1).map((from, i) => (
          <path
            key={from}
            d={arcPath(CX, CY, R, from + (i === 0 ? 0 : 1), SEGMENTS[i + 1] - (i === 4 ? 0 : 1))}
            fill="none"
            stroke={GAUGE_SEGMENT_COLORS[i]}
            strokeWidth={i === seg ? 18 : 14}
            strokeLinecap={i === 0 || i === 4 ? "round" : "butt"}
            opacity={missing ? 0.3 : i === seg ? 1 : 0.55}
          />
        ))}
        <text x="14" y="111" fontSize="11" fill="var(--text-muted)" textAnchor="middle">
          {lowLabel}
        </text>
        <text x="186" y="111" fontSize="11" fill="var(--text-muted)" textAnchor="middle">
          {highLabel}
        </text>
        {!missing && (
          <g className="gauge-needle" style={{ ["--needle-angle" as string]: `${angle}deg` }} data-angle={angle}>
            <path d={`M ${CX - 4.5} ${CY} L ${CX} ${CY - R + 12} L ${CX + 4.5} ${CY} Z`} fill="var(--text-primary)" />
          </g>
        )}
        <circle cx={CX} cy={CY} r="9" fill="var(--surface-2)" stroke="var(--text-primary)" strokeWidth="3" />
      </svg>
      {missing ? (
        <p className="-mt-1 text-sm font-medium text-(--text-muted)">資料暫缺</p>
      ) : (
        <p className="-mt-1 flex items-baseline gap-1.5">
          <CountUpNumber value={Math.round(s)} className="text-2xl font-bold" />
          {level && (
            <span
              className="rounded-full px-2 py-0.5 text-xs font-bold text-[#2b2540]"
              style={{ backgroundColor: GAUGE_SEGMENT_COLORS[seg] }}
            >
              {level}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
