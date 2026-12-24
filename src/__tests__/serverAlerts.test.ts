import { beforeEach, describe, expect, it, vi } from "vitest";

const batch = vi.fn();
const chartLive = vi.fn();
const extras = vi.fn();
const etf = vi.fn();
const watchlist = vi.fn();
vi.mock("@/lib/data/kv", () => ({ kvEnabled: false, redis: null, kvBackend: "none" }));
vi.mock("@/lib/data/quoteBatch", () => ({ getQuotesBatch: (...a: unknown[]) => batch(...a) }));
vi.mock("@/lib/data/chartLive", () => ({ getChartLive: (...a: unknown[]) => chartLive(...a) }));
vi.mock("@/lib/strategy/runner", () => ({ loadContextExtras: (...a: unknown[]) => extras(...a) }));
vi.mock("@/lib/data/etfPremium", async (orig) => ({ ...(await orig<object>()), getEtfPremium: (...a: unknown[]) => etf(...a) }));
vi.mock("@/lib/watchlistStore", () => ({ getServerWatchlist: (...a: unknown[]) => watchlist(...a) }));
vi.mock("@/lib/data/universe", () => ({
  ensureTwUniverseWarm: async () => {},
  findInUniverse: (s: string) => ({ "2330": { name: "台積電" }, "2317": { name: "鴻海" }, "0050": { name: "元大台灣50" } })[s],
}));

import { MemoryStore, setStoreForTests, type Row } from "@/lib/auth/store";
import type { Candle } from "@/lib/data/types";
import { ETF_PREMIUM_WARN_PCT } from "@/lib/data/etfPremium";
import { ALERT_KINDS, alertParamsError, describeAlertRule, normalizeAlertParams, type ServerAlertKind, type ServerAlertRule } from "@/lib/strategy/serverAlertKinds";
import { decideFire, evaluateAlertRule, hitPollSec, serverAlertSlot, type AlertReading, type RuleState } from "@/lib/strategy/serverAlertEval";
import { serverHitNotices } from "@/lib/strategy/alertFormat";
import { deleteServerAlertRule, HIT_KEEP_DAYS, listAlertHits, listAlertRuns, pruneOldHits, readUserAlertRow, RUN_KEEP, ruleView, saveServerAlertRule } from "@/lib/strategy/serverAlertStore";
import { resetServerAlertMemo, runServerAlertsDue, runServerAlertsForUser } from "@/lib/strategy/serverAlerts";

