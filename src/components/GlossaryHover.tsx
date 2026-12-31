"use client";

import { useEffect, useRef, useState } from "react";
import { findTerms, hasTerm } from "@/lib/glossary";
import { findSectionHelp } from "@/lib/sectionHelp";
import { createFirstSeen } from "@/lib/glossMarkers";
import { createMarkerLayer, MARK_CSS, type MarkCandidate, type Tip } from "./glossaryMarkers";

/**
 * 全站名詞說明：滑鼠移到專有名詞上停一下就顯示說明（手機點一下）。
 * 掛在 layout 一次，整站（含 AI 回答、動態載入的內容）都適用，不用每個頁面各自包元件；
 * 名詞清單與說明只有 lib/glossary.ts 一份。
 *
 * 區塊標題（h1～h3、role=heading、分頁按鈕）另外比對 lib/sectionHelp.ts：滑到標題文字上顯示整個區塊的介紹，
 * 這時不再另外顯示標題裡的名詞（避免兩個框）。分頁按鈕手機點一下是切換分頁，不攔截。
 *
 * 作法：
 * - 偵測：用瀏覽器的 caretPositionFromPoint 找出游標底下的文字節點與位置，再比對這段文字裡的名詞，
 *   並確認游標真的落在名詞的文字範圍內（不是附近的空白）。
 * - 提示：頁面上有名詞的文字用 CSS Custom Highlight API 畫點狀底線（不改動 DOM、不影響版面與其他元件）；
 *   另外每個區塊每個名詞第一次出現、以及有說明的標題，旁邊畫一個小「?」（覆蓋層，見 glossaryMarkers.ts）。
 *   連結、按鈕裡的名詞與分頁按鈕不加「?」，避免擋到點擊。
 * - 略過：導覽列（避免蓋住下拉選單）、輸入框、表格資料格、程式碼、已經有 title 的元素（避免兩個提示重疊）、標了 data-no-gloss 的區塊。
 */

const EXCLUDE = "script,style,noscript,textarea,input,select,option,td,code,pre,nav,[title],[data-no-gloss],[contenteditable='true']";
const DWELL_MS = 250;
const SCAN_DEBOUNCE_MS = 600;
const MAX_RANGES = 1500;
const HIGHLIGHT_NAME = "gloss-term";
// ::highlight() 偽元素建置工具的 CSS 解析器還不認得（會報警告），所以執行時才注入樣式
const HIGHLIGHT_CSS = `::highlight(${HIGHLIGHT_NAME}){text-decoration-line:underline;text-decoration-style:dotted;text-decoration-color:var(--text-secondary,#555);text-decoration-thickness:2px;text-underline-offset:3px}`;

const HEADING = "h1,h2,h3,[role='heading'],[role='tab']";

interface Hit {
  entry: Tip;
  rect: DOMRect;
}

function caretFromPoint(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    return r ? { node: r.startContainer, offset: r.startOffset } : null;
  }
  return null;
}

/** 游標底下是不是某個名詞（含游標真的落在該文字範圍內的檢查） */
function termAt(x: number, y: number): Hit | null {
  const pos = caretFromPoint(x, y);
  if (!pos || pos.node.nodeType !== Node.TEXT_NODE) return null;
  const node = pos.node as Text;
  const parent = node.parentElement;
  if (!parent || parent.closest(EXCLUDE)) return null;
  for (const h of findTerms(node.data)) {
    if (pos.offset < h.start || pos.offset > h.end) continue;
    const r = document.createRange();
    r.setStart(node, h.start);
    r.setEnd(node, h.end);
    const rect = [...r.getClientRects()].find((c) => x >= c.left - 1 && x <= c.right + 1 && y >= c.top - 1 && y <= c.bottom + 1);
    if (rect) return { entry: h.entry, rect };
  }
  return null;
}

/** 標題裡要比對與畫底線的文字 */
function sectionHelpOf(el: Element): Tip | null {
  if (el.closest(EXCLUDE)) return null;
  const help = findSectionHelp(el.textContent ?? "");
  return help && { term: help.match, text: help.text };
}

/** 游標底下是標題就回區塊說明；沒有說明的標題照一般名詞處理 */
function hitAt(x: number, y: number): Hit | null {
  const heading = document.elementFromPoint(x, y)?.closest(HEADING);
  const entry = heading && sectionHelpOf(heading);
  if (!heading || !entry) return termAt(x, y);
  // 只有停在文字上才算（標題整列的空白處不跳框）
  const r = document.createRange();
  r.selectNodeContents(heading);
  const rect = [...r.getClientRects()].find((c) => x >= c.left - 1 && x <= c.right + 1 && y >= c.top - 1 && y <= c.bottom + 1);
  return rect ? { entry, rect } : null;
}

