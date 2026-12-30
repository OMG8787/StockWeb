import { describe, expect, it, vi } from "vitest";
import { DEFAULT_STRATEGY_CONFIG, evaluateStrategy, type StrategyConfig, type UserIndicator } from "@/lib/strategy/engine";
import type { EvalContext } from "@/lib/strategy/indicatorCatalog";
import {
  addToPool,
  DUAL_BOARD_REFILL_MAX,
  needsRefill,
  buildMuseSnapshot,
  divergence,
  dualBoardPhase,
  mergePool,
  museBoard,
  museResultOf,
  museVersionOf,
  pickOutcome,
  processBatch,
  scoreBoards,
  summaryOf,
  systemBoard,
  trackedSymbols,
  type BoardEntry,
  type DualBoardDay,
  type DualBoardSummary,
  type MuseResult,
  type SystemResult,
} from "@/lib/dualBoard/core";
import { boardView } from "@/lib/dualBoard/report";

/** 台北時間 → Date（UTC＝台北−8） */
const tp = (iso: string) => new Date(Date.parse(iso + "Z") - 8 * 3600_000);

const IND: UserIndicator[] = [
  { id: "a", name: "站上20日線", typeId: "price_vs_ma", params: { period: 20, op: "gt" } },
  { id: "b", name: "站上5日線", typeId: "price_vs_ma", params: { period: 5, op: "gt" } },
  { id: "c", name: "PE<20", typeId: "pe", params: { op: "lt", value: 20 } },
];
const cfgOf = (w: Record<string, number>, buyScore = 2): StrategyConfig => ({ ...DEFAULT_STRATEGY_CONFIG, mode: "score", weights: w, buyScore });

/** 一路上漲的日K（收盤在 5／20 日線之上） */
function rising(n = 30, date = "2026-12-29"): EvalContext {
  const candles = Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.parse(date) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    const c = 100 + i;
    return { time: d, open: c, high: c + 1, low: c - 1, close: c, volume: 1000 };
  });
  return { symbol: "2330", market: "TW", candles };
}

function entry(sym: string, muse: Partial<MuseResult> | null, system: Partial<SystemResult> | null, turnover = 0): BoardEntry {
  return {
    symbol: sym,
    name: sym,
    turnover,
    from: ["成交值前200"],
    close: 100,
    muse: muse ? { score: 0, buy: false, hits: [], missing: [], missingWeight: 0, ...muse } : null,
    system: system ? { code: "avoid", label: "先不要買", buy: false, support: 0, against: 0, net: 0, confidence: null, confRank: 3, facets: [], reason: "", ...system } : null,
  };
}

describe("雙榜：時段", () => {
  it("盤中與白天不跑；交易日 16:50 後建池；晚上到隔天 08:00 只延續", () => {
    expect(dualBoardPhase(tp("2026-12-29T10:00:00"))).toBe("idle"); // 週二盤中
    expect(dualBoardPhase(tp("2026-12-29T13:30:00"))).toBe("idle");
    expect(dualBoardPhase(tp("2026-12-29T16:49:00"))).toBe("idle");
    expect(dualBoardPhase(tp("2026-12-29T16:50:00"))).toBe("build");
    expect(dualBoardPhase(tp("2026-12-29T23:59:00"))).toBe("build");
    expect(dualBoardPhase(tp("2026-12-30T07:59:00"))).toBe("continue");
    expect(dualBoardPhase(tp("2026-12-30T08:00:00"))).toBe("idle");
    expect(dualBoardPhase(tp("2027-01-02T17:00:00"))).toBe("continue"); // 週六不建新池
  });
});

