import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 預測帳本測試一律用記憶體版 KV，不碰正式 Redis
vi.mock("@/lib/data/kv", async () => {
  const { RuntimeKv } = await import("@/lib/data/runtimeKv");
  return { kvEnabled: true, redis: new RuntimeKv() };
});

const ledger = await import("@/lib/predictions/ledger");
const calc = await import("@/lib/global/linkageForecastCalc");
const lf = await import("@/lib/global/linkageForecast");
const { LINKAGE_RULES } = await import("@/lib/global/linkageForecastRules");
const { isSameSource } = await import("@/lib/global/linkageForecastConfig");

const NOW = Date.parse("2026-12-28T23:00:00Z"); // 台北 12/29 07:00
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

/** 產生交易日序列（略過週末） */
function series(start: string, closes: number[]) {
  const dates: string[] = [];
  let t = Date.parse(`${start}T00:00:00Z`);
  while (dates.length < closes.length) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) dates.push(d.toISOString().slice(0, 10));
    t += 86_400_000;
  }
  return { dates, closes };
}
/** 平穩小幅震盪，最後一天大漲 pct% */
function quietThenJump(n: number, pct: number) {
  const c: number[] = [];
  for (let i = 0; i < n; i++) c.push(100 * (1 + (i % 2 ? 0.003 : -0.003)));
  c.push(c[c.length - 1] * (1 + pct / 100));
  return c;
}

const basePred = (over: Partial<import("@/lib/predictions/ledger").Prediction> = {}): import("@/lib/predictions/ledger").Prediction => ({
  id: "lk-taiex-up-h1", source: "system", kind: "linkage", date: "2026-12-24", createdAt: "2026-12-24T23:00:00Z", target: "taiex", targetName: "台灣加權",
  expect: "up", horizon: 1, baseDate: "2026-12-24", expectedMove: 1, leader: null, basis: "測試", hitRate: 0.7, baseRate: 0.5, sampleSize: 40, ...over,
});

describe("異動偵測（回測與正式站共用）", () => {
  it("單日變動 ≥ 前 60 日標準差 2 倍才算大漲跌；只用當天以前的資料", () => {
    const s = series("2026-08-03", quietThenJump(80, 3));
    const t = calc.triggersAt(s, s.closes.length - 1, false);
    expect(t.find((x) => x.type === "bigMove")).toMatchObject({ dir: "up" });
    // 前一天平常波動，不是異動
    expect(calc.triggersAt(s, s.closes.length - 2, false).filter((x) => x.type === "bigMove")).toEqual([]);
  });
  it("detectAnomalies 列出牽動清單，已驗證排前面並附命中率與樣本數", () => {
    const vixUp = LINKAGE_RULES.find((r) => r.verified && r.leader === "vix" && r.dir === "up" && r.type === "bigMove");
    expect(vixUp).toBeTruthy();
    const a = lf.detectAnomalies({ vix: series("2026-08-03", quietThenJump(80, 15)) });
    expect(a.length).toBeGreaterThan(0);
    const big = a.find((x) => x.trigger.type === "bigMove")!;
    expect(big.impacts.length).toBeGreaterThan(0);
    expect(big.impacts[0].verified).toBe(true);
    expect(big.impacts[0].hitRate).not.toBeNull();
    expect(big.impacts[0].sampleSize).toBeGreaterThan(0);
  });
  it("同源配對（費半對那斯達克、VIX 對 S&P 500）不會出現在規則裡", () => {
    expect(isSameSource("sox", "ixic", null)).toBe(true);
    expect(isSameSource("taiex", "spx", 0.85)).toBe(true);
    expect(LINKAGE_RULES.some((r) => isSameSource(r.leader, r.target, null))).toBe(false);
  });
});

describe("系統每日預測", () => {
  it("只用已驗證規則；被牽動資產在異動日之後已有新收盤就不預測", () => {
    const vix = series("2026-08-03", quietThenJump(80, 15));
    const T = vix.dates.at(-1)!;
    const taiexFresh = series("2026-08-03", quietThenJump(80, 0));
    const preds = lf.buildSystemLinkagePredictions({ vix, taiex: taiexFresh }, T);
    const p = preds.find((x) => x.target === "taiex");
    expect(p).toBeTruthy();
    expect(p!.date).toBe(T);
    expect(p!.hitRate).not.toBeNull();
    // 台股多一根 T 之後的收盤 → 反應已開始，不預測
    const late = { dates: [...taiexFresh.dates, "2099-01-01"], closes: [...taiexFresh.closes, 100] };
    expect(lf.buildSystemLinkagePredictions({ vix, taiex: late }, T).find((x) => x.target === "taiex")).toBeUndefined();
    // 太舊的異動不預測
    expect(lf.buildSystemLinkagePredictions({ vix, taiex: taiexFresh }, "2027-03-01")).toEqual([]);
  });
  it("completedSeries 去掉還沒收盤的那根（台北今天；加密貨幣用 UTC 今天）", () => {
    const s = { dates: ["2026-12-27", "2026-12-28", "2026-12-29"], closes: [1, 2, 3] };
    expect(calc.completedSeries("taiex", s, NOW).dates).toEqual(["2026-12-27", "2026-12-28"]);
    expect(calc.completedSeries("btc", s, NOW).dates).toEqual(["2026-12-27"]);
  });
});

