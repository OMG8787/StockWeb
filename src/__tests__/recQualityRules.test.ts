import { describe, expect, it } from "vitest";
import type { Facet, Verdict } from "@/lib/ai/actionScoring";
import { computePriceFramework, type PriceFramework } from "@/lib/ai/grounding/priceLevels";
import type { Candle } from "@/lib/data/types";
import { computeSiteRating, describeSiteRating } from "@/lib/ai/siteRating";
import { ratingPriceFramework } from "@/lib/ai/ratingCore";
import { followOutcome, type RecEntry } from "@/lib/ai/recLedgerMath";
import { HOLDING_STOP_MAX_PCT } from "@/lib/ai/holdingStop";
import { capListForWeakMarket, renderActionBrief, WEAK_MARKET_LIST_LIMIT } from "@/lib/ai/actionPicks";
import { closeBelowMa } from "@/lib/ai/learning/regime";
import { keepEntryStop } from "@/lib/simPortfolio/rules";

/** 2026-12-22 推薦品質研究（docs/backtest/2026-12-rec-quality.md）：近端停損、加碼價不可低於出場價、推薦紀錄移動停損。 */

const NAMES = ["技術面", "籌碼面", "持股結構面（大戶／外資／融資／融券）", "基本面（估值）", "財報面"];
const GOOD: Verdict[] = ["支持", "支持", "中性", "支持", "中性"];
function facets(verdicts: Verdict[]): { facets: Facet[]; supportCount: number; againstCount: number } {
  const f = verdicts.map((v, i) => ({ name: NAMES[i], verdict: v, detail: "" }));
  return { facets: f, supportCount: f.filter((x) => x.verdict === "支持").length, againstCount: f.filter((x) => x.verdict === "不支持").length };
}
function frame(price: number, zone: [number, number], exit: number): PriceFramework {
  return {
    price,
    supports: [{ price: zone[1], labels: ["MA10"] }, { price: zone[0], labels: ["MA20"] }],
    resistances: [{ price: price * 1.05, labels: ["近20日高"] }],
    zone: { low: zone[0], high: zone[1], lowLabel: "MA20", highLabel: "MA10" },
    exit: { price: exit, label: "MA10" },
    noChase: { price: price * 1.03, label: "近20日高" },
  };
}

/** 一路上漲到 price 的日K（均線都在下方很遠），讓遠端出場價離現價很遠。 */
function rally(n: number, from: number, to: number): Candle[] {
  return Array.from({ length: n }, (_, i) => {
    const c = from + ((to - from) * i) / (n - 1);
    return { time: `2026-0${1 + Math.floor(i / 28)}-${String((i % 28) + 1).padStart(2, "0")}`, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1000 };
  });
}

describe("評等出場價＝價位框架的遠端支撐（ratingPriceFramework；2026-12-23 改回）", () => {
  it("出場價＝computePriceFramework 的出場價（不再改成離現價 8% 內的近端停損），zoneExit 相同", () => {
    const cs = rally(63, 50, 100);
    const f = ratingPriceFramework(cs, 100, "TW")!;
    const raw = computePriceFramework(cs, 100, "TW")!;
    expect(f.zone).not.toBeNull();
    expect(f.exit).toEqual(raw.exit);
    expect(f.zoneExit).toEqual(raw.exit);
  });
  it("興櫃仍不給價位框架", () => {
    expect(ratingPriceFramework(rally(63, 50, 100), 100, "TW", "emerging")).toBeNull();
  });
});

describe("拉回加碼價不可低於或等於出場價", () => {
  it("支撐區上緣 ≤ 出場價：不給拉回加碼價，持有中仍是續抱（不是加碼）", () => {
    const r = computeSiteRating({ ...facets(GOOD), signals: [], framework: frame(110, [95, 100], 101.5) });
    expect(r.code).toBe("buy");
    expect(r.pullbackAdd).toBeNull();
    expect(r.label).toBe("建議買進");
    expect(r.holdingCode).toBe("hold");
    expect(r.reason).toContain("離支撐區較遠");
    expect(describeSiteRating("測試", "1111", r)).not.toContain("支撐區 95");
  });
  it("支撐區上緣 > 出場價：照舊給拉回加碼價", () => {
    const r = computeSiteRating({ ...facets(GOOD), signals: [], framework: frame(110, [95, 100], 92) });
    expect(r.pullbackAdd).toBe(100);
  });
});