const LABEL = "2330 台積電";
const rule = (kind: ServerAlertKind, params: Record<string, number | string> = {}, over: Partial<ServerAlertRule> = {}): ServerAlertRule => ({
  id: "SA1", symbol: "2330", name: "台積電", kind, params: normalizeAlertParams(kind, params), enabled: true, rearm: false, note: "", createdAt: "", updatedAt: "", ...over,
});
/** 收盤價序列 → 日K；最後一根是 lastDay，live＝盤中補上的今天 */
function candles(closes: number[], lastDay = "2026-12-24", live = true): Candle[] {
  const end = Date.parse(`${lastDay}T00:00:00Z`);
  return closes.map((close, i) => ({
    time: new Date(end - (closes.length - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    open: close, high: close, low: close, close, volume: 1000,
    ...(live && i === closes.length - 1 ? { live: true as const } : {}),
  }));
}
const q = (price: number, prevClose: number) => ({ price, prevClose, changePercent: (price / prevClose - 1) * 100 });

describe("每種規則的判斷（固定數字）", () => {
  it("價位：到價（含剛好等於）成立，沒到寫出差距", () => {
    const c = candles([100, 105]);
    const up = evaluateAlertRule(rule("price_above", { price: 105 }), { quote: q(105, 100), candles: c }, LABEL);
    expect(up).toMatchObject({ met: true, value: 105, threshold: 105, dataDate: "2026-12-24" });
    expect(up.message).toBe("2330 台積電 現價 105.0 漲到設定價 105.0（0.00%）");
    const no = evaluateAlertRule(rule("price_below", { price: 100 }), { quote: q(105, 100), candles: c }, LABEL);
    expect(no).toMatchObject({ met: false, message: "" });
    expect(no.detail).toContain("還沒跌到");
  });
  it("漲跌幅：用報價的漲跌幅，跌幅門檻填正數", () => {
    const c = candles([100, 94]);
    expect(evaluateAlertRule(rule("change_below", { pct: 5 }), { quote: q(94, 100), candles: c }, LABEL)).toMatchObject({ met: true, threshold: -5 });
    expect(evaluateAlertRule(rule("change_below", { pct: 7 }), { quote: q(94, 100), candles: c }, LABEL).met).toBe(false);
    expect(evaluateAlertRule(rule("change_above", { pct: 5 }), { quote: q(105, 100), candles: c }, LABEL).met).toBe(true);
    expect(evaluateAlertRule(rule("change_above", { pct: 5 }), { quote: q(94, 100), candles: c }, LABEL).met).toBe(false);
  });
  it("均線：要由另一側穿過來才算，本來就在均線下方不算跌破", () => {
    // 5 日線：前一日均 100、收 100；今天 90 → 均線 98 → 跌破
    const down = evaluateAlertRule(rule("ma_cross_down", { period: 5 }), { quote: q(90, 100), candles: candles([100, 100, 100, 100, 100, 90]) }, LABEL);
    expect(down).toMatchObject({ met: true, value: 90, threshold: 98 });
    expect(down.message).toBe("2330 台積電 現價 90.00 跌破 5 日均線 98.00（-8.16%）");
    // 昨天已在均線下方，今天續跌：不是穿越
    expect(evaluateAlertRule(rule("ma_cross_down", { period: 5 }), { candles: candles([100, 100, 100, 100, 100, 90, 85]) }, LABEL).met).toBe(false);
    expect(evaluateAlertRule(rule("ma_cross_up", { period: 5 }), { candles: candles([100, 100, 100, 100, 100, 110]) }, LABEL).met).toBe(true);
    expect(evaluateAlertRule(rule("ma_cross_up", { period: 20 }), { candles: candles([100, 110]) }, LABEL).met).toBeNull();
  });
  it("RSI：一路漲＝100、一路跌＝0；日K不足回 null", () => {
    const rise = candles(Array.from({ length: 20 }, (_, i) => 100 + i));
    const fall = candles(Array.from({ length: 20 }, (_, i) => 100 - i));
    expect(evaluateAlertRule(rule("rsi_above", { period: 14, value: 70 }), { candles: rise }, LABEL)).toMatchObject({ met: true, value: 100 });
    expect(evaluateAlertRule(rule("rsi_below", { period: 14, value: 30 }), { candles: fall }, LABEL)).toMatchObject({ met: true, value: 0 });
    expect(evaluateAlertRule(rule("rsi_below", { period: 14, value: 30 }), { candles: rise }, LABEL).met).toBe(false);
    expect(evaluateAlertRule(rule("rsi_above"), { candles: candles([1, 2, 3]) }, LABEL).met).toBeNull();
  });
  it("法人連買：從最新一天往回數；最新一天還沒公布回 null", () => {
    const d = (date: string, foreignNet?: number, trustNet = 0) => ({ date, foreignNet, trustNet, dealerNet: 0 });
    const days = [d("2026-12-21", -1000), d("2026-12-22", 1000_000), d("2026-12-23", 2000_000), d("2026-12-24", 3000_000)];
    const r = evaluateAlertRule(rule("insti_buy_streak", { who: "foreign", days: 3 }), { chipsDays: days }, LABEL);
    expect(r).toMatchObject({ met: true, value: 3, threshold: 3, dataDate: "2026-12-24" });
    expect(r.message).toContain("外資連續買超 3 日（12/24 買超 3,000 張");
    expect(evaluateAlertRule(rule("insti_buy_streak", { who: "foreign", days: 4 }), { chipsDays: days }, LABEL).met).toBe(false);
    // 合計：投信賣超抵銷外資買超就不算連買
    const mixed = [...days.slice(0, 3), d("2026-12-24", 1000, -2000)];
    expect(evaluateAlertRule(rule("insti_buy_streak", { who: "total", days: 2 }), { chipsDays: mixed }, LABEL).met).toBe(false);
    expect(evaluateAlertRule(rule("insti_buy_streak", { days: 1 }), { chipsDays: [...days.slice(0, 3), { date: "2026-12-24" }] }, LABEL)).toMatchObject({ met: null, dataDate: "2026-12-24" });
  });
  it("融資暴增：跟 N 個交易日前比；最新一天沒公布回 null", () => {
    const bal = [1000, 1000, 1050, 1100, 1150, 1200].map((marginBalance, i) => ({ date: `2026-12-${19 + i}`, marginBalance }));
    expect(evaluateAlertRule(rule("margin_surge", { days: 5, pct: 20 }), { chipsDays: bal }, LABEL)).toMatchObject({ met: true, value: 20 });
    expect(evaluateAlertRule(rule("margin_surge", { days: 1, pct: 5 }), { chipsDays: bal }, LABEL).met).toBe(false);
    expect(evaluateAlertRule(rule("margin_surge"), { chipsDays: [...bal, { date: "2026-12-25" }] }, LABEL)).toMatchObject({ met: null, dataDate: "2026-12-25" });
  });
  it("停損：現價低於成本 X%；沒填成本回 null", () => {
    const c = candles([100, 89]);
    expect(evaluateAlertRule(rule("stop_loss", { pct: 10 }), { quote: q(89, 100), candles: c, costBasis: 100 }, LABEL).met).toBe(true);
    expect(evaluateAlertRule(rule("stop_loss", { pct: 12 }), { quote: q(89, 100), candles: c, costBasis: 100 }, LABEL).met).toBe(false);
    expect(evaluateAlertRule(rule("stop_loss"), { quote: q(89, 100), candles: c }, LABEL).met).toBeNull();
  });
  it("ETF 折溢價：預設門檻＝ETF_PREMIUM_WARN_PCT；方向可只看溢價或折價", () => {
    const e = (premiumPct: number) => ({ symbol: "0050", name: "元大台灣50", price: 100, nav: 98, premiumPct, asOf: "2026-12-24 10:05:00" });
    expect(rule("etf_premium").params.pct).toBe(ETF_PREMIUM_WARN_PCT);
    expect(evaluateAlertRule(rule("etf_premium"), { etf: e(2) }, "0050")).toMatchObject({ met: true, dataDate: "2026-12-24" });
    expect(evaluateAlertRule(rule("etf_premium"), { etf: e(-2.1) }, "0050").met).toBe(true);
    expect(evaluateAlertRule(rule("etf_premium", { dir: "premium" }), { etf: e(-2.1) }, "0050").met).toBe(false);
    expect(evaluateAlertRule(rule("etf_premium", { dir: "discount" }), { etf: e(3) }, "0050").met).toBe(false);
    expect(evaluateAlertRule(rule("etf_premium"), { etf: null }, "2330").met).toBeNull();
  });
  it("參數驗證：價位必填、超出範圍擋下；每種規則都有一句話說明", () => {
    expect(alertParamsError("price_above", {})).toContain("請填");
    expect(alertParamsError("price_above", { price: "abc" })).toContain("之間");
    expect(alertParamsError("margin_surge", { days: 9 })).toContain("1～5");
    expect(alertParamsError("insti_buy_streak", { who: "x" })).toContain("只能是");
    for (const k of ALERT_KINDS) {
      expect(k.describe(normalizeAlertParams(k.kind, {}))).not.toMatch(/undefined|NaN/);
    }
    expect(describeAlertRule(rule("ma_cross_down"))).toBe("2330 台積電：股價由上往下跌破 20 日均線");
  });
});

describe("同一天不重複觸發", () => {
  const at = { atIso: "2026-12-24T02:00:00.000Z", today: "2026-12-24" };
  const read = (met: boolean | null, dataDate = "2026-12-24"): AlertReading => ({ met, value: 1, threshold: 1, dataDate, detail: "x", message: "x" });
  const play = (r: ServerAlertRule, seq: Array<AlertReading>) => {
    let s: RuleState | undefined;
    return seq.map((x) => {
      const d = decideFire(s, x, r, at);
      s = d.next;
      return d.fire;
    });
  };
  it("預設：同一個資料日只觸發一次，隔天可再觸發", () => {
    expect(play(rule("price_above", { price: 1 }), [read(true), read(true), read(false), read(true), read(true, "2026-12-25")])).toEqual([true, false, false, false, true]);
  });
  it("重新武裝：條件解除後再成立才再通知，一天最多 3 次", () => {
    const r = rule("price_above", { price: 1 }, { rearm: true });
    expect(play(r, [read(true), read(true), read(false), read(true), read(false), read(true), read(false), read(true)])).toEqual([true, false, false, true, false, true, false, false]);
  });
  it("中途抓不到資料、或上游退回前一天的資料，恢復後不重複通知", () => {
    expect(play(rule("price_above", { price: 1 }), [read(true), read(null, ""), read(true), read(true, "2026-12-23"), read(true)])).toEqual([true, false, false, false, false]);
  });
  it("改了條件重新計算；只改備註或開關不會再通知", () => {
    const first = decideFire(undefined, read(true), rule("price_above", { price: 1 }), at);
    expect(decideFire(first.next, read(true), rule("price_above", { price: 1 }, { note: "改備註" }), at).fire).toBe(false);
    expect(decideFire(first.next, read(true), rule("price_above", { price: 2 }), at).fire).toBe(true);
  });
  it("資料不是今天的（canFire＝false）不觸發，之後今天的資料來了才觸發", () => {
    const old = decideFire(undefined, read(true, "2026-12-23"), rule("insti_buy_streak"), { ...at, canFire: false });
    expect(old).toMatchObject({ fire: false, next: { lastStatus: "waiting" } });
    expect(decideFire(old.next, read(true), rule("insti_buy_streak"), at).fire).toBe(true);
  });
});

describe("時段", () => {
  const slot = (tpe: string) => serverAlertSlot(new Date(`${tpe}+08:00`))?.timing ?? null;
  it("盤中／法人／融資時段；其餘與週末回 null", () => {
    expect(slot("2026-12-24T08:59:00")).toBeNull();
    expect(slot("2026-12-24T09:00:00")).toBe("intraday");
    expect(slot("2026-12-24T13:39:00")).toBe("intraday");
    expect(slot("2026-12-24T13:40:00")).toBeNull();
    expect(slot("2026-12-24T16:05:00")).toBe("insti");
    expect(slot("2026-12-24T19:00:00")).toBeNull();
    expect(slot("2026-12-24T21:35:00")).toBe("margin");
    expect(slot("2026-12-24T23:59:00")).toBeNull();
    expect(slot("2026-12-26T10:00:00")).toBeNull();
  });
});

describe("開著網站時的通知", () => {
  const hit = (i: number) => ({ id: `h${i}`, at: "2026-12-24 10:05:00", atUtc: "", symbol: "2330", name: "台積電", kind: i % 2 ? "ma_cross_down" : "etf_premium", dataDate: "2026-12-24", message: `2330 台積電 m${i}`, rule: "" });
  it("一則一筆觸發並附時間；超過 4 則合併成「另有 N 則」", () => {
    expect(serverHitNotices([hit(1)])).toMatchObject([{ title: "2330 台積電（伺服器警示）", body: "m1\n觸發時間 12-24 10:05", tone: "sell", icon: "🛎️" }]);
    const many = serverHitNotices([1, 2, 3, 4, 5, 6].map(hit));
    expect(many.length).toBe(5);
    expect(many[4].title).toBe("另有 2 則伺服器警示");
  });
  it("詢問間隔：時段內 1 分鐘、時段外與沒有規則時放慢", () => {
    expect(hitPollSec(true, new Date("2026-12-24T10:00:00+08:00"))).toBe(60);
    expect(hitPollSec(true, new Date("2026-12-24T20:00:00+08:00"))).toBe(900);
    expect(hitPollSec(false, new Date("2026-12-24T10:00:00+08:00"))).toBe(1800);
  });
});

describe("排程評估與紀錄", () => {
  const A = { userId: "UA", account: "a@x" };
  const B = { userId: "UB", account: "b@x" };
  const NOW = new Date("2026-12-24T10:00:00+08:00");
  const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
  let store: MemoryStore;
  beforeEach(() => {
    vi.clearAllMocks();
    store = new MemoryStore();
    setStoreForTests(store);
    resetServerAlertMemo();
    batch.mockImplementation(async (reqs: Array<{ symbol: string }>) => reqs.map((r) => (r.symbol === "2317" ? null : { symbol: r.symbol, price: 105, prevClose: 100, changePercent: 5 })));
    chartLive.mockImplementation(async (s: string) => {
      if (s === "2317") throw new Error("上游逾時");
      return { candles: candles([100, 100, 105]) };
    });
    watchlist.mockResolvedValue([]);
  });
  const rows = async (table: "AlertHits" | "AlertRuns") => ((await store.batch([{ op: "read", table }])) as Row[][])[0];

  it("時段外完全不碰資料庫", async () => {
    const spy = vi.spyOn(store, "batch");
    expect(await runServerAlertsDue(new Date("2026-12-24T14:30:00+08:00"))).toContain("略過");
    expect(spy).not.toHaveBeenCalled();
  });
  it("ETF 折溢價規則只收 ETF，其他代號當下擋下並說明", async () => {
    await expect(saveServerAlertRule(A, { symbol: "2330", kind: "etf_premium", params: {} })).rejects.toThrow("不是 ETF");
    expect((await saveServerAlertRule(A, { symbol: "0050", kind: "etf_premium", params: {} })).name).toBe("元大台灣50");
  });
  it("所有帳號合併成一次批次報價；單檔失敗不連坐、原因只寫進自己的摘要；同日不重複", async () => {
    await saveServerAlertRule(A, { symbol: "2330", kind: "price_above", params: { price: 104 } });
    await saveServerAlertRule(B, { symbol: "2317", kind: "price_above", params: { price: 1 } });
    await saveServerAlertRule(B, { symbol: "2330", kind: "change_above", params: { pct: 5 } });
    const note = await runServerAlertsDue(NOW);
    expect(note).toContain("觸發 2 條");
    expect(batch).toHaveBeenCalledTimes(1);
    expect((batch.mock.calls[0][0] as unknown[]).length).toBe(2);
    expect((await listAlertHits("UA", {})).map((h) => h.message)).toEqual(["2330 台積電 現價 105.0 漲到設定價 104.0（+0.96%）"]);
    const [runB] = await listAlertRuns("UB", {});
    expect(runB).toMatchObject({ rules: 2, evaluated: 1, fired: 1, failed: [{ symbol: "2317" }] });
    const [runA] = await listAlertRuns("UA", {});
    expect(runA.failed).toEqual([]);
    expect(JSON.stringify(runA)).not.toContain("2317");
    // 5 分鐘內重複呼叫略過；下一輪不重複觸發
    expect(await runServerAlertsDue(later(1))).toContain("略過");
    await runServerAlertsDue(later(5));
    expect((await rows("AlertHits")).length).toBe(2);
    expect((await rows("AlertRuns")).length).toBe(2);
  });
  it("排程不用舊資料通知（假日報價）；手動評估用最新一筆可觸發", async () => {
    chartLive.mockResolvedValue({ candles: candles([100, 105], "2026-12-23", false) });
    await saveServerAlertRule(A, { symbol: "2330", kind: "price_above", params: { price: 104 } });
    await runServerAlertsDue(NOW);
    expect(await listAlertHits("UA", {})).toEqual([]);
    const res = await runServerAlertsForUser(A, NOW);
    expect(res.fired).toBe(1);
    expect(res.hits[0].message).toContain("收盤價 105.0");
    expect((await runServerAlertsForUser(A, NOW)).fired).toBe(0);
  });
  it("盤後法人：今天資料沒出來就下次再查，出來且評估完當天不再查", async () => {
    await saveServerAlertRule(A, { symbol: "2330", kind: "insti_buy_streak", params: { who: "foreign", days: 1 } });
    chartLive.mockResolvedValue({ candles: candles([100, 105], "2026-12-24", false) });
    extras.mockImplementationOnce(async (ctx: { chipsDays: unknown }) => (ctx.chipsDays = [{ date: "2026-12-24" }]));
    const t = (hm: string) => new Date(`2026-12-24T${hm}:00+08:00`);
    await runServerAlertsDue(t("16:00"));
    expect(await listAlertHits("UA", {})).toEqual([]);
    extras.mockImplementation(async (ctx: { chipsDays: unknown }) => (ctx.chipsDays = [{ date: "2026-12-24", foreignNet: 5000 }]));
    await runServerAlertsDue(t("16:05"));
    expect((await listAlertHits("UA", {})).length).toBe(1);
    resetServerAlertMemo();
    expect(await runServerAlertsDue(t("16:10"))).toContain("今天已評估完成");
  });
  it("停損「所有持股」逐檔判斷，各自只通知一次", async () => {
    watchlist.mockResolvedValue([
      { symbol: "2330", market: "TW", name: "台積電", costBasis: 150, shares: 1000 },
      { symbol: "0050", market: "TW", name: "元大台灣50", costBasis: 100, shares: 1000 },
      { symbol: "AAPL", market: "US", name: "Apple", costBasis: 999, shares: 1 },
    ]);
    const r = await saveServerAlertRule(A, { symbol: "*", kind: "stop_loss", params: { pct: 10 } });
    await runServerAlertsDue(NOW);
    expect((await listAlertHits("UA", {})).map((h) => h.symbol)).toEqual(["2330"]);
    const row = await readUserAlertRow("UA");
    expect(ruleView(r, row.state).checks.map((c) => [c.symbol, c.status])).toEqual([["2330", "fired"], ["0050", "not_met"]]);
  });
  it("手動評估：今天的法人還沒公布就用前一個交易日，之後今天的資料出來仍會通知", async () => {
    await saveServerAlertRule(A, { symbol: "2330", kind: "insti_buy_streak", params: { who: "foreign", days: 1 } });
    chartLive.mockResolvedValue({ candles: candles([100, 105], "2026-12-24", false) });
    const days = [{ date: "2026-12-23", foreignNet: 1000 }, { date: "2026-12-24" }];
    extras.mockImplementation(async (ctx: { chipsDays: unknown }) => (ctx.chipsDays = days));
    await runServerAlertsDue(new Date("2026-12-24T16:00:00+08:00")); // 排程：等今天的資料
    expect(await listAlertHits("UA", {})).toEqual([]);
    const res = await runServerAlertsForUser(A, new Date("2026-12-24T16:01:00+08:00"));
    expect(res.hits.map((h) => h.dataDate)).toEqual(["2026-12-23"]);
    extras.mockImplementation(async (ctx: { chipsDays: unknown }) => (ctx.chipsDays = [days[0], { date: "2026-12-24", foreignNet: 2000 }]));
    await runServerAlertsDue(new Date("2026-12-24T16:05:00+08:00"));
    expect((await listAlertHits("UA", {})).map((h) => h.dataDate)).toEqual(["2026-12-24", "2026-12-23"]);
  });
  it("手動評估融資：今天還沒公布時往前多查一天，5 日增幅照樣算得出來", async () => {
    await saveServerAlertRule(A, { symbol: "2330", kind: "margin_surge", params: { days: 5, pct: 10 } });
    chartLive.mockResolvedValue({ candles: candles([1, 2, 3, 4, 5, 6, 7, 8], "2026-12-24", false) });
    // 仿 getTwChipsHistory：只有給的日期裡最後 6 天有融資；12/24 還沒公布
    extras.mockImplementation(async (ctx: { candles: Candle[]; chipsDays: unknown }) => {
      ctx.chipsDays = ctx.candles.map((c, i, all) => ({ date: c.time, ...(i >= all.length - 6 && c.time !== "2026-12-24" ? { marginBalance: 1000 + Number(c.time.slice(8)) * 100 } : {}) }));
    });
    const res = await runServerAlertsForUser(A, NOW);
    expect(res.hits.map((h) => [h.dataDate, Math.round(h.value! * 100) / 100])).toEqual([["2026-12-23", 17.86]]);
  });
  it("清理：只有盤中型規則（或完全沒有規則）也會一天清一次；清理失敗不影響評估、下次再試", async () => {
    await saveServerAlertRule(A, { symbol: "2330", kind: "price_above", params: { price: 104 } });
    const oldHit: Row = { ID: "old", UserId: "UA", Day: "2026-10-01", AtUtc: "2026-10-01T02:00:00.000Z", Symbol: "2330", Kind: "price_above" };
    const runs = Array.from({ length: RUN_KEEP + 5 }, (_, i): Row => ({ ID: `R${i}`, Day: "2026-12-01", PerUser: "{}" }));
    await store.batch([{ op: "upsert", table: "AlertHits", rows: [oldHit] }, { op: "upsert", table: "AlertRuns", rows: runs }]);
    const real = store.batch.bind(store);
    const spy = vi.spyOn(store, "batch").mockImplementation((ops) => (ops.some((o) => o.op === "trim") ? Promise.reject(new Error("資料庫暫時連不上")) : real(ops)));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await runServerAlertsDue(NOW)).toContain("觸發 1 條");
    expect((await rows("AlertRuns")).length).toBe(RUN_KEEP + 6);
    spy.mockRestore();
    await runServerAlertsDue(later(5));
    expect((await rows("AlertRuns")).length).toBe(RUN_KEEP);
    expect((await rows("AlertHits")).map((r) => r.ID)).not.toContain("old");
    await runServerAlertsDue(later(10)); // 今天清過了，不再清
    expect((await rows("AlertRuns")).length).toBe(RUN_KEEP + 1);
    // 隔天、連規則都停用了，盤中第一次檢查仍會清
    const id = (await readUserAlertRow("UA")).rules[0].id;
    await saveServerAlertRule(A, { id, enabled: false });
    expect(await runServerAlertsDue(later(24 * 60))).toContain("沒有這個時段的規則");
    expect((await rows("AlertRuns")).length).toBe(RUN_KEEP);
  });
  it("清理的記號不會蓋掉盤後時段的完成紀錄", async () => {
    await saveServerAlertRule(A, { symbol: "2330", kind: "insti_buy_streak", params: { who: "foreign", days: 1 } });
    chartLive.mockResolvedValue({ candles: candles([100, 105], "2026-12-24", false) });
    extras.mockImplementation(async (ctx: { chipsDays: unknown }) => (ctx.chipsDays = [{ date: "2026-12-24", foreignNet: 5000 }]));
    await runServerAlertsDue(new Date("2026-12-24T16:05:00+08:00"));
    const meta = (((await store.batch([{ op: "read", table: "ServerAlerts" }])) as Row[][])[0]).find((r) => r.ID === "__slots");
    expect(JSON.parse(meta!.Slots)).toEqual({ day: "2026-12-24", done: ["insti", "cleanup"] });
  });
  it("刪除規則：規則不見、觸發紀錄保留、下次評估清掉狀態", async () => {
    const keep = await saveServerAlertRule(A, { symbol: "2330", kind: "price_above", params: { price: 200 } });
    const gone = await saveServerAlertRule(A, { symbol: "2330", kind: "price_above", params: { price: 104 } });
    await runServerAlertsDue(NOW);
    await deleteServerAlertRule(A, gone.id);
    await runServerAlertsDue(later(5));
    const row = await readUserAlertRow("UA");
    expect(row.rules.map((r) => r.id)).toEqual([keep.id]);
    expect(Object.keys(row.state)).toEqual([keep.id]);
    expect((await listAlertHits("UA", {})).length).toBe(1);
  });
  it("規則：部分欄位修改、上限 30 條、找不到代號、只能動自己的", async () => {
    const r = await saveServerAlertRule(A, { symbol: "2330", kind: "price_above", params: { price: 104 }, note: "n" });
    expect(await saveServerAlertRule(A, { id: r.id, enabled: false })).toMatchObject({ enabled: false, note: "n", params: { price: 104 } });
    await expect(saveServerAlertRule(B, { id: r.id, enabled: true })).rejects.toThrow("找不到這條");
    await expect(deleteServerAlertRule(B, r.id)).rejects.toThrow("找不到這條");
    await expect(saveServerAlertRule(A, { symbol: "9999", kind: "rsi_above" })).rejects.toThrow("找不到 9999");
    await expect(saveServerAlertRule(A, { symbol: "*", kind: "rsi_above" })).rejects.toThrow("只能用在停損");
    for (let i = 0; i < 29; i++) await saveServerAlertRule(A, { symbol: "2330", kind: "price_above", params: { price: 200 + i } });
    await expect(saveServerAlertRule(A, { symbol: "2330", kind: "rsi_above" })).rejects.toThrow("最多 30 條");
  });
  it("觸發紀錄：可依日期、代號、since 篩選；超過保留天數清掉、30 天內保留", async () => {
    const hit = (ID: string, Day: string, Symbol: string): Row => ({ ID, UserId: "UA", Day, AtUtc: `${Day}T02:00:00.000Z`, At: Day, RuleId: "r", Symbol, Kind: "price_above", Message: "m", Value: "1", Threshold: "1", Source: "cron", Channels: "web" });
    await store.batch([{ op: "upsert", table: "AlertHits", rows: [hit("1", "2026-11-01", "2330"), hit("2", "2026-11-24", "2330"), hit("3", "2026-12-24", "2317")] }]);
    expect((await listAlertHits("UA", { symbol: "2317" })).length).toBe(1);
    expect((await listAlertHits("UA", { from: "2026-11-02", to: "2026-12-01" })).map((h) => h.id)).toEqual(["2"]);
    expect((await listAlertHits("UA", { sinceUtc: "2026-11-24T02:00:00.000Z" })).map((h) => h.id)).toEqual(["3"]);
    expect(await listAlertHits("UB", {})).toEqual([]);
    expect(HIT_KEEP_DAYS).toBeGreaterThanOrEqual(30);
    expect(await pruneOldHits("2026-12-24")).toBe(1);
    expect((await listAlertHits("UA", {})).map((h) => h.id)).toEqual(["3", "2"]);
  });
});