describe("雙榜：股票池", () => {
  it("合併去重、記所有來源、只收 4 位數普通股、各來源上限與總上限", () => {
    const pool = mergePool(
      [
        { label: "成交值前200", items: [{ symbol: "2330", name: "台積電", turnover: 9e10 }, { symbol: "0050", turnover: 5e10 }, { symbol: "2317", name: "鴻海", turnover: 3e10 }] },
        { label: "今日建議", items: [{ symbol: "2317" }, { symbol: "5388", name: "中磊" }] },
        { label: "小奧模擬倉：價值倉", items: [{ symbol: "4540" }, { symbol: "2330" }, { symbol: "1101" }], cap: 2 },
      ],
      10,
    );
    expect(pool.map((p) => p.symbol)).toEqual(["2330", "2317", "5388", "4540"]);
    expect(pool.find((p) => p.symbol === "2317")!.from).toEqual(["成交值前200", "今日建議"]);
    expect(pool.find((p) => p.symbol === "2330")!.from).toEqual(["成交值前200", "小奧模擬倉：價值倉"]);
    expect(mergePool([{ label: "x", items: [{ symbol: "1101" }, { symbol: "1102" }, { symbol: "1103" }] }], 2)).toHaveLength(2);
  });

  it("補抓：新股票接在後面（不動原順序）、已在池裡只補記來源、總上限、補滿次數就不再補（BP81a6）", () => {
    const pool = [
      { symbol: "2330", name: "台積電", turnover: 9e10, from: ["成交值前60"] },
      { symbol: "2317", name: "鴻海", turnover: 3e10, from: ["成交值前60"] },
    ];
    const r = addToPool(pool, [{ label: "今日建議", items: [{ symbol: "2317" }, { symbol: "5388", name: "中磊" }, { symbol: "0050" }] }], 3);
    expect(r.added).toEqual(["5388"]);
    expect(r.pool.map((p) => p.symbol)).toEqual(["2330", "2317", "5388"]);
    expect(r.pool[1].from).toEqual(["成交值前60", "今日建議"]);
    expect(pool[1].from).toEqual(["成交值前60"]); // 原陣列不被改
    expect(addToPool(r.pool, [{ label: "x", items: [{ symbol: "1101" }] }], 3).added).toEqual([]);
    const m = [{ key: "action", label: "今日建議", reason: "逾時" }];
    expect(needsRefill({ missing: m, refillTries: 0 })).toBe(true);
    expect(needsRefill({ missing: m, refillTries: DUAL_BOARD_REFILL_MAX })).toBe(false);
    expect(needsRefill({ missing: [], refillTries: 0 })).toBe(false);
    expect(needsRefill({})).toBe(false);
  });

  it("收盤價追蹤＝股票池＋近期上榜", () => {
    const recent = [{ muse: [["6669", 7, true]], system: [["3008", 3, true]] }] as unknown as DualBoardSummary[];
    expect([...trackedSymbols([{ symbol: "2330", name: "", turnover: 1, from: [] }], recent)].sort()).toEqual(["2330", "3008", "6669"]);
  });
});

describe("雙榜：小奧分數由策略引擎算", () => {
  it("權重改了分數跟著變、版本雜湊不同；參數改了版本也不同", () => {
    const ctx = rising();
    const c1 = cfgOf({ a: 2, b: 1.5 });
    const c2 = cfgOf({ a: 1, b: 1.5 });
    const r1 = museResultOf(evaluateStrategy(c1, IND, ctx), c1);
    const r2 = museResultOf(evaluateStrategy(c2, IND, ctx), c2);
    expect(r1.score).toBe(3.5);
    expect(r1.buy).toBe(true);
    expect(r2.score).toBe(2.5);
    expect(museVersionOf(c1, IND)).not.toBe(museVersionOf(c2, IND));
    expect(museVersionOf(c1, IND)).toBe(museVersionOf(cfgOf({ b: 1.5, a: 2 }), IND)); // 順序不影響
    const ind2 = IND.map((i) => (i.id === "a" ? { ...i, params: { ...i.params, period: 60 } } : i));
    expect(museVersionOf(c1, ind2)).not.toBe(museVersionOf(c1, IND));
  });

  it("缺資料的條件標 missing、不計分（不是靜默 0 分）", () => {
    const c = cfgOf({ a: 2, c: 1 });
    const r = museResultOf(evaluateStrategy(c, IND, rising()), c);
    expect(r.score).toBe(2);
    expect(r.missing).toEqual(["PE<20"]);
    expect(r.missingWeight).toBe(1);
    expect(r.hits.find((h) => h[0] === "c")![1]).toBeNull();
  });

  it("快照：權重排序、只靠日K的條件才標可回測", () => {
    const snap = buildMuseSnapshot({ id: "ST1", name: "小奧規則 v1", userId: "U1", config: cfgOf({ a: 1, c: 1.5 }) }, IND);
    expect(snap.weights.map((w) => [w.name, w.backtestable])).toEqual([
      ["PE<20", false],
      ["站上20日線", true],
    ]);
    expect(snap.indicators.map((i) => i.id).sort()).toEqual(["a", "c"]);
  });
});

