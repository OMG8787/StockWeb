/** 「?」圖示的純計算（不碰 DOM，有測試）；畫面上的覆蓋層在 components/glossaryMarkers.ts。 */

export const MARK_SIZE = 11;

export interface Box {
  left: number;
  top: number;
  right: number;
}

/** 同一個區塊、同一個名詞只有第一次回 true */
export function createFirstSeen<K extends object>() {
  const seen = new WeakMap<K, Set<string>>();
  return (block: K, term: string): boolean => {
    let set = seen.get(block);
    if (!set) seen.set(block, (set = new Set()));
    if (set.has(term)) return false;
    set.add(term);
    return true;
  };
}

/** 圖示放在文字右上角（上標），左右夾在畫面寬度內，避免撐出橫向捲軸。回傳視窗座標。 */
export function markPosition(rect: Box, viewportWidth: number, size = MARK_SIZE): { left: number; top: number } {
  return {
    // 上標位置：貼在名詞右緣、大部分落在上一行與這一行之間的行距（2026-12-28 驗證：13px 實心圓放在 −2px／−6.5px 會蓋到鄰字）
    left: Math.max(0, Math.min(rect.right, viewportWidth - size)),
    top: rect.top - Math.round(size * 0.7),
  };
}
