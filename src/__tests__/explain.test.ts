import { describe, expect, it } from "vitest";
import { buildExplanation, type ExplainInput } from "@/lib/ai/explain";
import type { StockRatingResult } from "@/lib/ai/stockRating";

const base = {
  symbol: "2330", market: "TW", name: "台積電", price: 100, computedAt: "2026-12-25T01:00:00Z", framework: null,
  facets: [
    { name: "技術面", verdict: "不支持", detail: "跌破20日均線" },
    { name: "籌碼面", verdict: "支持", detail: "三大法人買超" },
    { name: "消息面", verdict: "無資料", detail: "查無" },
  ],
} as unknown as StockRatingResult;
const rating = (o: object) => ({
  ...base,
  rating: { code: "buy", label: "建議買進", holdingCode: "add", holdingLabel: "可分批加碼", reason: "理由", supportCount: 1, againstCount: 1, zone: { low: 95, high: 101 }, noChase: 108, exit: 90, chaseHits: [], riskNote: "短線急漲", marketNote: null, ...o },
}) as StockRatingResult;
const input = (o: Partial<ExplainInput> = {}): ExplainInput => ({ rating: rating({}), byCode: null, similar: null, marketPause: null, dates: { 籌碼面: "2026-12-24" }, ...o });

describe("為什麼這樣判斷", () => {
  it("各面向附來源與資料日期，反方理由含不支持的面向與短線風險", () => {
    const e = buildExplanation(input({ marketPause: "大盤轉弱" }));
    expect(e.facets[1]).toMatchObject({ asOf: "2026-12-24", source: expect.stringContaining("三大法人") });
    expect(e.facets[2].source).toContain("重大訊息");
    expect(e.against).toEqual(["技術面不支持：跌破20日均線", "短線急漲"]);
    expect(e.exitRule).toBe("跌破 90 出場");
    expect(e.marketPause).toBe("大盤轉弱");
  });
  it("先不要買時不給買點，出場價只寫給已經持有的人", () => {
    const e = buildExplanation(input({ rating: rating({ code: "avoid", label: "建議先不要買", upgradeCondition: "站回 20 日均線" }) }));
    expect(e.levels).toEqual({ zone: null, pullbackAdd: null, exit: 90, noChase: null });
    expect(e.exitRule).toBe("已經持有的話，跌破 90 出場");
    expect(e.changeWhen).toBe("站回 20 日均線");
  });
  it("歷史表現用同一種結論，樣本太少或沒有都明講", () => {
    const stat = { code: "buy" as const, h: "20", n: 487, winRate: 35, upRate: 22, avgExcess: 2.6, avgReward: 1, insufficient: false };
    const e = buildExplanation(input({ byCode: [stat, { ...stat, h: "5", n: 3 }] }));
    expect(e.history[1].text).toBe("過去 487 筆「建議買進」，20 個交易日後 22% 上漲、平均比加權指數多 2.6%");
    expect(e.history[0]).toMatchObject({ enough: false, text: expect.stringContaining("樣本太少") });
    expect(buildExplanation(input()).history[0].text).toContain("還沒有滿 5 個交易日");
  });
});