const entry = (over: Partial<RecEntry>): RecEntry => ({ id: "x", source: "ai", symbol: "2330", name: "台積電", day: "2026-11-01", time: "10:00", at: "", price: 100, path: [], ...over });
const days = (vals: number[]): Array<[string, number]> => vals.map((v, i) => [`2026-11-${String(i + 2).padStart(2, "0")}`, v]);

describe("推薦紀錄：照建議操作用推薦時的固定出場價", () => {
  it("收盤跌破推薦時的出場價就以收盤出場", () => {
    const o = followOutcome(entry({ stop: 93, path: days([97, 92.5, 120]) }));
    expect(o).toMatchObject({ closed: true, price: 92.5 });
  });
});

describe("大盤轉弱名單縮量", () => {
  const list = ["A", "B", "C", "D", "E"];
  it("加權跌破均線：只留排名最前面的幾檔，並附說明", () => {
    const r = capListForWeakMarket(list, { below: true, close: 20000, ma: 21000 });
    expect(r.list).toEqual(list.slice(0, WEAK_MARKET_LIST_LIMIT));
    expect(r.note).toContain("跌破 60 日均線");
    expect(r.note).toContain(`原本 ${list.length} 檔`);
  });
  it("站上均線或抓不到大盤（null）：不縮量（fail open）", () => {
    expect(capListForWeakMarket(list, { below: false, close: 22000, ma: 21000 })).toEqual({ list, note: null });
    expect(capListForWeakMarket(list, null)).toEqual({ list, note: null });
  });
  it("上限 0＝暫停新推薦：名單清空、說明寫「暫停」；名單本來就空也要說明閘門生效中", () => {
    expect(WEAK_MARKET_LIST_LIMIT).toBe(0);
    const r = capListForWeakMarket(["A"], { below: true, close: 1, ma: 2 });
    expect(r.list).toEqual([]);
    expect(r.note).toContain("暫停新的建議買進");
    const empty = capListForWeakMarket([], { below: true, close: 38040, ma: 42645 }).note;
    expect(empty).toContain("加權指數 38,040 跌破 60 日均線 42,645，本站暫停新的建議買進");
    expect(empty).not.toContain("原本 0 檔");
  });
  it("closeBelowMa：日K不足回 null", () => {
    expect(closeBelowMa([1, 2, 3], 60)).toBeNull();
    expect(closeBelowMa([...Array(59).fill(10), 9], 60)).toBe(true);
    expect(closeBelowMa([...Array(59).fill(10), 11], 60)).toBe(false);
  });
  it("今日建議頁首誠實寫出縮量原因", () => {
    const text = renderActionBrief({
      stance: { briefMode: "today", nextOpenLabel: "明日" },
      marketLine: "加權 20000",
      buy: [],
      notChase: null,
      listCapNote: "大盤轉弱縮量：加權指數 20,000 跌破 60 日均線 21,000，本站建議買進名單只保留排名最前面的 2 檔",
      gainersAvailable: true,
      ai: null,
    });
    expect(text).toContain("**大盤轉弱縮量**：加權指數");
  });
});


describe("AI 模擬組合：持有中出場價買進後固定", () => {
  it("已有出場價就不再用新價格重算（股價慢慢跌時停損不會跟著往下）", () => {
    expect(keepEntryStop(95, 90)).toBe(95);
    expect(keepEntryStop(95, 98)).toBe(95);
    expect(keepEntryStop(null, 90)).toBe(90);
    expect(keepEntryStop(undefined, null)).toBeNull();
  });
});

describe("弱市暫停時今日建議的文字", async () => {
  const { groupedPickLines } = await import("@/lib/ai/actionPicks");
  it("名單空的原因寫大盤暫停，不寫「沒有通過體質門檻」", () => {
    const stance = { briefMode: "next-open" as const, nextOpenLabel: "12/24（週四）" };
    const line = groupedPickLines([], stance, null, "大盤轉弱：加權指數 1 跌破 60 日均線 2，本站暫停新的建議買進")[1];
    expect(line).toContain("暫停新的建議買進");
    expect(line).not.toContain("體質門檻");
  });
});