describe("雙榜：排序與分歧", () => {
  const es = [
    entry("1111", { score: 8.5, buy: true }, { buy: false, net: -1 }, 10),
    entry("2222", { score: 11.5, buy: true }, { buy: true, code: "buy", net: 4, confidence: "中", confRank: 1 }, 5),
    entry("3333", { score: 3.5, buy: false }, { buy: true, code: "buy", net: 2, confidence: "高", confRank: 0 }, 1),
    entry("4444", null, { buy: false, net: 0 }),
    entry("5555", { score: 9, buy: true }, null),
  ];
  it("小奧榜依分數、系統榜建議買進在前再看把握程度；缺資料的不排", () => {
    expect(museBoard(es).map((e) => e.symbol)).toEqual(["2222", "5555", "1111", "3333"]);
    expect(systemBoard(es).map((e) => e.symbol)).toEqual(["3333", "2222", "4444", "1111"]);
  });
  it("分歧：兩邊都有結果才算", () => {
    const d = divergence(es);
    expect(d.museOnly.map((e) => e.symbol)).toEqual(["1111"]);
    expect(d.systemOnly.map((e) => e.symbol)).toEqual(["3333"]);
  });
  it("API 檢視：分歧附逐項命中與兩邊理由、榜單不附", () => {
    const day: DualBoardDay = {
      v: 1,
      date: "2026-12-29",
      createdAt: "",
      updatedAt: "",
      completedAt: null,
      muse: buildMuseSnapshot({ id: "ST1", name: "v1", userId: "U", config: cfgOf({ a: 2 }) }, IND),
      systemVersion: "stock-rating:v10",
      pool: es.map((e) => ({ symbol: e.symbol, name: e.name, turnover: e.turnover, from: e.from })),
      pending: ["6666"],
      entries: Object.fromEntries(es.map((e) => [e.symbol, { ...e, muse: e.muse ? { ...e.muse, hits: [["a", 1, "收盤 10"]] } : null }])),
      notes: [],
      closes: {},
      bench: null,
    };
    const v = boardView(day);
    expect(v.progress).toMatchObject({ done: 4, total: 5, complete: false });
    expect(v.museBoard[0].muse!.passed).toEqual([{ name: "站上20日線", weight: 2 }]);
    expect(v.museBoard[0].muse!.hits).toBeUndefined();
    expect(v.divergence.museOnly[0].muse!.hits![0]).toMatchObject({ name: "站上20日線", pass: true });
    expect(v.divergence.museOnly[0].system).toHaveProperty("reason");
    expect(v.dataGaps).toMatchObject({ museMissing: 1, systemMissing: 1 });
    expect(summaryOf(day).complete).toBe(false);
  });
});

describe("雙榜：分批與時間預算", () => {
  it("最多處理 limit 檔；超過期限不再開始新的一檔；剩下的順序不變", async () => {
    let t = 0;
    const r = await processBatch(["a", "b", "c", "d", "e"], {
      limit: 4,
      concurrency: 1,
      deadline: 2,
      now: () => t,
      run: async (s) => {
        t++;
        return s.toUpperCase();
      },
    });
    expect([...r.done.keys()]).toEqual(["a", "b", "c"]);
    expect(r.remaining).toEqual(["d", "e"]);
    const all = await processBatch(["a", "b"], { limit: 20, concurrency: 2, deadline: Infinity, run: async (s) => s });
    expect(all.remaining).toEqual([]);
  });
});

