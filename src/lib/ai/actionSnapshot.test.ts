import { describe, expect, it, vi } from "vitest";

vi.mock("./actionBrief", () => ({ peekActionListForSnapshot: vi.fn(), peekActionAiModel: vi.fn(async () => null) }));
vi.mock("@/lib/data/chart", () => ({ getChart: vi.fn() }));
vi.mock("@/lib/data/durable", () => ({ readDurable: vi.fn(), writeDurable: vi.fn() }));

import { aggregate, scoreItem, snapshotKey, takeActionSnapshotDue, weekStartOf, weeklyStats } from "./actionSnapshot";
import { peekActionListForSnapshot } from "./actionBrief";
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
    expect(Object.values(r.results).every((v) => v === null)).toBe(true);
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
  it("暫停日：picks 空、wouldPick＝暫停前前 5 檔、附暫停原因與不追標的；已存過就不覆寫", async () => {
    vi.mocked(readDurable).mockResolvedValue(undefined);
    vi.mocked(peekActionListForSnapshot).mockResolvedValue({
      picks: [], uncapped: Array.from({ length: 11 }, (_, i) => ({ symbol: `23${10 + i}`, name: `s${i}` })),
      notChase: { symbol: "3051", name: "力特" }, pause: "加權 38,541 跌破 60 日線 42,326，暫停新推薦", indexSummary: "加權 38,541", listAt: "09:30", degradedReasons: [],
    });
    expect(await takeActionSnapshotDue(at)).toBe("ok");
    const snap = vi.mocked(writeDurable).mock.calls.find((c) => c[0] === snapshotKey("2026-12-30"))![1] as { wouldPick: unknown[]; uncapped: unknown[]; notChase: unknown; pause: string };
    expect(snap.wouldPick).toHaveLength(5);
    expect(snap.uncapped).toHaveLength(11);
    expect(snap.notChase).toEqual({ symbol: "3051", name: "力特" });
    expect(snap.pause).toContain("60 日線");
    vi.mocked(readDurable).mockResolvedValueOnce({ day: "2026-12-30" });
    expect(await takeActionSnapshotDue(at)).toBe("already");
  });
  it("09:05 前、收盤後、週末不存", async () => {
    expect(await takeActionSnapshotDue(new Date("2026-12-30T00:30:00Z"))).toBe("skipped");
    expect(await takeActionSnapshotDue(new Date("2026-12-30T06:00:00Z"))).toBe("skipped");
    expect(await takeActionSnapshotDue(new Date("2027-01-02T02:00:00Z"))).toBe("skipped");
  });
});

describe("今日建議每週檢視（FBcb7e68 需求 6）", () => {
  it("依存檔日所在週（週一起算）分組，新到舊", () => {
    expect(weekStartOf("2026-12-31")).toBe("2026-12-28");
    expect(weekStartOf("2026-12-28")).toBe("2026-12-28");
    expect(weekStartOf("2027-01-03")).toBe("2026-12-28"); // 週日歸前一週
    const it0 = (day: string, ret: number) => ({ day, group: "picks" as const, symbol: "2330", name: "台積電", basePrice: 100, baseDate: day, results: { 1: { endDate: day, endPrice: 100 + ret, returnPct: ret, benchPct: 0, excessPct: ret, maxDrawdownPct: 0 }, 5: null, 20: null } });
    const w = weeklyStats([it0("2026-12-29", 1), it0("2026-12-31", -1), it0("2027-01-04", 2)]);
    expect(w.map((x) => x.week)).toEqual(["2027-01-04", "2026-12-28"]);
    expect(w[1].days).toEqual(["2026-12-29", "2026-12-31"]);
    expect(w[1].stats.find((s) => s.group === "picks" && s.horizon === 1)).toMatchObject({ n: 2, winRatePct: 50, avgReturnPct: 0 });
  });
});

