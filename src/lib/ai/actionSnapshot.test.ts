import { describe, expect, it, vi } from "vitest";

vi.mock("./actionBrief", () => ({ getActionListForSnapshot: vi.fn(), getActionBrief: vi.fn() }));
vi.mock("@/lib/data/quoteBatch", () => ({ getQuotesBatch: vi.fn(async (r: Array<{ symbol: string }>) => r.map((x) => ({ symbol: x.symbol, name: `n${x.symbol}`, price: 100 }))) }));
vi.mock("@/lib/data/quoteRelay", () => ({ quoteRelayOrigin: () => null, relayGetJson: vi.fn() }));
vi.mock("@/lib/data/chart", () => ({ getChart: vi.fn() }));
vi.mock("@/lib/data/durable", () => ({ readDurable: vi.fn(), writeDurable: vi.fn() }));

import { aggregate, scoreItem, snapshotFreshness, snapshotKey, takeActionSnapshotDue, weekStartOf, weeklyStats } from "./actionSnapshot";
import { getActionBrief, getActionListForSnapshot, type ActionBrief } from "./actionBrief";
import { readDurable, writeDurable } from "@/lib/data/durable";

const bars = (start: number, closes: number[]) =>
  closes.map((close, i) => ({ time: `2026-12-${String(start + i).padStart(2, "0")}`, open: close, high: close, low: close, close, volume: 1 }));

describe("今日建議存檔計分（FBcb7e68）", () => {
  it("基準＝當天收盤；1／5 日報酬、超額 vs 0050、最大回撤；20 日未到期為 null", () => {
    const stock = bars(1, [100, 98, 95, 101, 104, 110, 111]);
    const bench = bars(1, [50, 50.5, 50, 51, 51, 52, 52]);
    const r = scoreItem("2026-12-01", "picks", { symbol: "2330", name: "台積電" }, stock, bench);
    expect(r.basePrice).toBe(100);
    expect(r.results[1]).toMatchObject({ endDate: "2026-12-02", endPrice: 98, returnPct: -2, benchPct: 1, excessPct: -3, maxDrawdownPct: -2 });
    expect(r.results[5]).toMatchObject({ endDate: "2026-12-06", returnPct: 10, benchPct: 4, excessPct: 6, maxDrawdownPct: -5 });
    expect(r.results[20]).toBeNull();
  });

  it("存檔當天沒有官方收盤（日K抓不到）→ 全部 null，不當 0", () => {
    const r = scoreItem("2026-12-09", "wouldPick", { symbol: "x", name: "x" }, bars(1, [1, 2]), null);
    expect(r.basePrice).toBeNull();
    expect(r.baseBasis).toBeNull();
    expect(Object.values(r.results).every((v) => v === null)).toBe(true);
  });

  it("當天收盤還沒出來：basePrice 先放存檔當下價、標 snapshot，報酬不算；收盤出來改用收盤", () => {
    const pending = scoreItem("2026-12-09", "picks", { symbol: "x", name: "x" }, bars(1, [1, 2]), null, 50);
    expect(pending).toMatchObject({ basePrice: 50, baseBasis: "snapshot" });
    expect(Object.values(pending.results).every((v) => v === null)).toBe(true);
    expect(scoreItem("2026-12-01", "picks", { symbol: "x", name: "x" }, bars(1, [10, 11]), null, 50)).toMatchObject({ basePrice: 10, baseBasis: "close" });
  });

  it("三組分開統計；notChase 附 avoidedPct（跑輸 0050 的比例）", () => {
    const bench = bars(1, [50, 50, 50, 50, 50, 50]);
    const up = scoreItem("2026-12-01", "picks", { symbol: "a", name: "a" }, bars(1, [10, 11, 11, 11, 11, 11]), bench);
    const down = scoreItem("2026-12-01", "notChase", { symbol: "b", name: "b" }, bars(1, [10, 9, 9, 9, 9, 9]), bench);
    const stats = aggregate([up, down]);
    expect(stats.find((s) => s.group === "picks" && s.horizon === 1)).toMatchObject({ n: 1, winRatePct: 100, avgReturnPct: 10, avgExcessPct: 10 });
    expect(stats.find((s) => s.group === "notChase" && s.horizon === 1)).toMatchObject({ n: 1, winRatePct: 0, avoidedPct: 100 });
    expect(stats.find((s) => s.group === "wouldPick" && s.horizon === 1)).toMatchObject({ n: 0, winRatePct: null });
  });
});

