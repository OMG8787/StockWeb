import { describe, expect, it } from "vitest";
import { buildOutlooks, currentChange, describeMacroSectorOutlook, MACRO_SECTOR_TITLE, MACRO_SECTOR_TOPIC_PATTERN, type DriverState, type MacroSectorOutlook } from "@/lib/global/macroSector";
import { classify, transformLowFreq } from "@/lib/global/macroSectorCalc";
import { DRIVERS, SECTORS } from "@/lib/global/macroSectorConfig";
import { MACRO_SECTOR_META, MACRO_SECTOR_RULES, MACRO_SECTOR_THRESHOLDS } from "@/lib/global/macroSectorRules";

const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);

describe("數據變化 → 台股產業推估", () => {
  it("規則檔：每條規則的數據、產業都存在、有門檻，且只放已驗證或參考級", () => {
    for (const r of MACRO_SECTOR_RULES) {
      expect(DRIVERS.some((d) => d.id === r.driver), r.driver).toBe(true);
      expect(SECTORS.some((s) => s.id === r.sector), r.sector).toBe(true);
      expect(MACRO_SECTOR_THRESHOLDS[r.driver]).toBeTruthy();
      expect(["verified", "reference"]).toContain(r.level);
      expect(Math.sign(r.train.mean)).toBe(Math.sign(r.test.mean)); // 兩段同方向才收
    }
    expect(MACRO_SECTOR_META.verified + MACRO_SECTOR_META.reference).toBe(MACRO_SECTOR_RULES.length);
  });

  it("日資料：最新值跟 20 筆前比；ret 是％、diff 是差值", () => {
    const raw = Array.from({ length: 30 }, (_, i) => [day(i), 100 + i] as [string, number]);
    expect(currentChange({ freq: "D", kind: "ret" }, raw)).toEqual({ change: +((129 / 109 - 1) * 100).toFixed(4), asOf: day(29) });
    expect(currentChange({ freq: "D", kind: "diff" }, raw).change).toBe(20);
    expect(currentChange({ freq: "D", kind: "ret" }, raw.slice(0, 10)).change).toBeNull();
  });

  it("月資料年增率變化、週資料較 4 週前（跟回測同一個函式）", () => {
    const monthly = Array.from({ length: 14 }, (_, i) => [day(i * 30), i < 13 ? 100 : 103] as [string, number]);
    expect(transformLowFreq({ freq: "M", monthly: "yoyChange" }, monthly).at(-1)![1]).toBeCloseTo(3, 6);
    expect(currentChange({ freq: "M", kind: "diff", monthly: "yoyChange" }, monthly).change).toBeCloseTo(3, 4);
    const weekly = [100, 100, 100, 100, 110].map((v, i) => [day(i * 7), v] as [string, number]);
    expect(transformLowFreq({ freq: "W" }, weekly).at(-1)![1]).toBeCloseTo(10, 6);
  });

  it("門檻分類與推估：觸發的規則才出現，文字含期間、樣本外數字與參考級提醒", () => {
    expect(classify(5, { low: -3, high: 4 })).toBe("up");
    expect(classify(-3, { low: -3, high: 4 })).toBe("down");
    expect(classify(0, { low: -3, high: 4 })).toBeNull();
    const rule = { driver: "twd", dir: "down" as const, sector: "steel", level: "reference" as const, train: { n: 400, mean: -1.5, t: -1.8, hit: 65 }, test: { n: 380, mean: -2.1, t: -1.4, hit: 62 } };
    const drivers: DriverState[] = [{ id: "twd", name: "美元兌台幣", unit: "%", change: -3, asOf: "2026-12-24", state: "down", low: -2, high: 2, basis: "近 20 個交易日漲跌幅", source: { kind: "fred", code: "DEXTAUS" }, latest: { date: "2026-12-24", value: 31.2 }, recent: [] }];
    const [o] = buildOutlooks(drivers, [rule]);
    expect(o).toMatchObject({ sector: "steel", name: "鋼鐵", tone: "偏弱" });
    expect(o.signals[0].text).toContain("未來 20 個交易日");
    expect(o.signals[0].text).toContain("少漲 2.1%");
    expect(o.signals[0].text).toContain("僅供參考");
    expect(buildOutlooks([{ ...drivers[0], state: null }], [rule])).toEqual([]);
  });

  it("AI 文字用共用標題、沒有觸發時照實說；主題判斷", () => {
    const o = { generatedAt: "2026-12-25T00:00:00Z", meta: MACRO_SECTOR_META, drivers: [], outlooks: [], rules: [], note: "" } as unknown as MacroSectorOutlook;
    const text = describeMacroSectorOutlook(o);
    expect(text).toContain(MACRO_SECTOR_TITLE);
    expect(text).toContain("目前沒有成立的產業推估");
    expect(MACRO_SECTOR_TOPIC_PATTERN.test("台幣升值哪些產業會受影響")).toBe(true);
    expect(MACRO_SECTOR_TOPIC_PATTERN.test("2330 明天可以買嗎")).toBe(false);
  });
});
