import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFinMindPer, parseTpexPe, parseTwseBwibbu, rocToIso } from "./valuationHistory";

const load = (f: string) => JSON.parse(readFileSync(join(__dirname, "__fixtures__", f), "utf8"));

describe("估值歷史解析", () => {
  it("FinMind", () => {
    const rows = parseFinMindPer(load("finmind_per.sample.json"));
    expect(rows.length).toBe(25);
    expect(rows[rows.length - 1]).toEqual({ date: "2026-12-23", per: 21.02, yieldPct: 1.07 });
  });
  it("PER 0 代表虧損轉 null", () => {
    expect(parseFinMindPer({ data: [{ date: "2026-01-02", PER: 0, dividend_yield: 0 }] })).toEqual([{ date: "2026-01-02", per: null, yieldPct: null }]);
  });
  it("證交所 BWIBBU（日期民國、欄位順序：殖利率在前）", () => {
    const rows = parseTwseBwibbu(load("twse_bwibbu.sample.json"));
    expect(rows[0]).toEqual({ date: "2026-12-01", per: 23.21, yieldPct: 0.96 });
  });
  it("櫃買 peQryStock（本益比在前）", () => {
    const rows = parseTpexPe(load("tpex_pe.sample.json"));
    expect(rows[0]).toEqual({ date: "2026-12-01", per: 34.8, yieldPct: 1.25 });
  });
  it("民國日期轉換", () => {
    expect(rocToIso("115年12月01日")).toBe("2026-12-01");
    expect(rocToIso("115/12/01")).toBe("2026-12-01");
  });
});
