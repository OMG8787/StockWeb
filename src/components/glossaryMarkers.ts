/**
 * 名詞與區塊標題旁的小「?」圖示（2026-12-28 使用者：「名詞旁邊都有小問號…不然都會看不懂」）。
 *
 * 作法與理由：React 管理的 DOM 不能直接插節點（重新渲染會出錯、hydration 不一致），CSS ::after 要在元素上加屬性
 * 且只能加在整個元素尾端、無法加在一段文字中間；所以在 body 下放一個獨立覆蓋層，用名詞／標題的 Range 量位置，
 * 把圖示絕對定位上去。圖示用文件座標，整頁捲動時跟著走不用重算；內層捲動、固定頂欄、版面變動時再重新定位
 * （requestAnimationFrame 節流）。只處理 IntersectionObserver 回報在可視範圍內的元素。
 * 被其他東西蓋住（固定頂欄、彈窗、下拉選單、捲動容器裁掉）或會壓到按鈕、連結時不畫。
 */
import { MARK_SIZE, markPosition } from "@/lib/glossMarkers";

export interface Tip {
  term: string;
  text: string;
}

export interface MarkCandidate {
  el: Element;
  range: Range;
  tip: Tip;
}

const CLICKABLE = "a,button,input,select,textarea,summary,label,[role='button'],[role='tab']";

export const MARK_CSS = `
.gloss-mark{position:absolute;width:${MARK_SIZE}px;height:${MARK_SIZE}px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--text-secondary,#555);background:var(--surface-1,#fff);color:var(--text-secondary,#555);font:700 9px/1 system-ui,sans-serif;cursor:help;user-select:none;-webkit-user-select:none}
.gloss-mark:hover{background:var(--text-secondary,#555);color:var(--surface-1,#fff)}
@media (pointer:coarse){.gloss-mark::before{content:"";position:absolute;inset:-5px}}
@media print{[data-gloss-layer]{display:none}}
`;

export function createMarkerLayer() {
  const layer = document.createElement("div");
  layer.setAttribute("data-gloss-layer", "");
  layer.setAttribute("data-no-gloss", "");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:30";
  document.body.appendChild(layer);

  const pool: HTMLSpanElement[] = [];
  const tips = new WeakMap<Element, Tip>();
  const visible = new Set<Element>();
  let candidates: MarkCandidate[] = [];
  let raf = 0;

  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(render);
  };

  const observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) visible.add(e.target);
      else visible.delete(e.target);
    }
    schedule();
  });

  /** 這個點最上層的頁面元素（略過圖示自己） */
  const topAt = (x: number, y: number) => document.elementsFromPoint(x, y).find((n) => !layer.contains(n));

  function render() {
    raf = 0;
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const origin = layer.getBoundingClientRect();
    const placed: Array<{ left: number; top: number; tip: Tip }> = [];
    // 先量完全部位置再一次寫入，避免反覆強制重排
    for (const c of candidates) {
      if (!visible.has(c.el) || !c.el.isConnected) continue;
      const rects = c.range.getClientRects();
      const rect = rects[rects.length - 1];
      if (!rect || !rect.width) continue;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (cy < 0 || cy > height || cx < 0 || cx > width) continue;
      const top = topAt(cx, cy);
      if (!top || !c.el.contains(top)) continue;
      const pos = markPosition(rect, width);
      const under = topAt(pos.left + MARK_SIZE / 2, Math.max(0, pos.top + MARK_SIZE / 2));
      if (under?.closest(CLICKABLE)) continue;
      if (placed.some((p) => Math.abs(p.left - pos.left - origin.left) < MARK_SIZE && Math.abs(p.top - pos.top + origin.top) < MARK_SIZE)) continue;
      placed.push({ left: pos.left - origin.left, top: pos.top - origin.top, tip: c.tip });
    }
    while (pool.length < placed.length) {
      const span = document.createElement("span");
      span.className = "gloss-mark";
      span.textContent = "?";
      pool.push(span);
      layer.appendChild(span);
    }
    pool.forEach((span, i) => {
      const p = placed[i];
      span.hidden = !p;
      span.style.display = p ? "" : "none";
      if (!p) return;
      span.style.left = `${p.left}px`;
      span.style.top = `${p.top}px`;
      span.dataset.term = p.tip.term;
      tips.set(span, p.tip);
    });
  }

  return {
    schedule,
    setCandidates(next: MarkCandidate[]) {
      candidates = next;
      const els = new Set(next.map((c) => c.el));
      for (const el of visible) if (!els.has(el)) visible.delete(el);
      observer.disconnect();
      for (const el of els) observer.observe(el);
      schedule();
    },
    /** 這個元素是圖示的話回它的說明 */
    tipOf: (el: Element | null): Tip | null => (el && layer.contains(el) ? (tips.get(el) ?? null) : null),
    owns: (node: Node) => layer.contains(node),
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      observer.disconnect();
      layer.remove();
    },
  };
}
