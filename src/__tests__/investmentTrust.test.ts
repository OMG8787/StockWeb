import { describe, expect, it } from "vitest";
import { computeTrustStats, isTurnToBuy, trustList, trustSeries } from "@/lib/market/investmentTrust";
import type { InstiDayTable } from "@/lib/market/instiRank";
import { PERM, hasPerm, routeAccess } from "@/lib/auth/permissions";

/** 投信 series（新到舊，股）→ 依日期整包表；[外資, 投信, 自營商] */
function tables(by: Record<string, number[]>, n: number): InstiDayTable[] {
  return Array.from({ length: n }, (_, i) => ({
    date: `2026-12-${String(24 - i).padStart(2, "0")}`,
    rows: Object.fromEntries(Object.entries(by).map(([code, s]) => [code, [999, s[i] ?? 0, -5] as [number, number, number]])),
  }));
}

describe("投信每日動向（純函式）", () => {
  const t = tables(
    {
      "2330": [2000, 1000, 3000, -500, 0, 100, 100, 100], // 連買 3 天
      "2454": [5000, -1000, -2000, -1000, -500, -100, -100, 0], // 由賣轉買
      "1101": [-3000, -3000, 0, 0, 0, 0, 0, 0], // 連賣 2 天
      "9999": [0, 0, 0, 0, 0, 0, 0, 0], // 投信完全沒進出 → 不列
    },
    8
  );
  const ctx = { price: new Map([["2330", 1000]]), avgVolume: new Map([["2330", 10_000_000]]), shares: new Map([["2330", 25_000_000_000]]) };
  const stats = computeTrustStats(t, ctx);

  it("只取投信欄、沒進出的股票不列", () => {
    expect(trustSeries(t, "2330").slice(0, 3)).toEqual([2000, 1000, 3000]);
    expect(stats.map((s) => s.symbol)).toEqual(["1101", "2330", "2454"]);
  });

  it("連買天數、累計張數、估算金額、占量比、占股本比", () => {
    const s = stats.find((x) => x.symbol === "2330")!;
    expect(s.streakDays).toBe(3);
    expect(s.streakCapped).toBe(false);
    expect(s.net1Lots).toBe(2);
    expect(s.net5Lots).toBe(6); // 2000+1000+3000-500+0 = 5500 股 → 6 張（四捨五入）
    expect(s.net20Lots).toBe(6); // 8 天合計 5800 股
    expect(s.est5Value).toBe(5_500_000);
    expect(s.volRatio5Pct).toBe(0.01); // 5500 / (1e7*5) = 0.011%
    expect(s.shareRatio20Pct).toBe(0); // 5800 / 250 億，四位小數 → 0
  });

  it("沒有價格／均量／股數就不算對應欄位（不推估）", () => {
    const s = stats.find((x) => x.symbol === "2454")!;
    expect(s.est5Value).toBeUndefined();
    expect(s.volRatio5Pct).toBeUndefined();
    expect(s.shareRatio20Pct).toBeUndefined();
  });

  it("由賣轉買跟回測訊號 C 同定義", () => {
    expect(isTurnToBuy([5000, -1000, -2000, -1000, -500, -100, -100])).toBe(true);
    expect(isTurnToBuy([5000, 1000, -2000, -1000, -500, -100, -100])).toBe(false); // 前一天不是賣超
    expect(isTurnToBuy([5000, -1000, 2000, 1000, 500, 100, 100])).toBe(false); // 前 5 日累計是買超
    expect(isTurnToBuy([5000, -1000])).toBe(false); // 天數不足
    expect(stats.find((x) => x.symbol === "2454")!.turnToBuy).toBe(true);
  });

  it("名單排序與篩選", () => {
    expect(trustList(stats, "streakBuy", 10).map((s) => s.symbol)).toEqual(["2330"]);
    expect(trustList(stats, "streakSell", 10).map((s) => s.symbol)).toEqual(["1101"]);
    expect(trustList(stats, "sell5", 10)[0].symbol).toBe("1101");
    expect(trustList(stats, "turnToBuy", 10).map((s) => s.symbol)).toEqual(["2454"]);
    expect(trustList(stats, "buy5", 1)).toHaveLength(1);
  });

  it("連續天數延續到最舊一天時標 capped", () => {
    const s = computeTrustStats(tables({ "2330": [1, 1, 1] }, 3), { price: new Map(), avgVolume: new Map(), shares: new Map() })[0];
    expect(s).toMatchObject({ streakDays: 3, streakCapped: true });
  });
});

describe("投信動向權限", () => {
  it("兩支 API 需要「投信動向」權限，只有市場熱度不夠", () => {
    for (const p of ["/api/market/investment-trust", "/api/market/trust-holdings"]) {
      const a = routeAccess(p);
      expect(a).toEqual({ kind: "user", need: [PERM.TRUST_FLOW] });
      expect(hasPerm([PERM.MARKET_HEAT], (a as { need: number[] }).need)).toBe(false);
      expect(hasPerm([PERM.TRUST_FLOW], (a as { need: number[] }).need)).toBe(true);
      expect(hasPerm([PERM.SUPER_ADMIN], (a as { need: number[] }).need)).toBe(true);
    }
    // 其他 /api/market 照舊是市場熱度
    expect(routeAccess("/api/market/institutional-rank")).toEqual({ kind: "user", need: [PERM.MARKET_HEAT] });
  });
});
