import type { Row } from "@/lib/auth/store";

/**
 * 找出模擬倉交易紀錄裡「併發重複記帳」的筆（FBceffd94：12/29 13:00 手動 run 與自動班次同時跑，同一組買進記兩次，
 * 持股與現金只扣一次）。判定：同模擬倉、同代號、同方向、同股數、同價，寫入時間（At，台北 "YYYY-MM-DD HH:mm:ss"）
 * 與前一筆保留的相隔不到 windowSec 秒 → 後面那筆是重複。已作廢（Void 有值）的不再列。
 * 純函式：腳本 scripts/void-dup-sim-trades.ts 與測試共用。
 */
export interface DupTrade {
  id: string;
  keepId: string;
  simId: string;
  symbol: string;
  side: string;
  shares: string;
  price: string;
  at: string;
  keepAt: string;
  reason: string;
}

const secOf = (at: string) => {
  const t = Date.parse(`${(at ?? "").replace(" ", "T")}+08:00`);
  return Number.isFinite(t) ? t / 1000 : NaN;
};

export function findDuplicateSimTrades(rows: Row[], windowSec = 120): DupTrade[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    if (r.Void) continue;
    const k = [r.SimId, r.Symbol, r.Side, r.Shares, r.Price].join("|");
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  const out: DupTrade[] = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => secOf(a.At) - secOf(b.At));
    let keep = list[0];
    for (const r of list.slice(1)) {
      const gap = secOf(r.At) - secOf(keep.At);
      if (Number.isFinite(gap) && gap >= 0 && gap < windowSec) {
        out.push({
          id: r.ID, keepId: keep.ID, simId: r.SimId, symbol: r.Symbol, side: r.Side, shares: r.Shares, price: r.Price, at: r.At, keepAt: keep.At,
          reason: `dup:${keep.ID}（${keep.At} 已記同一筆，相隔 ${Math.round(gap)} 秒，併發重複記帳 FBceffd94）`,
        });
      } else keep = r;
    }
  }
  return out.sort((a, b) => a.simId.localeCompare(b.simId) || a.at.localeCompare(b.at));
}
