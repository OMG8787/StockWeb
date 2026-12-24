import { describe, expect, it } from "vitest";
import { buildBasis, buyReason, monthsBetween } from "@/lib/simPortfolio/basis";
import type { SimArchivedTrade, SimDecisionRecord } from "@/lib/simPortfolio/archive";
import type { SimHolding } from "@/lib/simPortfolio/types";

const h: SimHolding = { symbol: "7765", name: "測試", shares: 100, avgCost: 292, invested: 29200, buyDay: "2026-11-24", buyAt: "", buyIndex: null, stopPrice: 600, lastLabel: "續抱" };
const t = (o: Partial<SimArchivedTrade>): SimArchivedTrade => ({ at: "2026-11-24T01:30:00Z", day: "2026-11-24", slot: "0930", symbol: "7765", name: "測試", side: "buy", shares: 100, price: 292, amount: 29200, fee: 41, ratingLabel: "建議買進", reason: "支持 4/5", ...o });
const rating = { facets: { 技術面: "支持" }, supportCount: 4, againstCount: 0, zone: { low: 280, high: 295 }, exit: 260, riskNote: "乖離大", marketNote: null } as unknown as SimArchivedTrade["rating"];
const d = (at: string, why: string): SimDecisionRecord => ({ at, day: at.slice(0, 10), slot: "0930", kind: "", note: "", cash: 0, nav: 0, candidates: [], holdings: [{ symbol: "7765", name: "測試", label: "續抱", action: "—", why }], orders: 0, filled: 0, rejected: 0 });

describe("模擬持股判斷依據", () => {
  it("只取這次持有期間、有成交的買進；加碼分開；附快照與最近檢視", () => {
    const trades = [
      t({ at: "2026-10-01T01:30:00Z", day: "2026-10-01", price: 100 }), // 上一輪持有，不算
      t({ status: "rejected", at: "2026-11-24T01:00:00Z" }),
      t({ rating }),
      t({ at: "2026-12-01T01:30:00Z", day: "2026-12-01", price: 400 }),
      t({ symbol: "2330" }),
      t({ side: "sell", at: "2026-12-02T01:30:00Z", day: "2026-12-02" }),
    ];
    const b = buildBasis(h, 688, trades, [d("2026-12-24T03:00:00Z", "新"), d("2026-12-23T03:00:00Z", "舊")]);
    expect(b.buys.map((x) => [x.kind, x.price])).toEqual([["買進", 292], ["加碼", 400]]);
    expect(b.buys[0]).toMatchObject({ supportCount: 4, exit: 260, facets: { 技術面: "支持" } });
    expect(b.buys[1].facets).toBeNull();
    expect(b.latest?.why).toBe("新");
    expect(b.stillValid).toBe(true);
    expect(buyReason(h, trades)).toBe("2026-11-24 以 292 買進，當時評等「建議買進」：支持 4/5");
    const long = t({ ratingLabel: "建議買進（現價 293.5 可分批買）", reason: "支持面向 2/5（技術面、財報面）、不支持 1 項（籌碼面），現價 293.5 可分批買；短線風險：漲多" });
    expect(buyReason(h, [long])).toBe("2026-11-24 以 292 買進，當時評等「建議買進」：支持面向 2/5（技術面、財報面）、不支持 1 項（籌碼面）");
    expect(buyReason(h, [])).toBeNull();
  });
  it("跌到出場價或評等轉出場＝訊號不成立", () => {
    expect(buildBasis(h, 600, [], []).stillValid).toBe(false);
    expect(buildBasis({ ...h, lastLabel: "建議減碼" }, 688, [], []).stillValidNote).toContain("建議減碼");
  });
  it("跨年月份", () => {
    expect(monthsBetween("2026-11-24", "2027-01-05")).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});
