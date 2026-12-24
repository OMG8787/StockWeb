import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { classifyEtfPremium, etfPremiumMessage, parseAllEtf } from "./etfPremium";

const sample = JSON.parse(readFileSync(join(__dirname, "__fixtures__/all_etf.sample.json"), "utf8"));

describe("all_etf 解析", () => {
  const rows = parseAllEtf(sample);
  it("全部 ETF 解析出來", () => expect(rows.length).toBeGreaterThan(300));
  it("0050 數字型", () => {
    const r = rows.find((x) => x.symbol === "0050")!;
    expect([r.price, r.nav, r.premiumPct]).toEqual([89.25, 89.07, 0.2]);
    expect(r.asOf).toBe("2026-12-24 13:31:00");
  });
  it("00878 字串型也轉成數字", () => {
    const r = rows.find((x) => x.symbol === "00878")!;
    expect([r.price, r.nav, r.premiumPct]).toEqual([27.71, 27.72, -0.04]);
  });
  it("00771 折價 -2.36", () => expect(rows.find((x) => x.symbol === "00771")!.premiumPct).toBe(-2.36));
  it("缺值、壞資料跳過", () => {
    const bad = { a1: [{ msgArray: [{ a: "X1", e: "", f: "10", g: "", i: "20261224", j: "09:00:00" }, { a: "X2", e: "11", f: "10", i: "20261224", j: "09:00:00" }, null] }, {}] };
    const out = parseAllEtf(bad);
    expect(out.map((r) => r.symbol)).toEqual(["X2"]);
    expect(out[0].premiumPct).toBe(10);
  });
});

describe("折溢價門檻", () => {
  it("分級", () => {
    expect(classifyEtfPremium(2)).toBe("premium");
    expect(classifyEtfPremium(1.99)).toBe("normal");
    expect(classifyEtfPremium(-2)).toBe("discount");
    expect(classifyEtfPremium(-1.99)).toBe("normal");
    expect(classifyEtfPremium(null)).toBe("normal");
  });
  it("說明句", () => {
    expect(etfPremiumMessage(2.5)).toContain("貴 2.50%");
    expect(etfPremiumMessage(0.3)).toBeNull();
  });
});
