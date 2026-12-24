import { describe, expect, it } from "vitest";
import { fillMissingCandles, parseTaiexMonth } from "@/lib/data/taiexOfficial";

const c = (time: string, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 });

describe("加權指數日 K 用證交所補缺", () => {
  const official = parseTaiexMonth({ data: [["115/12/23", "38,658.49", "38,658.49", "37,263.14", "37,271.13"], ["115/12/24", "37,460.48", "38,215.63", "37,460.48", "38,040.02"], ["合計", "", "", "", ""]] });
  it("民國日期與千分位", () => {
    expect(official.map((x) => [x.time, x.close])).toEqual([["2026-12-23", 37271.13], ["2026-12-24", 38040.02]]);
    expect(parseTaiexMonth(null)).toEqual([]);
  });
  it("只補缺的日子，已經有的不改；中間缺的也補", () => {
    const y = [c("2026-12-22", 38667), c("2026-12-23", 1)];
    expect(fillMissingCandles(y, official).map((x) => x.close)).toEqual([38667, 1, 38040.02]);
    expect(fillMissingCandles([c("2026-12-22", 1), c("2026-12-25", 2)], official).map((x) => x.time)).toEqual(["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]);
    expect(fillMissingCandles([], official)).toEqual([]);
  });
});
