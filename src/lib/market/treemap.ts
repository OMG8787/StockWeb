/**
 * Squarified treemap 版面（純函式，熱力圖畫面用）。
 *
 * 演算法來源：Bruls, Huizing & van Wijk,「Squarified Treemaps」, Proc. Joint Eurographics/IEEE
 * TCVG Symposium on Visualization 2000, pp. 33–42（https://www.win.tue.nl/~vanwijk/stm.pdf）。
 * 做法：值由大到小排序、等比換算成面積；沿著矩形「較短的那一邊」逐一把方塊放進同一列，
 * 只要加入下一塊會讓該列最差長寬比（worst aspect ratio）變差，就把這列定案、在剩下的矩形重複。
 * 跟 d3-hierarchy 的 treemapSquarify（ISC 授權）是同一套論文方法，這裡自己實作、不引入套件。
 *
 * 保證：每塊面積 ∝ 值；方塊不重疊；全部方塊剛好填滿外框（浮點誤差內）。值 ≤ 0 或非有限數的項目略過。
 */

export interface TreemapInput<T> {
  value: number;
  item: T;
}

export interface TreemapRect<T> {
  x: number;
  y: number;
  w: number;
  h: number;
  value: number;
  item: T;
}

/** 一列方塊（面積陣列）沿長度 side 排開時的最差長寬比。 */
function worstRatio(areas: number[], side: number): number {
  let sum = 0;
  let max = -Infinity;
  let min = Infinity;
  for (const a of areas) {
    sum += a;
    if (a > max) max = a;
    if (a < min) min = a;
  }
  const s2 = side * side;
  const sum2 = sum * sum;
  return Math.max((s2 * max) / sum2, sum2 / (s2 * min));
}

export function squarify<T>(inputs: TreemapInput<T>[], x: number, y: number, w: number, h: number): TreemapRect<T>[] {
  const items = inputs.filter((d) => Number.isFinite(d.value) && d.value > 0).sort((a, b) => b.value - a.value);
  if (items.length === 0 || !(w > 0) || !(h > 0)) return [];
  const total = items.reduce((s, d) => s + d.value, 0);
  const scale = (w * h) / total;
  const areas = items.map((d) => d.value * scale);

  const out: TreemapRect<T>[] = [];
  let rx = x;
  let ry = y;
  let rw = w;
  let rh = h;
  let i = 0;
  while (i < items.length) {
    const side = Math.min(rw, rh);
    const row: number[] = [areas[i]];
    let j = i + 1;
    while (j < items.length) {
      const next = [...row, areas[j]];
      if (worstRatio(next, side) > worstRatio(row, side)) break;
      row.push(areas[j]);
      j++;
    }
    // 最後一列吃掉剩下全部空間，避免浮點誤差留下細縫
    const isLast = j >= items.length;
    const rowArea = row.reduce((s, a) => s + a, 0);
    if (rw >= rh) {
      // 直的一欄，放在左邊，寬度＝列面積／高度
      const colW = isLast ? rw : rowArea / rh;
      let cy = ry;
      row.forEach((a, k) => {
        const hh = k === row.length - 1 ? ry + rh - cy : a / colW;
        out.push({ x: rx, y: cy, w: colW, h: hh, value: items[i + k].value, item: items[i + k].item });
        cy += hh;
      });
      rx += colW;
      rw -= colW;
    } else {
      // 橫的一列，放在上面
      const rowH = isLast ? rh : rowArea / rw;
      let cx = rx;
      row.forEach((a, k) => {
        const ww = k === row.length - 1 ? rx + rw - cx : a / rowH;
        out.push({ x: cx, y: ry, w: ww, h: rowH, value: items[i + k].value, item: items[i + k].item });
        cx += ww;
      });
      ry += rowH;
      rh -= rowH;
    }
    i = j;
  }
  return out;
}