/** 畫面上看得到（手機／桌機兩套版面、收合的區塊裡看不到的不算） */
function isShown(el: Element): boolean {
  return el.getClientRects().length > 0 && (el.checkVisibility?.({ checkVisibilityCSS: true }) ?? true);
}

/** 有說明的標題畫同樣的虛線與「?」：只算標題本身的文字（副標小字不算），不改動版面 */
function headingRanges(marks: MarkCandidate[]): Range[] {
  const out: Range[] = [];
  for (const el of document.body.querySelectorAll(HEADING)) {
    const tip = sectionHelpOf(el);
    if (!tip) continue;
    const own = [...el.childNodes].filter((n): n is Text => n.nodeType === Node.TEXT_NODE && !!n.textContent?.trim());
    const r = document.createRange();
    if (own.length) {
      r.setStart(own[0], 0);
      r.setEnd(own[own.length - 1], own[own.length - 1].data.length);
    } else r.selectNodeContents(el);
    out.push(r);
    // 分頁按鈕不加圖示（會擋到點擊）
    if (el.getAttribute("role") !== "tab" && isShown(el)) marks.push({ el, range: r, tip });
  }
  return out;
}

type HighlightApi = { highlights?: Map<string, unknown> };
type HighlightCtor = new (...ranges: Range[]) => unknown;

/** 不在名詞旁加圖示的地方：可點的元素（圖示會擋到）與圖表 */
const NO_MARK = "a,button,summary,label,[role='button'],[role='tab'],svg";
const BLOCK = "section,article,dialog";
/** 名詞旁不畫「?」的窄螢幕（跟 Tailwind sm 斷點一致） */
const NARROW_QUERY = "(max-width: 639.98px)";

/** 掃整頁文字：有名詞的範圍登記成 CSS highlight（畫底線用），回傳要加「?」的位置 */
function scanPage(): MarkCandidate[] {
  const marks: MarkCandidate[] = [];
  const api = (typeof CSS !== "undefined" ? (CSS as unknown as HighlightApi) : null)?.highlights;
  const Ctor = (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;
  const ranges: Range[] = headingRanges(marks);
  const narrow = typeof window !== "undefined" && window.matchMedia(NARROW_QUERY).matches;
  const firstSeen = createFirstSeen<Element>();
  let lastHeading: Element | null = null;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n && ranges.length < MAX_RANGES; n = walker.nextNode()) {
    if (n instanceof Element) {
      if (n.matches(HEADING) && n.getAttribute("role") !== "tab") lastHeading = n;
      continue;
    }
    const t = n as Text;
    const parent = t.parentElement;
    if (!parent || t.data.length < 2 || !hasTerm(t.data)) continue;
    if (parent.closest(EXCLUDE)) continue;
    const heading = parent.closest(HEADING);
    if (heading && sectionHelpOf(heading)) continue;
    // 「區塊」＝最近的標題之後；標題在別的 section／article 裡時以自己所在的 section／article 為準
    const section = parent.closest(BLOCK);
    const block = lastHeading && (!section || section.contains(lastHeading)) ? lastHeading : (section ?? document.body);
    // 手機窄螢幕（2026-12-31 RWD）：段落裡名詞旁的「?」行距不夠，會浮在上一行文字上、整頁滿是問號；只留虛線（點名詞一樣出說明），標題的「?」照留
    const markable = !narrow && !parent.closest(NO_MARK) && isShown(parent);
    for (const h of findTerms(t.data)) {
      const r = document.createRange();
      r.setStart(t, h.start);
      r.setEnd(t, h.end);
      ranges.push(r);
      if (markable && firstSeen(block, h.entry.term)) marks.push({ el: parent, range: r, tip: h.entry });
    }
  }
  if (api && Ctor) api.set(HIGHLIGHT_NAME, new Ctor(...ranges));
  return marks;
}