describe("預測帳本：一次寫入、不可覆蓋", () => {
  it("同來源同一天同 id 第二次寫入被拒絕，原內容不變", async () => {
    expect(await ledger.savePrediction(basePred())).toBe(true);
    expect(await ledger.savePrediction(basePred({ expect: "down", basis: "想改" }))).toBe(false);
    const rows = await ledger.listPredictions({ from: "2026-12-01", to: "2026-12-31" });
    const row = rows.find((r) => r.id === "lk-taiex-up-h1" && r.source === "system")!;
    expect(row.expect).toBe("up");
    expect(row.basis).toBe("測試");
    // 不同來源可以有同 id
    expect(await ledger.savePrediction(basePred({ source: "muse" }))).toBe(true);
  });

  it("到期計分另存，不改原預測；資料還不夠時保持待計分", async () => {
    const taiex = { dates: ["2026-12-23", "2026-12-24", "2026-12-25"], closes: [100, 100, 101.5] };
    const r1 = await ledger.scoreOpenPredictions({ series: async () => taiex });
    expect(r1.scored).toBe(2);
    const rows = await ledger.listPredictions({ from: "2026-12-01", to: "2026-12-31" });
    const sys = rows.find((r) => r.source === "system" && r.id === "lk-taiex-up-h1")!;
    expect(sys.score).toMatchObject({ directionCorrect: true, hit: true, endDate: "2026-12-25" });
    expect(sys.score!.actual).toBeCloseTo(1.5);
    expect(sys.score!.error).toBeCloseTo(0.5);
    expect(sys.expect).toBe("up");
    // 再跑一次不會重複計分
    expect((await ledger.scoreOpenPredictions({ series: async () => taiex })).scored).toBe(0);
    // 3 日窗還沒到期
    await ledger.savePrediction(basePred({ id: "lk-taiex-up-h3", horizon: 3 }));
    const r2 = await ledger.scoreOpenPredictions({ series: async () => taiex });
    expect(r2.scored).toBe(0);
    expect(r2.open).toBeGreaterThan(0);
  });

  it("計分規則：方向對但幅度不到預期一半＝方向正確、未命中", () => {
    expect(calc.scoreOutcome("up", 2, 0.5)).toMatchObject({ directionCorrect: true, hit: false });
    expect(calc.scoreOutcome("down", -1, -0.6)).toMatchObject({ directionCorrect: true, hit: true });
    expect(calc.scoreOutcome("down", null, 0.1)).toMatchObject({ directionCorrect: false, hit: false, error: null });
  });
});

describe("Muse 提交格式與雙方比較", () => {
  it("格式驗證：target 要是資產 key、expect 與幅度正負號一致、horizon 1～20", () => {
    const ok = ledger.parseMusePrediction({ target: "sox", expect: "down", horizon: 3, expectedMove: -1.2, basis: "油價大漲" }, 0, NOW);
    expect(ok).toMatchObject({ source: "muse", kind: "linkage", date: "2026-12-29", baseDate: "2026-12-29", id: "linkage-sox-down-h3" });
    expect(() => ledger.parseMusePrediction({ target: "xxx", expect: "up", horizon: 1, basis: "a" }, 0)).toThrow(/target/);
    expect(() => ledger.parseMusePrediction({ target: "sox", expect: "up", horizon: 1, expectedMove: -1, basis: "a" }, 0)).toThrow(/正負號/);
    expect(() => ledger.parseMusePrediction({ target: "sox", expect: "up", horizon: 30, basis: "a" }, 0)).toThrow(/horizon/);
    expect(() => ledger.parseMusePrediction({ target: "sox", expect: "up", horizon: 1 }, 0)).toThrow(/basis/);
    expect(ledger.parseMusePrediction({ kind: "rrg-rotation", target: "半導體類", expect: "leading", basis: "尾跡" }, 0, NOW)).toMatchObject({ horizon: 1, kind: "rrg-rotation" });
  });

  it("summarize／headToHead：各自的方向正確率、命中率，樣本少要標示", async () => {
    const rows = await ledger.listPredictions({ from: "2026-12-01", to: "2026-12-31" });
    const s = ledger.summarize(rows);
    const sys = s.find((x) => x.source === "system" && x.kind === "all")!;
    expect(sys.scored).toBe(1);
    expect(sys.directionAccuracy).toBe(100);
    expect(sys.smallSample).toBe(true);
    const h = ledger.headToHead(rows);
    expect(h.count).toBe(1);
    expect(h.scored).toBe(1);
    expect(h.systemCorrect).toBe(1);
    expect(h.museCorrect).toBe(1);
  });
});

