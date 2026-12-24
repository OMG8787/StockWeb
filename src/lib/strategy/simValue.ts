import type { SimPosition } from "./engine";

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
  return { rows, equity, returnPct: sim.initialCash ? (equity / sim.initialCash - 1) * 100 : 0, missingQuotes: rows.filter((r) => r.price == null).length };
}
