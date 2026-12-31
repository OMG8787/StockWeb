import { describe, expect, it } from "vitest";
import type { RecEntry } from "@/lib/ai/recLedgerMath";
import { buildRecPortfolio, REC_PAUSED_WEIGHT_NOTE, statsLine, tradeLine } from "@/lib/recPortfolio/core";

const entry = (over: Partial<RecEntry> & Pick<RecEntry, "symbol" | "day">): RecEntry => ({
  id: `${over.day}:${over.source ?? "ai"}:${over.symbol}`,
  source: "ai",
  name: over.symbol,
  time: "09:10",
  at: `${over.day}T01:10:00.000Z`,
  price: 100,
  rank: 1,
  confidence: "本站把握程度：中（測試）",
  stop: 90,
  path: [],
  ...over,
});

describe("AI模擬優化倉", () => {
  it("每筆推薦買一張；跌破出場價賣出並算損益、同期 0050", () => {
    const e = entry({ symbol: "2330", day: "2027-01-04", path: [["2027-01-04", 100], ["2027-01-05", 95], ["2027-01-06", 89]] });
    const p = buildRecPortfolio([e], { "2027-01-04": 200, "2027-01-06": 202 }, {}, "2027-01-01");
    expect(p.positions).toHaveLength(0);
    const sell = p.trades.find((t) => t.side === "sell")!;
    expect(sell.price).toBe(89);
    expect(sell.pct).toBe(-11);
    expect(sell.benchPct).toBe(1);
    expect(sell.won).toBe(false);
    expect(sell.beatBench).toBe(false);
    // 89000 − 100000 − 買手續費 142 − 賣（手續費 126＋稅 267）
    expect(sell.pnl).toBe(89_000 - 100_000 - 142 - 126 - 267);
    expect(p.stats.all.sells).toBe(1);
    expect(p.stats.all.winRate).toBe(0);
    expect(tradeLine(sell)).toContain("賣出 2330");
  });

  it("持有中用即時價算未實現；把握高 20%、一般 15%；暫停中照買 0% 並分開統計", () => {
    const a = entry({ symbol: "A", day: "2027-01-04", confidence: "本站把握程度：高（x）", path: [["2027-01-04", 100]] });
    const b = entry({ symbol: "B", day: "2027-01-04", rank: 2, at: "2027-01-04T01:11:00.000Z" });
    const c = entry({ symbol: "C", day: "2027-01-04", source: "ai-paused", rank: 6, at: "2027-01-04T01:12:00.000Z" });
    const p = buildRecPortfolio([a, b, c], {}, { A: 110 }, "2027-01-01");
    const byS = Object.fromEntries(p.positions.map((x) => [x.symbol, x]));
    expect(byS.A.pnl).toBe(10_000);
    expect(byS.A.weightPct).toBe(20);
    expect(byS.B.weightPct).toBe(15);
    expect(byS.C.weightPct).toBe(0);
    expect(byS.C.weightNote).toBe(REC_PAUSED_WEIGHT_NOTE);
    expect(p.stats.normal.open).toBe(2);
    expect(p.stats.paused.open).toBe(1);
    const buyC = p.trades.find((t) => t.id === `${c.id}:buy`)!;
    expect(tradeLine(buyC)).toMatch(/^［大盤暫停中照買］買進 C/);
    expect(statsLine("全部", p.stats.all)).toContain("持有中 3 檔");
  });

  it("一般持股合計超過 100% 時等比例縮小；起始日以前與其他來源不算", () => {
    const many = Array.from({ length: 8 }, (_, i) => entry({ symbol: `S${i}`, day: "2027-01-04", rank: i + 1, at: `2027-01-04T01:${10 + i}:00.000Z` }));
    const old = entry({ symbol: "OLD", day: "2026-12-01" });
    const mom = entry({ symbol: "M", day: "2027-01-04", source: "momentum" });
    const p = buildRecPortfolio([...many, old, mom], {}, {}, "2027-01-01");
    expect(p.positions).toHaveLength(8);
    // 8×15%＝120% → 每檔 12.5%
    expect(p.positions.every((x) => x.weightPct === 12.5)).toBe(true);
    // 買進當下：第 7 檔時合計 105% → 15×100/105
    const buy7 = p.trades.find((t) => t.symbol === "S6" && t.side === "buy")!;
    expect(buy7.weightPct).toBeCloseTo(14.29, 2);
    const buy1 = p.trades.find((t) => t.symbol === "S0" && t.side === "buy")!;
    expect(buy1.weightPct).toBe(15);
  });

  it("持有滿 20 個交易日賣出", () => {
    const path: Array<[string, number]> = Array.from({ length: 21 }, (_, i) => [`2027-02-${String(i + 1).padStart(2, "0")}`, 100 + i]);
    const e = entry({ symbol: "X", day: "2027-02-01", path });
    const p = buildRecPortfolio([e], {}, {}, "2027-01-01");
    const sell = p.trades.find((t) => t.side === "sell")!;
    expect(sell.heldDays).toBe(20);
    expect(sell.price).toBe(120);
    expect(sell.won).toBe(true);
  });
});

describe("AI模擬優化倉排程的文字", async () => {
  const { chunkLines, buildReviewFacts } = await import("@/lib/recPortfolio/job");
  it("長貼文切段不超過上限、不丟行", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `第 ${i} 行 ${"字".repeat(90)}`);
    const chunks = chunkLines(lines, 1000);
    expect(chunks.every((c) => c.length <= 1000)).toBe(true);
    expect(chunks.join("\n").split("\n")).toEqual(lines);
  });
  it("收盤自我檢查事實列出今天賣出與兩組累計", () => {
    const e = entry({ symbol: "2330", day: "2027-01-04", path: [["2027-01-04", 100], ["2027-01-05", 89]] });
    const facts = buildReviewFacts(buildRecPortfolio([e], {}, {}, "2027-01-01"), "2027-01-05");
    expect(facts).toContain("今天賣出 1 筆");
    expect(facts).toContain("賣出 2330");
    expect(facts).toContain("一般推薦：");
    expect(facts).toContain("大盤暫停中照買：");
  });
});
