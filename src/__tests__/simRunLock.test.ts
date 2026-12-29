import { beforeEach, describe, expect, it, vi } from "vitest";

// FBceffd94（2026-12-29）：手動 run 與 13:00 自動班次同時跑，同一組買進記兩次、持股現金只扣一次、手動檢查紀錄被蓋掉。
// 修法：每倉一把鎖＋鎖內重讀。這裡用記憶體儲存跑真的 persistSimResult／getSimFresh，模擬兩個執行併發。
const names = ["2374", "2618", "3036"];
const cfg = { mode: "rules", buy: { ids: [], match: 0 }, sell: { ids: [] }, screens: [], screenMode: "union", stopLossPct: 8, takeProfitPct: 0, maxHoldDays: 0, positionPct: 10, maxPositions: 10 };

vi.mock("@/lib/data/kv", async (orig) => ({ ...(await orig<typeof import("@/lib/data/kv")>()), redis: null }));
vi.mock("@/lib/strategy/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/strategy/store")>()),
  prefetchStrategyTables: async () => {},
  listStrategies: async () => [{ id: "st", config: cfg }],
  listIndicators: async () => [],
}));
vi.mock("@/lib/strategy/screen", () => ({
  runSources: async () => ({ items: names.map((s) => ({ symbol: s, market: "TW", name: s })), errors: [], emptyNotes: [], labels: [] }),
}));
vi.mock("@/lib/strategy/engine", async (orig) => ({
  ...(await orig<typeof import("@/lib/strategy/engine")>()),
  evaluateStrategy: () => ({ buy: true, sell: false, score: 1, summary: "符合", sellSummary: "" }),
}));
vi.mock("@/lib/marketStatus", async (orig) => ({ ...(await orig<typeof import("@/lib/marketStatus")>()), getMarketStatus: () => "open", twClosedReason: () => null }));
vi.mock("@/lib/data/quoteBatch", () => ({ getQuotesBatch: async (l: unknown[]) => l.map(() => null) }));
// 每檔日K延遲 30 毫秒，讓兩個執行真的重疊
vi.mock("@/lib/data/chartLive", () => ({
  getChartLive: async () => {
    await new Promise((r) => setTimeout(r, 30));
    const { taipeiDayKey } = await import("@/lib/pollingSchedule");
    return { candles: [{ time: taipeiDayKey(new Date()), open: 50, high: 50, low: 50, close: 50, volume: 1 }] };
  },
}));
vi.mock("@/lib/data", async (orig) => ({ ...(await orig<typeof import("@/lib/data")>()), getQuote: async () => null, getIndices: async () => [] }));

import { MemoryStore, setStoreForTests, type Row } from "@/lib/auth/store";
import { runSim, runSimManual, withFreshSim, resetSharedIntradayCacheForTests } from "@/lib/strategy/runner";
import { getSimFresh, listSimHistory } from "@/lib/strategy/store";
import { resetSimLocksForTests, SimBusyError, withStrategySimLock } from "@/lib/strategy/simLock";
import { findDuplicateSimTrades } from "@/lib/strategy/simTradeDedup";

let store: MemoryStore;
const simRow: Row = {
  ID: "s1", UserId: "u", Account: "a", Name: "價值倉", StrategyId: "st", Universe: "sources", Sources: JSON.stringify([{ source: "ai" }]), SourceMode: "union",
  InitialCash: "1000000", Cash: "1000000", Equity: "1000000", ReturnPct: "0", AutoTrade: "TRUE", Schedule: "intraday", Positions: "[]", CheckLog: "[]",
  LastRunDay: "", LastRunNote: "", CreatedAt: "2026-12-29 09:00:00",
};

beforeEach(async () => {
  store = new MemoryStore();
  setStoreForTests(store);
  resetSimLocksForTests();
  resetSharedIntradayCacheForTests();
  await store.batch([{ op: "append", table: "Sims", row: simRow }]);
});

describe("模擬倉併發執行（鎖＋鎖內重讀）", () => {
  it("手動 run 與自動 13:00 同時跑：只有一組交易、兩筆檢查紀錄都在、持股現金與交易逐筆對得上", async () => {
    const auto = withFreshSim("s1", null, "自動檢查", 5_000, (sim) => runSim(sim, { mode: "intraday", slot: "1300" }));
    const manual = runSimManual("u", "s1", { waitMs: 5_000 });
    const [a, m] = await Promise.all([auto, manual]);
    expect(a.trades + m.trades).toBe(3);
    const { trades } = await listSimHistory("u", "s1");
    expect(trades).toHaveLength(3);
    expect(new Set(trades.map((t) => t.symbol))).toEqual(new Set(names));
    // 每筆交易帶 runId 與 slot
    expect(trades.every((t) => t.runId && t.slot)).toBe(true);
    const sim = await getSimFresh("u", "s1");
    expect(sim.positions.map((p) => p.symbol).sort()).toEqual([...names].sort());
    const spent = trades.reduce((s, t) => s + t.shares * t.price + t.fee, 0);
    expect(sim.cash).toBeCloseTo(1_000_000 - spent, 1);
    expect(sim.checkLog.map((c) => c.slot).sort()).toEqual(["1300", "manual"]);
  });

  it("拿不到鎖：等超過時限丟 SimBusyError（API 回 409）", async () => {
    let release!: () => void;
    const holding = withStrategySimLock("s1", "13:00 自動檢查", () => new Promise<void>((r) => (release = r)));
    await new Promise((r) => setTimeout(r, 10));
    const err = await runSimManual("u", "s1", { waitMs: 50 }).catch((e) => e);
    expect(err).toBeInstanceOf(SimBusyError);
    expect(err.status).toBe(409);
    expect(err.message).toContain("13:00 自動檢查");
    release();
    await holding;
  });
});

describe("作廢的重複交易", () => {
  const tr = (id: string, at: string, extra: Partial<Row> = {}): Row => ({
    ID: id, SimId: "s1", UserId: "u", Account: "a", Day: "2026-12-29", At: at, Side: "buy", Market: "TW", Symbol: "4540", Name: "全球傳動",
    Shares: "2008", Price: "74.7", Fee: "213", Pnl: "", Source: "auto", Reason: "符合", ...extra,
  });
  it("同倉同代號同方向同股數同價、相隔不到 2 分鐘＝重複；超過 2 分鐘或價格不同不算", () => {
    const rows = [tr("T1", "2026-12-29 13:00:53"), tr("T2", "2026-12-29 13:00:55"), tr("T3", "2026-12-29 13:05:00"), tr("T4", "2026-12-29 13:00:56", { Price: "75" })];
    const d = findDuplicateSimTrades(rows);
    expect(d.map((x) => x.id)).toEqual(["T2"]);
    expect(d[0].keepId).toBe("T1");
    expect(d[0].reason).toMatch(/^dup:T1/);
  });
  it("作廢筆不進交易列表與統計，另列在 voidedTrades", async () => {
    await store.batch([
      { op: "append", table: "SimTrades", row: tr("T1", "2026-12-29 13:00:53") },
      { op: "append", table: "SimTrades", row: tr("T2", "2026-12-29 13:00:55", { Void: "dup:T1" }) },
    ]);
    const h = await listSimHistory("u", "s1");
    expect(h.trades.map((t) => t.id)).toEqual(["T1"]);
    expect(h.voidedTrades?.map((t) => [t.id, t.void])).toEqual([["T2", "dup:T1"]]);
  });
});
