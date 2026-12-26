import { describe, expect, it } from "vitest";
import { DEFAULT_STRATEGY_CONFIG, type StrategyConfig, type UserIndicator } from "@/lib/strategy/engine";
import { STRATEGY_TEMPLATES } from "@/lib/strategy/templates";
import { normalizeParams } from "@/lib/strategy/indicatorCatalog";
import { aiTrack, matchTemplate, signalVerdict, strategyTrack } from "@/lib/strategy/strategyTrack";
import { describeHistory, historyKey, type HistoryResult } from "@/lib/strategy/historyTest";
import { formatAlert, type AlertLine } from "@/lib/strategy/alertFormat";

/** 照 templateCreate.ts 的做法把範本變成帳號裡的策略 */
function fromTemplate(id: string): { cfg: StrategyConfig; inds: UserIndicator[] } {
  const t = STRATEGY_TEMPLATES.find((x) => x.id === id)!;
  const inds = t.indicators.map((i) => ({ id: `ID-${i.key}`, name: i.key, typeId: i.typeId, params: normalizeParams(i.typeId, i.params) }));
  return {
    inds,
    cfg: {
      ...DEFAULT_STRATEGY_CONFIG, mode: t.mode,
      buy: { ids: t.buy.keys.map((k) => `ID-${k}`), match: t.buy.match }, sell: { ids: t.sell.keys.map((k) => `ID-${k}`), match: t.sell.match },
      stopLossPct: t.stopLossPct, takeProfitPct: t.takeProfitPct, maxHoldDays: t.maxHoldDays, positionPct: 5, maxPositions: 3,
    },
  };
}
const line = (id: string, current: AlertLine["current"], level: "strong" | "weak" | "unknown", summary = ""): AlertLine => ({ id, name: id, current, summary, track: { level, text: "" } });

describe("策略歷史成績", () => {
  it("每個範本建立出來的策略都對得回自己的範本", () => {
    for (const t of STRATEGY_TEMPLATES) {
      const { cfg, inds } = fromTemplate(t.id);
      expect(matchTemplate(cfg, inds)?.id, t.id).toBe(t.id);
    }
  });
  it("放量突破＝較好；改過停損就不能沿用範本成績", () => {
    const { cfg, inds } = fromTemplate("search-v1");
    expect(strategyTrack(cfg, inds)).toMatchObject({ level: "strong" });
    expect(strategyTrack({ ...cfg, stopLossPct: 3 }, inds)).toMatchObject({ level: "unknown" });
  });
  it("AI 策略用 20 日超額報酬，不用獎勵分數；樣本不足不下結論", () => {
    const s = { code: "buy" as const, h: "20", n: 487, winRate: 35, upRate: 22, avgExcess: 2.6, avgReward: -7.75, insufficient: false };
    expect(aiTrack([s])).toEqual({ level: "strong", text: "過去 487 筆「建議買進」，20 個交易日後平均比加權指數多 2.6%，其中 22% 的股票上漲" });
    expect(aiTrack([{ ...s, avgExcess: -1.2 }])).toMatchObject({ level: "weak", text: expect.stringContaining("少 1.2%") });
    expect(aiTrack([{ ...s, n: 3 }]).level).toBe("unknown");
    expect(aiTrack(null).level).toBe("unknown");
  });
});

