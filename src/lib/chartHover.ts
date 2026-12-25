/** 圖表滑過提示的純計算（畫面在 components/charts/ChartHover.tsx）。座標一律用呼叫端給的同一套單位。 */

export interface XY {
  x: number;
  y?: number;
}

/**
 * 找離游標最近的點，回傳索引；沒有點回傳 -1。
 * "x"：時間序列只比橫向距離；"xy"：散點圖比直線距離，超過 maxDist 視為沒指到任何點。
 */
export function nearestPoint(points: readonly XY[], at: { x: number; y: number }, mode: "x" | "xy", maxDist = Infinity): number {
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const d = mode === "x" ? Math.abs(p.x - at.x) : Math.hypot(p.x - at.x, (p.y ?? 0) - at.y);
    if (d < bestDist) {
      best = i;
      bestDist = d;
    }
  }
  return bestDist <= maxDist ? best : -1;
}

/**
 * 決定小框位置（相對圖表左上角）：預設在游標右側，放不下就翻到左側，再夾在看得到的左右範圍內；
 * 上下夾在圖表內，圖表比小框矮（迷你走勢圖）時改放在圖表上方。
 */
export function placeTooltip(
  cursor: { x: number; y: number },
  tip: { w: number; h: number },
  box: { h: number; minX: number; maxX: number },
  gap = 12,
): { left: number; top: number } {
  let left = cursor.x + gap;
  if (left + tip.w > box.maxX) left = cursor.x - gap - tip.w;
  left = Math.max(box.minX, Math.min(left, box.maxX - tip.w));
  const top = tip.h > box.h ? -tip.h - 4 : Math.max(0, Math.min(cursor.y - tip.h / 2, box.h - tip.h));
  return { left, top };
}