export default function GlossaryHover() {
  const [tip, setTip] = useState<Hit | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    const marks = createMarkerLayer();
    /** 游標或手指在「?」上就直接回那個圖示的說明 */
    const hitMark = (x: number, y: number): Hit | null => {
      const el = document.elementFromPoint(x, y);
      const entry = marks.tipOf(el);
      return el && entry ? { entry, rect: el.getBoundingClientRect() } : null;
    };
    let dwell: ReturnType<typeof setTimeout> | null = null;
    let pending: Hit | null = null;
    let raf = 0;
    let lastX = 0;
    let lastY = 0;

    const hide = () => {
      if (dwell) clearTimeout(dwell);
      dwell = null;
      pending = null;
      setTip(null);
      setPos(null);
    };

    function onMove(e: PointerEvent) {
      if (e.pointerType !== "mouse") return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const hit = hitMark(lastX, lastY) ?? hitAt(lastX, lastY);
        if (!hit) return hide();
        if (pending?.entry.text === hit.entry.text && Math.abs(pending.rect.left - hit.rect.left) < 2 && Math.abs(pending.rect.top - hit.rect.top) < 2) return;
        if (dwell) clearTimeout(dwell);
        pending = hit;
        setTip(null);
        dwell = setTimeout(() => setTip(hit), DWELL_MS);
      });
    }

    // 手機：點一下名詞顯示說明（點在連結或按鈕上時不攔截，照原本的功能走）；再點別處收起
    function onTap(e: PointerEvent) {
      const mark = hitMark(e.clientX, e.clientY);
      if (mark) {
        pending = mark;
        setTip(mark);
        return;
      }
      if (e.pointerType === "mouse") return;
      const target = e.target as Element | null;
      if (target?.closest("a,button,[role='button'],label,summary")) return hide();
      const hit = hitAt(e.clientX, e.clientY);
      if (hit) {
        pending = hit;
        setTip(hit);
      } else hide();
    }

    const style = document.createElement("style");
    style.textContent = HIGHLIGHT_CSS + MARK_CSS;
    document.head.appendChild(style);

    // 節流而不是防抖：報價持續更新時也一定會掃到
    const timers: { scan: ReturnType<typeof setTimeout> | null } = { scan: null };
    const runScan = () => {
      timers.scan = null;
      marks.setCandidates(scanPage());
    };
    const scheduleScan = () => {
      if (timers.scan) return;
      timers.scan = setTimeout(() => {
        const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
        if (ric) ric(runScan, { timeout: 1000 });
        else runScan();
      }, SCAN_DEBOUNCE_MS);
    };
    // 自己圖示層的變動不算
    const observer = new MutationObserver((records) => {
      if (records.every((r) => marks.owns(r.target))) return;
      marks.schedule();
      scheduleScan();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    const resizeObserver = new ResizeObserver(marks.schedule);
    resizeObserver.observe(document.body);
    scheduleScan();

    const onScroll = () => {
      hide();
      marks.schedule();
    };
    // 版面切換（視窗寬度、收合展開、只換 class 的分頁）不一定有節點變動
    window.addEventListener("resize", scheduleScan, { passive: true });
    document.addEventListener("toggle", scheduleScan, true);
    document.addEventListener("click", scheduleScan, { passive: true });
    document.addEventListener("transitionend", marks.schedule, { passive: true });
    document.addEventListener("animationend", marks.schedule, { passive: true });

    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerup", onTap, { passive: true });
    const onDown = (e: PointerEvent) => e.pointerType === "mouse" && hide();
    document.addEventListener("pointerdown", onDown, { passive: true });
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    document.addEventListener("keydown", hide, { passive: true });
    // 觸控點完手指離開會送 pointerleave，不能因此關掉剛顯示的提示：只有滑鼠移出視窗才關
    const onLeave = (e: PointerEvent) => e.pointerType === "mouse" && hide();
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      observer.disconnect();
      resizeObserver.disconnect();
      marks.destroy();
      style.remove();
      if (timers.scan) clearTimeout(timers.scan);
      if (dwell) clearTimeout(dwell);
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onTap);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", scheduleScan);
      document.removeEventListener("toggle", scheduleScan, true);
      document.removeEventListener("click", scheduleScan);
      document.removeEventListener("transitionend", marks.schedule);
      document.removeEventListener("animationend", marks.schedule);
      document.removeEventListener("keydown", hide);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      (CSS as unknown as HighlightApi).highlights?.delete(HIGHLIGHT_NAME);
    };
  }, []);

  // 提示框位置：預設在名詞下方，下方放不下就放上方；左右夾在畫面內
  useEffect(() => {
    if (!tip || !tipRef.current) return;
    const w = tipRef.current.offsetWidth;
    const h = tipRef.current.offsetHeight;
    const left = Math.min(Math.max(8, tip.rect.left + tip.rect.width / 2 - w / 2), window.innerWidth - w - 8);
    const below = tip.rect.bottom + 8;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, tip.rect.top - h - 8) : below;
    setPos({ left, top });
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={tipRef}
      role="tooltip"
      data-no-gloss
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? "visible" : "hidden" }}
      className="pointer-events-none fixed z-[80] w-72 max-w-[calc(100vw-1rem)] rounded-lg border border-(--gridline) bg-(--surface-1) px-3 py-2 text-xs leading-relaxed shadow-xl"
    >
      <div className="mb-0.5 text-sm font-semibold">{tip.entry.term}</div>
      <div className="text-(--text-secondary)">{tip.entry.text}</div>
    </div>
  );
}