describe("雙榜：1／5／20 日計分", () => {
  const sum = (date: string, closes: Record<string, number>, bench: number, picks: { muse?: Array<[string, number, boolean]>; system?: Array<[string, number, boolean]> } = {}, museVersion = "v1"): DualBoardSummary => ({
    v: 1,
    date,
    complete: true,
    museVersion,
    systemVersion: "s10",
    muse: picks.muse ?? [],
    system: picks.system ?? [],
    closes,
    bench,
  });
  const days = [
    sum("2026-12-01", { A: 100, B: 50 }, 200, { muse: [["A", 9, true], ["B", 4, false]], system: [["B", 3, true]] }),
    sum("2026-12-02", { A: 90, B: 55 }, 202),
    sum("2026-12-03", { A: 110, B: 45 }, 204, { muse: [["A", 8, true]] }, "v2"),
    sum("2026-12-04", { A: 121, B: 40 }, 206),
  ];

  it("單筆：報酬、超額 vs 0050、期間最大回撤；沒滿期是 pending、缺價跳過", () => {
    const o = pickOutcome(days, 0, "A", 2);
    expect(o).not.toBe("skip");
    const s = o as { ret: number; excess: number; mdd: number };
    expect(s.ret).toBeCloseTo(10);
    expect(s.excess).toBeCloseTo(10 - 2);
    expect(s.mdd).toBeCloseTo(-10);
    expect(pickOutcome(days, 2, "A", 5)).toBe("pending");
    expect(pickOutcome(days, 0, "Z", 1)).toBe("skip");
  });

  it("雙方並列、前N與只算買進分開、依版本分開且保留舊版", () => {
    const sc = scoreBoards(days, [1, 2]);
    const get = (board: string, subset: string, version: string) => sc.find((x) => x.board === board && x.subset === subset && x.version === version)!;
    const museAll1 = get("muse", "top", "all").horizons[0];
    // 12/01 A −10%、B +10%；12/03 A +10%
    expect(museAll1.n).toBe(3);
    expect(museAll1.winRate).toBeCloseTo(66.67);
    expect(museAll1.avgReturn).toBeCloseTo(3.33);
    expect(get("muse", "buy", "all").horizons[0].n).toBe(2); // B 沒達門檻
    expect(get("muse", "top", "v1").horizons[0].n).toBe(2);
    expect(get("muse", "top", "v2").horizons[0].n).toBe(1);
    const sys = get("system", "top", "all").horizons[1]; // B 兩天 50→45 −10%
    expect(sys.n).toBe(1);
    expect(sys.avgReturn).toBeCloseTo(-10);
    expect(sys.avgExcess).toBeCloseTo(-10 - 2);
    expect(sys.worstDrawdown).toBeCloseTo(-10);
  });

  it("未完成的日子不計分", () => {
    const d2 = days.map((d, i) => (i === 0 ? { ...d, complete: false } : d));
    expect(scoreBoards(d2, [1]).find((x) => x.board === "system" && x.subset === "top" && x.version === "all")!.horizons[0].n).toBe(0);
  });
});

describe("雙榜：排程入口", () => {
  it("盤中與白天直接略過、不碰資料庫", async () => {
    const store = await import("@/lib/dualBoard/store");
    const { runDualBoardDue } = await import("@/lib/dualBoard/job");
    const spy = vi.spyOn(store, "readLatestDate");
    expect(await runDualBoardDue(tp("2026-12-29T10:00:00"))).toContain("略過：非計算時段");
    expect(await runDualBoardDue(tp("2026-12-29T15:00:00"))).toContain("略過：非計算時段");
    expect(spy).not.toHaveBeenCalled();
  }, 20_000); // 全套負載下第一次 import 會超過預設 5 秒（12/30 實測 6.1 秒）
});
