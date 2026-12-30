/**
 * 預測帳本的中文字樣（純資料＋純函式，前端面板與每日布告欄共用同一份；不可 import 資料庫，client 元件也要能用）。
 */

export const PREDICTION_DIR_LABEL = { up: "上漲", down: "下跌" } as const;
export const PREDICTION_KIND_LABEL = { all: "全部", linkage: "跨指數連動", "rrg-rotation": "類股輪動", stock: "個股" } as const;
export const RRG_QUAD_LABEL: Record<string, string> = { leading: "進入領先", weakening: "進入轉弱", lagging: "進入落後", improving: "進入改善" };

/** 一筆預測的主張（例：「5 個交易日內上漲 +3%」「下週進入領先」） */
export function predictionClaimText(p: { kind: string; expect: string; horizon: number; expectedMove: number | null }): string {
  if (p.kind === "linkage" || p.kind === "stock") {
    const dir = PREDICTION_DIR_LABEL[p.expect as "up" | "down"] ?? p.expect;
    const move = p.expectedMove != null ? ` ${p.expectedMove > 0 ? "+" : ""}${p.expectedMove}%` : "";
    return `${p.horizon} 個交易日內${dir}${move}`;
  }
  return `下週${RRG_QUAD_LABEL[p.expect] ?? p.expect}`;
}

/** 計分結果的實際值（數字帶正負號；類股輪動是象限名稱） */
export function predictionActualText(actual: number | string): string {
  return typeof actual === "number" ? `${actual > 0 ? "+" : ""}${actual.toFixed(2)}` : (RRG_QUAD_LABEL[actual]?.replace("進入", "") ?? actual);
}
