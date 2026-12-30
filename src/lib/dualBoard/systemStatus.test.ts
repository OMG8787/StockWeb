import { describe, expect, it } from "vitest";
import { divergence, systemStatusOf, type BoardEntry, type SystemResult } from "./core";

const sys = (o: Partial<SystemResult>): SystemResult => ({
  code: "avoid", label: "建議先不要買", buy: false, support: 3, against: 0, net: 3, confidence: "中", confRank: 1,
  facets: [["技術面", "支持"], ["籌碼面", "支持"], ["財報面", "支持"]], reason: "", ...o,
});
const entry = (symbol: string, museBuy: boolean, system: SystemResult): BoardEntry =>
  ({ symbol, name: symbol, turnover: 1, from: [], muse: { score: museBuy ? 7.5 : 2, buy: museBuy, hits: [], missing: [], missingWeight: 0 }, system }) as unknown as BoardEntry;

describe("雙榜系統結論原因分類（FB7e4c93）", () => {
  it("2379 這類：支持 3、不支持 0、前一日先不要買 → 待確認 1/2，不算分歧", () => {
    const s2379 = sys({ reason: "支持面向 3/5（技術面、籌碼面、財報面）、不支持 0 項，今天已達買進門檻，但前一交易日評等為建議先不要買" });
    expect(systemStatusOf(s2379)).toMatchObject({ kind: "anti_flip_pending", progress: "1/2" });
    expect(systemStatusOf(sys({ pendingTo: "buy" })).kind).toBe("anti_flip_pending");
    // 4540：真分歧（支持 2、不支持 3）
    const s4540 = sys({ support: 2, against: 3, net: -1, facets: [["技術面", "支持"], ["籌碼面", "支持"], ["財報面", "不支持"]] });
    expect(systemStatusOf(s4540).kind).toBe("below_threshold");
    const d = divergence([entry("2379", true, s2379), entry("4540", true, s4540)]);
    expect(d.museOnly.map((e) => e.symbol)).toEqual(["4540"]);
    expect(d.pendingConfirm.map((e) => e.symbol)).toEqual(["2379"]);
  });

  it("否決、籌碼、待轉弱、建議買進各自分類", () => {
    expect(systemStatusOf(sys({ facets: [["技術面（近 20 日）", "不支持"]], pendingTo: null })).kind).toBe("veto");
    expect(systemStatusOf(sys({ facets: [["籌碼面", "不支持"]], pendingTo: null })).kind).toBe("chips_against");
    expect(systemStatusOf(sys({ buy: true, code: "buy", pendingTo: "avoid" })).kind).toBe("flip_out_pending");
    expect(systemStatusOf(sys({ buy: true, code: "buy", pendingTo: null })).kind).toBe("buy");
  });
});
