/**
 * 儀表的純計算（不含畫面），讓 GaugeDial／GaugeCard／測試共用同一套換算。
 * 分數、等級都由資料層算好（src/lib/indicators），這裡只負責「分數→指針角度／色段」。
 */

/** 五段糖果色（低→高）：0~20、20~40、40~60、60~80、80~100。 */
export const GAUGE_SEGMENT_COLORS = [
  "var(--candy-sky)",
  "var(--candy-mint)",
  "var(--candy-lemon)",
  "var(--candy-peach)",
  "var(--candy-pink)",
] as const;

/** 分數夾到 0～100；null／NaN 回 null（畫面顯示「資料暫缺」）。 */
export function clampScore(score: number | null | undefined): number | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  return Math.min(100, Math.max(0, score));
}

/** 分數→指針角度：0 分指向最左（-90°）、50 分朝正上（0°）、100 分最右（+90°）。null 停在正上方。 */
export function scoreToAngle(score: number | null | undefined): number {
  const s = clampScore(score);
  if (s === null) return 0;
  return (s / 100) * 180 - 90;
}

/** 分數落在第幾段（0～4）；null 回 -1。100 分算最後一段。 */
export function scoreToSegment(score: number | null | undefined): number {
  const s = clampScore(score);
  if (s === null) return -1;
  return Math.min(4, Math.floor(s / 20));
}

/**
 * 半圓弧上一段的 SVG path（圓心 cx,cy、半徑 r；角度用「分數」0～100 表示起訖）。
 * 分數 0 在左（180°）、100 在右（0°），弧線往上凸。
 */
export function arcPath(cx: number, cy: number, r: number, fromScore: number, toScore: number): string {
  const toXY = (score: number) => {
    const rad = Math.PI - (score / 100) * Math.PI;
    return [cx + r * Math.cos(rad), cy - r * Math.sin(rad)] as const;
  };
  const [x1, y1] = toXY(fromScore);
  const [x2, y2] = toXY(toScore);
  const f = (n: number) => Math.round(n * 100) / 100;
  return `M ${f(x1)} ${f(y1)} A ${r} ${r} 0 0 1 ${f(x2)} ${f(y2)}`;
}

/** 從資料層給的顯示文字（例如「37,927.16」「13.44%」）推出小數位數，讓跳動中的數字跟最後文字一致。 */
export function decimalsOf(text: string | undefined): number {
  if (!text) return 0;
  const m = text.match(/\d[\d,]*(?:\.(\d+))?/);
  return m?.[1]?.length ?? 0;
}
