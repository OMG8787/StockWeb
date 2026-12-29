/**
 * Muse 提案影子組合（proposal.ts）：參數驗證、送出提案（一天一份、舊提案進歷史）、Muse 路線照提案參數實際執行、
 * 只寫 Muse key、採用條件與採用（保守派改用提案參數、影子組合結束）。外部資料與資料庫全部是記憶體假資料。
 */
import { describe, expect, it, vi } from "vitest";
import type { SimState } from "@/lib/simPortfolio/types";

const store = new Map<string, unknown>();
const writes: string[] = [];
const ticks = new Map<string, unknown>();
vi.mock("@/lib/simPortfolio/store", () => ({
  simStoreEnabled: true,
  readSimState: async (p = "aggressive") => (store.has(p) ? JSON.parse(JSON.stringify(store.get(p))) : null),
  writeSimState: async (s: unknown, p = "aggressive") => { writes.push(p); store.set(p, JSON.parse(JSON.stringify(s))); },
  readSimTick: async (p = "aggressive") => (ticks.get(p) ?? null),
  writeSimTick: async (t: unknown, p = "aggressive") => { ticks.set(p, JSON.parse(JSON.stringify(t))); },
  acquireSimLock: async () => true,
  releaseSimLock: async () => {},
  withSimLock: async (_p: string, fn: () => Promise<unknown>) => fn(),
  readSimStateCached: async (p = "aggressive") => (store.get(p) ?? null),
}));