describe("每日預測時段要落在 warm-cache 有觸發的時間（2026-12-26 獨立驗證：06:30～07:55 沒有排程）", async () => {
  const { inJobWindow } = await import("@/lib/global/linkageForecastJob");
  it("台北 08:00、08:25 在時段內，07:55、08:30 不在", () => {
    const at = (hm: string) => Date.parse(`2026-12-28T${hm}:00+08:00`);
    expect(inJobWindow(at("08:00"))).toBe(true);
    expect(inJobWindow(at("08:25"))).toBe(true);
    expect(inJobWindow(at("07:55"))).toBe(false);
    expect(inJobWindow(at("08:30"))).toBe(false);
  });
});

describe("個股預測（kind＝stock，2026-12-28 使用者「要做個股預測」）", () => {
  const snap = (code: string) => ({ code, label: code === "buy" ? "建議買進" : "建議先不要買", holdingLabel: "續抱", supportCount: 3, againstCount: 0, confidence: null, price: 100 });
  const series = { dates: ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"], closes: [100, 101, 99, 103] };

  it("格式驗證：target 要是台股代號（自動轉大寫）、expect up/down、horizon 1～20、幅度正負號一致", () => {
    const p = ledger.parseMusePrediction({ kind: "stock", target: "00631l", expect: "up", horizon: 3, expectedMove: 2, basis: "法人連買" }, 0, NOW);
    expect(p).toMatchObject({ kind: "stock", target: "00631L", id: "stock-00631l-up-h3", horizon: 3, expectedMove: 2 });
    expect(() => ledger.parseMusePrediction({ kind: "stock", target: "台積電", expect: "up", horizon: 3, basis: "a" }, 0)).toThrow(/台股代號/);
    expect(() => ledger.parseMusePrediction({ kind: "stock", target: "2330", expect: "flat", horizon: 3, basis: "a" }, 0)).toThrow(/expect/);
    expect(() => ledger.parseMusePrediction({ kind: "stock", target: "2330", expect: "down", horizon: 3, expectedMove: 2, basis: "a" }, 0)).toThrow(/正負號/);
  });

  it("計分：小奧方向與同時間評等方向分開算（建議買進＝看漲、先不要買＝不看漲）", async () => {
    const base = ledger.parseMusePrediction({ kind: "stock", target: "2330", expect: "down", horizon: 3, basis: "a" }, 0, NOW);
    const p = { ...base, baseDate: "2026-12-28", systemRating: snap("buy") };
    const sc = await ledger.scoreOne(p, { series: async () => null, stockSeries: async () => series });
    expect(sc).toMatchObject({ directionCorrect: false, systemCorrect: true, endDate: "2026-12-31", actual: 3, basePrice: 100, baseCloseDate: "2026-12-28", endPrice: 103 });
    const sc2 = await ledger.scoreOne({ ...p, systemRating: snap("avoid") }, { series: async () => null, stockSeries: async () => series });
    expect(sc2?.systemCorrect).toBe(false);
    // 還沒到期（horizon 超過現有收盤）不計分
    expect(await ledger.scoreOne({ ...p, horizon: 5 }, { series: async () => null, stockSeries: async () => series })).toBeNull();
  });

  it("stockVsRating：只統計有評等快照且已計分的小奧個股預測", () => {
    const row = (dir: boolean, sys: boolean | null) => ({
      ...ledger.parseMusePrediction({ kind: "stock", target: "2330", expect: "up", horizon: 1, basis: "a" }, 0, NOW),
      score: { id: "x", scoredAt: "", endDate: "", actual: 1, directionCorrect: dir, hit: dir, error: null, systemCorrect: sys },
    });
    expect(ledger.stockVsRating([row(true, false), row(false, true), row(true, null)])).toEqual({ scored: 2, museCorrect: 1, systemCorrect: 1, smallSample: true });
  });
});
