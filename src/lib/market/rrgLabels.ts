/**
 * RRG 類股名稱的標籤避讓（純函式，有測試）：依優先順序一個個放，每個標籤試右、左、上、下、斜角，
 * 再試拉遠一點（畫引線）；跟已放的標籤、任何類股的最新點、保留區重疊或超出繪圖區就換下一個位置。
 * 全部都放不下就不標（滑過或點下方名稱仍看得到），寧可少標也不疊在一起。
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelInput {
  name: string;
  /** 最新一點的畫布座標 */
  x: number;
  y: number;
}

export interface LabelPlacement {
  name: string;
  /** SVG text 的 x（依 anchor 對齊）與基線 y */
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  box: Box;
  /** 離點較遠、要畫引線 */
  leader: boolean;
}

/** 中文約 1em 寬、英數約 0.6em */
export function labelWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const ch of text) em += ch.charCodeAt(0) > 0x2e7f ? 1 : 0.6;
  return em * fontSize;
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 單一標籤在某方向、某距離的位置。dx／dy＝-1、0、1 */
function candidate(p: LabelInput, fontSize: number, dx: number, dy: number, gap: number): Omit<LabelPlacement, "leader"> {
  const w = labelWidth(p.name, fontSize);
  const h = fontSize;
  const left = dx > 0 ? p.x + gap : dx < 0 ? p.x - gap - w : p.x - w / 2;
  const top = dy > 0 ? p.y + gap : dy < 0 ? p.y - gap - h : p.y - h / 2;
  const anchor = dx > 0 ? "start" : dx < 0 ? "end" : "middle";
  return { name: p.name, x: dx > 0 ? left : dx < 0 ? left + w : p.x, y: top + h * 0.85, anchor, box: { x: left, y: top, w, h } };
}

const DIRECTIONS: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 1],
  [-1, -1],
  [-1, 1],
];
/** 由近到遠；第一圈貼著點，之後的要畫引線 */
const GAPS = [7, 18, 30];

/** points 依優先順序排（前面的先放）。回傳放得下的標籤。 */
export function placeLabels(points: LabelInput[], fontSize: number, bounds: Box, reserved: Box[] = [], dotRadius = 6): Map<string, LabelPlacement> {
  const obstacles: Box[] = [...reserved, ...points.map((p) => ({ x: p.x - dotRadius, y: p.y - dotRadius, w: dotRadius * 2, h: dotRadius * 2 }))];
  const out = new Map<string, LabelPlacement>();
  for (const p of points) {
    search: for (const [ring, gap] of GAPS.entries()) {
      for (const [dx, dy] of DIRECTIONS) {
        const c = candidate(p, fontSize, dx, dy, gap);
        const b = c.box;
        if (b.x < bounds.x || b.y < bounds.y || b.x + b.w > bounds.x + bounds.w || b.y + b.h > bounds.y + bounds.h) continue;
        if (obstacles.some((o) => boxesOverlap(o, b))) continue;
        out.set(p.name, { ...c, leader: ring > 0 });
        obstacles.push(b);
        break search;
      }
    }
  }
  return out;
}