const DAY = "2026-12-28";
function candles(n: number, start: number, step: number) {
  const out = [];
  const t0 = Date.UTC(2025, 11, 1);
  let k = 0;
  for (let i = 0; out.length < n; i++) {
    const d = new Date(t0 + i * 86400000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const c = start + step * k++;
    out.push({ time: d.toISOString().slice(0, 10), open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1000 });
  }
  return out.filter((c) => c.time < DAY);
}
const taiex = candles(300, 18000, 20); // 上升趨勢：大盤閘門放行
const stockCandles = candles(260, 50, 0.2); // 接近一年高點
const LIST = [
  { symbol: "2330", name: "台積電" },
  { symbol: "2317", name: "鴻海" },
  { symbol: "2454", name: "聯發科" },
];
const px = (s: string) => (s === "00632R" ? 5 : s === "00631L" ? 20 : s === "0050" ? 100 : 102);
const quote = (s: string) => ({ symbol: s, price: px(s), prevClose: px(s), open: px(s), high: px(s), low: px(s), change: 0, changePercent: 0 });

vi.mock("@/lib/data", () => ({
  getChart: async () => ({ candles: stockCandles }),
  getIndices: async () => [{ symbol: "TAIEX", price: 24000 }],
  getQuote: async (s: string) => quote(s),
  getQuotesBatch: async (xs: { symbol: string }[]) => xs.map((x) => quote(x.symbol)),
}));
vi.mock("@/lib/data/quote", () => ({ liveQuoteOnly: (q: unknown) => q }));
vi.mock("@/lib/data/chipsHistory", () => ({ getTwChipsHistory: async () => [] }));
vi.mock("@/lib/data/universe", () => ({ ensureTwUniverseWarm: async () => {} }));
vi.mock("@/lib/data/symbols", () => ({ resolveTwExchange: () => "TWSE" }));
vi.mock("@/lib/ai/actionBrief", () => ({ getUncappedActionList: async () => ({ list: LIST, listAt: DAY, degraded: false }) }));
vi.mock("@/lib/ai/stockRating", () => ({
  getStockRating: async (s: string) => ({
    market: "TW",
    name: LIST.find((x) => x.symbol === s)?.name ?? s,
    price: 102,
    rating: { code: "buy", label: "建議買進", reason: "測試", holdingCode: "hold", holdingLabel: "續抱" },
  }),
}));
vi.mock("@/lib/ai/siteRating", () => ({ ratingConfidence: () => ({ level: "高" }) }));
vi.mock("@/lib/ai/learning/regimeData", () => ({ getTaiexCandlesLong: async () => taiex }));
vi.mock("@/lib/simPortfolio/depth", () => ({
  getSimDepth: async (syms: string[]) =>
    new Map(syms.map((s) => [s, { last: px(s), prevClose: px(s), limitUp: null, limitDown: null, bestAsk: px(s), bestAskVol: 999, bestBid: px(s), bestBidVol: 999, volumeShares: 1e7, tradeDate: DAY }])),
}));

const actor = { uid: "u1", account: "Austin", name: "小奧" };
function reset() {
  store.clear();
  writes.length = 0;
}

describe("參數驗證 validateConsOverrides", () => {
  it("只回傳跟預設不同的、擋不能調的 key 與超出範圍", async () => {
    const { validateConsOverrides, ConsParamError } = await import("@/lib/simPortfolio/profiles");
    expect(validateConsOverrides({ atrMultiple: 2.5, maxPositions: 10 })).toEqual({ atrMultiple: 2.5 });
    expect(validateConsOverrides({ expiryDays: "30" })).toEqual({ expiryDays: 30 });
    expect(() => validateConsOverrides({ inverseEtf: "00632R" })).toThrow(ConsParamError);
    expect(() => validateConsOverrides({ atrMultiple: 9 })).toThrow(/1～4/);
    expect(() => validateConsOverrides({ maxPositions: 5.5 })).toThrow(/整數/);
    expect(() => validateConsOverrides({ newPositionPct: 0.2, maxPositionPct: 0.15 })).toThrow(/單檔上限/);
    expect(() => validateConsOverrides([])).toThrow(ConsParamError);
  });

  it("回測贏過的判斷：每段報酬不輸、回撤最多差 2 點", async () => {
    const { backtestBeats } = await import("@/lib/simPortfolio/proposal");
    const row = (proposalPct: number, currentPct: number, proposalMddPct: number, currentMddPct: number) => ({ label: "x", proposalPct, currentPct, proposalMddPct, currentMddPct });
    expect(backtestBeats([row(10, 8, -15, -14)])).toBe(true);
    expect(backtestBeats([row(10, 8, -17, -14)])).toBe(false);
    expect(backtestBeats([row(10, 8, -10, -12), row(1, 2, -5, -5)])).toBe(false);
    expect(backtestBeats([])).toBe(false);
  });
});

describe("送出提案、Muse 路線執行、採用", () => {

  it("送出後 12:30 照提案參數買進（最多 3 檔、每檔約 15%、期限 30 天），只寫 Muse key", async () => {
    reset();
    const { submitProposal } = await import("@/lib/simPortfolio/proposal");
    const { runConservativePortfolio } = await import("@/lib/simPortfolio/runConservative");
    const { SIM_SLOTS } = await import("@/lib/simPortfolio/rules");
    const p = await submitProposal(actor, { params: { maxPositions: 3, newPositionPct: 0.15, expiryDays: 30 }, reason: "測試：集中持股" }, new Date(`${DAY}T00:10:00Z`));
    expect(p.params).toEqual({ maxPositions: 3, newPositionPct: 0.15, expiryDays: 30 });
    // 還沒跑過：結算時點不建倉
    const settle = SIM_SLOTS.find((s) => s.kind === "fixed-settle")!;
    const r0 = await runConservativePortfolio({ profile: "muse", now: new Date(`${DAY}T06:40:00Z`), slot: settle });
    expect(r0.status).toBe("skipped");
    const { consSummary, SIM_PROFILES, CONSERVATIVE } = await import("@/lib/simPortfolio/profiles");
    expect(SIM_PROFILES.conservative.summary).toBe(consSummary(CONSERVATIVE as never));
    expect(SIM_PROFILES.conservative.summary).toContain("買價−2倍ATR停損、20 日期限");
    writes.length = 0;
    const res = await runConservativePortfolio({ profile: "muse", now: new Date(`${DAY}T04:35:00Z`), slot: SIM_SLOTS.find((x) => x.id === "1230") });
    const st = store.get("muse") as SimState;
    if (st.holdings.length === 0) throw new Error(JSON.stringify({ res, d: st.lastDecision }));
    expect(writes.every((w) => w === "muse")).toBe(true);
    expect(store.has("conservative")).toBe(false);
    expect(st.holdings.length).toBe(3);
    expect(st.startDay).toBe(DAY);
    expect(st.base.etf).toBe(100);
    const cost = st.holdings[0].shares * 102;
    expect(cost).toBeGreaterThan(130_000);
    expect(cost).toBeLessThan(160_000);
    for (const h of st.holdings) expect(st.cons?.meta[h.symbol]).toMatchObject({ expiryLen: 30 });
    expect(st.proposal?.id).toBe(p.id);
  }, 20_000);

  it("沒有提案時 Muse 路線略過、不寫資料庫", async () => {
    reset();
    const { runConservativePortfolio } = await import("@/lib/simPortfolio/runConservative");
    const { SIM_SLOTS } = await import("@/lib/simPortfolio/rules");
    const r = await runConservativePortfolio({ profile: "muse", now: new Date(`${DAY}T03:05:00Z`), slot: SIM_SLOTS.find((x) => x.id === "1100") });
    expect(r.status).toBe("skipped");
    // 盤前與連續檢查（不指定時點，跟排程一樣自己挑）也一樣略過
    for (const hm of ["00:35", "01:15", "04:45"]) {
      const t = await runConservativePortfolio({ profile: "muse", now: new Date(`2026-12-29T${hm}:00Z`) });
      expect(t.reason).toBe("還沒有 Muse 提案");
    }
    expect(writes.length).toBe(0);
  });

  it("一天一份、跟現行一樣的拒絕；隔天新提案把舊的移進歷史", async () => {
    reset();
    const { submitProposal } = await import("@/lib/simPortfolio/proposal");
    await expect(submitProposal(actor, { params: { maxPositions: 10 }, reason: "一樣" })).rejects.toThrow(/完全一樣/);
    await expect(submitProposal(actor, { params: { atrMultiple: 3 } })).rejects.toThrow(/reason/);
    const a = await submitProposal(actor, { params: { atrMultiple: 3 }, reason: "停損放寬" }, new Date("2026-12-28T01:00:00Z"));
    await expect(submitProposal(actor, { params: { atrMultiple: 2.5 }, reason: "再改" }, new Date("2026-12-28T05:00:00Z"))).rejects.toThrow(/一天只能送一份/);
    const b = await submitProposal(actor, { params: { atrMultiple: 2.5 }, reason: "再改" }, new Date("2026-12-29T01:00:00Z"));
    const st = store.get("muse") as SimState;
    expect(st.proposal?.id).toBe(b.id);
    expect(st.proposalHistory?.[0]).toMatchObject({ id: a.id, endReason: "replaced", returnPct: null });
    expect(st.cash).toBe(1_000_000);
  });

  it("採用：沒達條件要 force；採用後保守派用提案參數、影子組合結束、提案相對採用後的參數計算", async () => {
    reset();
    const { submitProposal, adoptProposal, consParamsOf } = await import("@/lib/simPortfolio/proposal");
    const { newSimState } = await import("@/lib/simPortfolio/rules");
    store.set("conservative", newSimState(new Date("2026-12-20T01:00:00Z"), { etf: 100, index: 20000 }));
    const p = await submitProposal(actor, { params: { cooldownDays: 10 }, reason: "冷卻縮短" }, new Date("2026-12-28T01:00:00Z"));
    await expect(adoptProposal("管理員", { proposalId: p.id })).rejects.toThrow(/還不能直接採用/);
    await expect(adoptProposal("管理員", { proposalId: "SPwrong", force: true })).rejects.toThrow(/不是/);
    const r = await adoptProposal("管理員", { proposalId: p.id, force: true }, new Date("2026-12-28T02:00:00Z"));
    expect(r.params).toEqual({ cooldownDays: 10 });
    const cons = store.get("conservative") as SimState;
    expect(cons.consParams).toEqual({ cooldownDays: 10 });
    expect(cons.adoptions?.[0]).toMatchObject({ by: "管理員", proposalId: p.id, prevParams: {} });
    expect(consParamsOf(cons, "conservative").cooldownDays).toBe(10);
    const muse = store.get("muse") as SimState;
    expect(muse.proposal).toBeUndefined();
    expect(muse.proposalHistory?.[0]).toMatchObject({ id: p.id, endReason: "adopted" });
    // 同一天採用後也不能再送（一天一份）
    await expect(submitProposal(actor, { params: { atrMultiple: 3 }, reason: "同日" }, new Date("2026-12-28T03:00:00Z"))).rejects.toThrow(/一天只能送一份/);
    // 下一份提案相對「採用後」的保守派：只改 atrMultiple，cooldownDays 沿用 10
    const q = await submitProposal(actor, { params: { atrMultiple: 3 }, reason: "下一份" }, new Date("2026-12-29T01:00:00Z"));
    expect(q.baseParams).toEqual({ cooldownDays: 10 });
    expect(q.params).toEqual({ cooldownDays: 10, atrMultiple: 3 });
  });
});
