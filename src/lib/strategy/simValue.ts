import type { SimPosition } from "./engine";

/** 模擬倉「建立至今報酬 %」的唯一算法：以起始資金為基準（列表、明細每日淨值、帳號比較、寫回紀錄都用這支）。 */
export function returnPctOf(equity: number, initialCash: number): number {
  return initialCash ? (equity / initialCash - 1) * 100 : 0;
}

/** 模擬倉即時總值的唯一算法（單一模擬倉頁與兩帳號比較頁共用）：現金＋持股×現價；抓不到現價的以成本計。 */
export function valueSim<P extends Pick<SimPosition, "market" | "symbol" | "shares" | "avgCost">>(
  sim: { cash: number; initialCash: number; positions: P[] },
  priceOf: (key: string) => number | null | undefined,
) {
  const rows = sim.positions.map((p) => {
    const price = priceOf(`${p.market}:${p.symbol}`) || null;
    return { ...p, price, value: (price ?? p.avgCost) * p.shares, pnlPct: price ? (price / p.avgCost - 1) * 100 : null };
  });
  const equity = sim.cash + rows.reduce((a, r) => a + r.value, 0);
  return { rows, equity, returnPct: returnPctOf(equity, sim.initialCash), missingQuotes: rows.filter((r) => r.price == null).length };
}