describe("今日建議存檔（一天一份、不改寫）", () => {
  // 2026-12-30（週三）10:00 台北
  const at = new Date("2026-12-30T02:00:00Z");
  const listOf = (over: Partial<Awaited<ReturnType<typeof getActionListForSnapshot>>> = {}) => ({
    picks: [], uncapped: Array.from({ length: 11 }, (_, i) => ({ symbol: `23${10 + i}`, name: `s${i}` })),
    notChase: { symbol: "3051", name: "力特" }, pause: "加權 38,541 跌破 60 日線 42,326，暫停新推薦", indexSummary: "加權 38,541",
    listAt: "2026-12-30T01:30:00Z", degradedReasons: [], gainersAvailable: true, ...over,
  });
  const briefOf = (over: Partial<ActionBrief> = {}) => ({
    text: "", usedAi: true, generatedAt: "2026-12-30T01:30:00Z", title: "今日建議", mode: "today", model: { name: "Gemini" }, picks: [],
    notChaseSymbol: "3311", listAt: "2026-12-30T01:45:00Z", marketPause: "加權跌破 60 日線，暫停新推薦", ...over,
  }) as ActionBrief;
  const snapOf = () => vi.mocked(writeDurable).mock.calls.filter((c) => c[0] === snapshotKey("2026-12-30")).at(-1)![1] as Record<string, unknown>;

  it("存使用者看到的那份：不追、AI 模型、名單日期、存檔當下價都有；wouldPick＝暫停前前 5 檔；已存過就不覆寫", async () => {
    vi.mocked(readDurable).mockResolvedValue(undefined);
    vi.mocked(getActionListForSnapshot).mockResolvedValue(listOf());
    vi.mocked(getActionBrief).mockResolvedValue(briefOf());
    expect(await takeActionSnapshotDue(at)).toBe("ok");
    const snap = snapOf();
    expect(snap.wouldPick).toHaveLength(5);
    expect(snap.uncapped).toHaveLength(11);
    expect(snap.notChase).toEqual({ symbol: "3311", name: "n3311" }); // 以使用者看到的為準，不是共用名單那檔
    expect(snap.ai).toMatchObject({ model: "Gemini", generatedAt: "2026-12-30T01:30:00Z" });
    expect(snap.listDate).toBe("2026-12-30");
    expect(snap.missing).toEqual([]);
    expect((snap.prices as Record<string, number>)["2310"]).toBe(100);
    expect(String(snap.pause)).toContain("60 日線");
    vi.mocked(readDurable).mockResolvedValueOnce({ day: "2026-12-30" });
    expect(await takeActionSnapshotDue(at)).toBe("already");
  });

  it("盤前名單／前一天的 AI 解說：11:00 前等下一輪；11:00 後照存並寫明缺什麼", async () => {
    vi.mocked(readDurable).mockResolvedValue(undefined);
    vi.mocked(writeDurable).mockClear();
    vi.mocked(getActionListForSnapshot).mockResolvedValue(listOf({ notChase: null, gainersAvailable: false }));
    vi.mocked(getActionBrief).mockResolvedValue(briefOf({ listAt: "2026-12-30T00:27:00Z", generatedAt: "2026-12-29T13:35:00Z", notChaseSymbol: undefined }));
    expect(await takeActionSnapshotDue(at)).toMatch(/^waiting-fresh: 名單不是今天盤中算的（listAt 2026-12-30 08:27）；AI 解說不是今天盤中寫的/);
    expect(vi.mocked(writeDurable)).not.toHaveBeenCalled();
    expect(await takeActionSnapshotDue(new Date("2026-12-30T03:05:00Z"))).toMatch(/^ok \(missing: /);
    const snap = snapOf();
    expect((snap.missing as string[]).length).toBe(2);
    expect(snap.notChase).toBeNull();
    expect(snap.notChaseReason).toBe("漲幅榜無資料");
  });

  it("新鮮度：程式版（沒有 AI）也算缺", () => {
    expect(snapshotFreshness("2026-12-30", briefOf({ usedAi: false, model: undefined }))).toEqual(["AI 解說沒有產生（程式版）"]);
    expect(snapshotFreshness("2026-12-30", null)).toHaveLength(1);
  });
  it("09:30 前、收盤後、週末不存", async () => {
    expect(await takeActionSnapshotDue(new Date("2026-12-30T01:20:00Z"))).toBe("skipped");
    expect(await takeActionSnapshotDue(new Date("2026-12-30T06:00:00Z"))).toBe("skipped");
    expect(await takeActionSnapshotDue(new Date("2027-01-02T02:00:00Z"))).toBe("skipped");
  });
});

describe("今日建議每週檢視（FBcb7e68 需求 6）", () => {
  it("依存檔日所在週（週一起算）分組，新到舊", () => {
    expect(weekStartOf("2026-12-31")).toBe("2026-12-28");
    expect(weekStartOf("2026-12-28")).toBe("2026-12-28");
    expect(weekStartOf("2027-01-03")).toBe("2026-12-28"); // 週日歸前一週
    const it0 = (day: string, ret: number) => ({ day, group: "picks" as const, symbol: "2330", name: "台積電", basePrice: 100, baseBasis: "close" as const, baseDate: day, results: { 1: { endDate: day, endPrice: 100 + ret, returnPct: ret, benchPct: 0, excessPct: ret, maxDrawdownPct: 0 }, 5: null, 20: null } });
    const w = weeklyStats([it0("2026-12-29", 1), it0("2026-12-31", -1), it0("2027-01-04", 2)]);
    expect(w.map((x) => x.week)).toEqual(["2027-01-04", "2026-12-28"]);
    expect(w[1].days).toEqual(["2026-12-29", "2026-12-31"]);
    expect(w[1].stats.find((s) => s.group === "picks" && s.horizon === 1)).toMatchObject({ n: 2, winRatePct: 50, avgReturnPct: 0 });
  });
});