describe("自動歷年回測", () => {
  const seg = (label: "樣本內" | "樣本外", ex: number) => ({ label, start: "2023-12-24", end: "2025-12-23", returnPct: 10 + ex, benchReturnPct: 10, excessReturnPct: ex, maxDrawdownPct: -9, winRate: 40, sells: 5 });
  const result = (a: number, b: number, buys = 9): HistoryResult => ({
    ranAt: "", start: "2023-12-24", end: "2026-12-24", symbols: 20, totalReturnPct: 30, cagrPct: 9, maxDrawdownPct: -12, winRate: 40, sells: 9, buys,
    benchReturnPct: 20, excessReturnPct: 10, costPct: 2, limitBlocked: { buys: 0, sells: 0 }, segments: [seg("樣本內", a), seg("樣本外", b)], warning: null,
    symbolList: [], skippedSymbols: [], years: 3, initialCash: 1_000_000, splitDay: "2025-12-24", dataLastDay: "2026-12-24", benchStartDay: null, benchStartOpen: null, benchEndDay: null, benchEndClose: null, note: "",
  });
  const custom = () => {
    const { cfg, inds } = fromTemplate("search-v1");
    return { cfg: { ...cfg, stopLossPct: 3 }, inds };
  };
  it("兩段都贏 0050 才算表現較好；只贏一段算較差", () => {
    const { cfg, inds } = custom();
    expect(strategyTrack(cfg, inds, describeHistory({ state: "done", result: result(5, 3) }, []))).toMatchObject({ level: "strong", text: expect.stringContaining("比 0050 多 10 個百分點") });
    expect(strategyTrack(cfg, inds, describeHistory({ state: "done", result: result(5, -3) }, [])).level).toBe("weak");
  });
  it("沒跑、跑到一半、失敗、零買進、沒有歷史資料都是未驗證", () => {
    const { cfg, inds } = custom();
    for (const h of [describeHistory(undefined, []), describeHistory({ state: "running" }, []), describeHistory({ state: "failed", error: "x" }, []), describeHistory({ state: "done", result: result(5, 3, 0) }, []), describeHistory(undefined, ["法人買超"])]) {
      expect(h.text).toMatch(/^未驗證：/);
      expect(strategyTrack(cfg, inds, h).level).toBe("unknown");
    }
  });
  it("改條件或參數就換一把鍵；改選股名單不換", () => {
    const { cfg, inds } = custom();
    const k = historyKey(cfg, inds);
    expect(historyKey({ ...cfg, screenMode: "intersect" }, inds)).toBe(k);
    expect(historyKey({ ...cfg, stopLossPct: 4 }, inds)).not.toBe(k);
    expect(historyKey({ ...cfg, buy: { ids: cfg.buy.ids.slice(0, 1), match: 0 } }, inds)).not.toBe(k);
  });
});

describe("訊號矛盾的綜合判斷", () => {
  it("盟立案例：AI 買進、KD 與 MACD 觀察 → 以本站評等為準", () => {
    const v = signalVerdict([line("ai", "buy", "strong", "建議買進"), line("KD", null, "weak"), line("MACD", null, "weak")]);
    expect(v).toBe("綜合：以本站評等為準，買進（建議買進）；其他 2 個策略沒有同時出現這個訊號。KD、MACD的回測沒有每段期間都贏過買進持有，僅供參考。");
  });
  it("一致時不多話；沒選 AI 時只採計表現較好的策略", () => {
    expect(signalVerdict([line("ai", "buy", "strong"), line("KD", "buy", "weak")])).toBeNull();
    expect(signalVerdict([line("A", "buy", "strong"), line("KD", "sell", "weak")])).toContain("A歷史表現較好，目前是買進訊號");
    expect(signalVerdict([line("KD", "buy", "weak"), line("X", null, "unknown")])).toContain("先觀察");
  });
  it("未驗證的策略不算進同方向的數量", () => {
    const v = signalVerdict([line("ai", "buy", "strong", "建議買進"), line("X", "buy", "unknown"), line("KD", null, "weak")])!;
    expect(v).not.toContain("另有");
    expect(v).toContain("X未驗證，不列入判斷");
    expect(signalVerdict([line("ai", "buy", "strong", "建議買進"), line("X", null, "unknown")])).toBe("綜合：以本站評等為準，買進（建議買進）。X未驗證，不列入判斷。");
  });
  it("通知內文帶上綜合判斷", () => {
    expect(formatAlert({ symbol: "2464", name: "盟立", price: 175, allBuy: false, lines: [line("ai", "buy", "strong", "建議買進")], verdict: "綜合：X" }).body).toContain("綜合：X");
  });
});
