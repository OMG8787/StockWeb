import { describe, expect, it } from "vitest";
import { aggregateSectorFunds, buildRrgSummary, rrgOutlook, sectorKey, type RrgSummaryItem, type SectorFunds } from "./rrgSummary";
import { rrgQuadrant } from "./rrg";

const item = (name: string, prev: [number, number], head: [number, number]): RrgSummaryItem => ({
  name,
  quadrant: rrgQuadrant({ ratio: head[0], momentum: head[1] }),
  weekChangePercent: 1,
  tail: [
    { date: "2026-12-18", ratio: prev[0], momentum: prev[1] },
    { date: "2026-12-25", ratio: head[0], momentum: head[1] },
  ],
});
const fund = (netAmount: number) => ({ netAmount, turnoverShare: 10 });
const ITEMS = [
  item("半導體", [101, 101], [102, 102]), // 領先、右上、流入 → 優先
  item("水泥", [103, 103], [102, 101]), // 領先但往左下 → 觀察
  item("光電", [97, 99], [98, 101]), // 改善 → 觀察
  item("塑膠", [102, 101], [101, 99]), // 轉弱、流出 → 避開
  item("航運", [99, 99], [98, 98]), // 落後、資金持平 → 不列
];
const FUNDS: SectorFunds = {
  days: 5,
  instiDate: "2026-12-25",
  tradeDate: "2026-12-25",
  sectors: { 半導體: fund(9e9), 水泥: fund(1e9), 光電: fund(0), 塑膠: fund(-3e9), 航運: fund(-1e8) },
};

describe("sectorKey", () => {
  it("指數名稱與產業別名稱對到同一鍵", () => {
    expect(sectorKey("水泥工業")).toBe(sectorKey("水泥"));
    expect(sectorKey("半導體業")).toBe(sectorKey("半導體"));
    expect(sectorKey("觀光事業")).toBe(sectorKey("觀光餐旅"));
    expect(sectorKey("建材營造業")).toBe(sectorKey("建材營造類指數"));
  });
});

describe("aggregateSectorFunds", () => {
  it("淨額＝股數×現價、比重＝成交值占比", () => {
    const out = aggregateSectorFunds(
      [
        { symbol: "1", sector: "半導體業", price: 100, volume: 300 },
        { symbol: "2", sector: "水泥工業", price: 10, volume: 1000 },
      ],
      new Map([["1", 5], ["2", -7]]),
    );
    expect(out).toEqual({ 半導體: { netAmount: 500, turnoverShare: 75 }, 水泥: { netAmount: -70, turnoverShare: 25 } });
  });
});

describe("buildRrgSummary", () => {
  const s = buildRrgSummary(ITEMS, FUNDS);
  const names = (list: Array<{ name: string }>) => list.map((x) => x.name);

  it("白話結論分四類", () => {
    expect(s.conclusions.map((c) => names(c.items))).toEqual([["半導體", "水泥"], ["光電"], ["塑膠"], ["航運"]]);
  });
  it("強弱排行依相對強度、附週變化", () => {
    expect(names(s.strong)).toEqual(["半導體", "水泥", "塑膠"]);
    expect(names(s.weak)).toEqual(["航運", "光電"]);
    expect(s.strong[0].ratioChange).toBe(1);
  });
  it("資金流向依門檻", () => {
    expect(names(s.funds.inflow)).toEqual(["半導體", "水泥"]);
    expect(names(s.funds.outflow)).toEqual(["塑膠"]);
    expect(s.headline).toBe("近 5 日法人資金正從塑膠轉向半導體、水泥。");
  });
  it("布局分類", () => {
    expect(names(s.plan.priority)).toEqual(["半導體"]);
    expect(names(s.plan.watch)).toEqual(["水泥", "光電"]);
    expect(names(s.plan.avoid)).toEqual(["塑膠"]);
    expect(s.plan.priority[0].reason).toContain("尾跡往右上");
    expect(s.plan.priority[0].reason).toContain("+90.0 億");
  });
  it("資金資料暫缺：不列優先與避開、不寫資金流向", () => {
    const n = buildRrgSummary(ITEMS, null);
    expect(n.funds.available).toBe(false);
    expect(n.plan.priority).toEqual([]);
    expect(n.plan.avoid).toEqual([]);
    expect(names(n.plan.watch)).toContain("半導體");
    expect(n.headline).not.toContain("法人");
  });
  it("沒有資料也不壞", () => {
    expect(buildRrgSummary([], null).conclusions.every((c) => c.items.length === 0)).toBe(true);
  });
});

describe("rrgOutlook", () => {
  it("依尾跡直線外推下週進入領先／轉弱", () => {
    const o = rrgOutlook([item("甲", [98, 100], [99.5, 101]), item("乙", [103, 102], [102, 100.5]), item("丙", [101, 101], [102, 102])]);
    expect(o.toLeading.map((x) => [x.name, x.ratio])).toEqual([["甲", 101]]);
    expect(o.toWeakening.map((x) => x.name)).toEqual(["乙"]);
  });
});

describe("布局分類涵蓋資金流入的弱勢類股（2026-12-26 獨立驗證）", () => {
  it("轉弱象限但法人流入 → 觀察等待，且法人流入的排在觀察最前面", () => {
    const items = [...ITEMS, item("電子零組件", [102, 101], [101, 99.5])];
    const s = buildRrgSummary(items, { ...FUNDS, sectors: { ...FUNDS.sectors, 電子零組件: fund(8e9) } });
    expect(s.plan.watch[0].name).toBe("電子零組件");
    expect(s.plan.avoid.map((x) => x.name)).not.toContain("電子零組件");
  });
  it("正在轉強只列這週動能仍上升的改善象限類股", () => {
    const items = [...ITEMS, item("造紙", [98, 101.5], [98.5, 101])];
    const rising = buildRrgSummary(items, FUNDS).conclusions.find((c) => c.key === "rising")!;
    expect(rising.items.map((x) => x.name)).toContain("光電");
    expect(rising.items.map((x) => x.name)).not.toContain("造紙");
  });
});
