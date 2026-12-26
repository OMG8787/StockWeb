import { describe, expect, it } from "vitest";
import { API_CHANGELOG, API_ENDPOINTS, AGENT_RULES, catalogVersion, changesSince } from "@/lib/agentApi/catalog";
import { AGENT_PROMPTS } from "@/lib/agentApi/prompts";
import { NewsInputError, parseNewsBatch } from "@/lib/agentApi/newsStore";
import { RESEARCH_SLOTS } from "@/lib/agentApi/researchStore";
import { attachBench0050, benchRangeFor } from "@/lib/strategy/benchNav";
import { valueSim } from "@/lib/strategy/simValue";
import { STOCK_SOURCES_HELP, normalizeSources, sourcesFormatError } from "@/lib/strategy/screenConfig";

describe("API 目錄版本號與更新紀錄", () => {
  it("改了 API_ENDPOINTS 就要在 API_CHANGELOG 最前面補一筆（catalogVersion 填新值）", () => {
    expect(API_CHANGELOG[0].catalogVersion, `請把 API_CHANGELOG[0].catalogVersion 改成 "${catalogVersion()}" 並寫更新項目`).toBe(catalogVersion());
  });
  it("更新紀錄新到舊、日期格式正確、每筆至少一項", () => {
    const dates = API_CHANGELOG.map((c) => c.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    for (const c of API_CHANGELOG) {
      expect(c.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.items.length).toBeGreaterThan(0);
    }
    expect(changesSince("2026-12-23").every((c) => c.date >= "2026-12-23")).toBe(true);
  });
  it("版本號是 12 碼十六進位、內容變就會變", () => {
    const v = catalogVersion();
    expect(v).toMatch(/^[0-9a-f]{12}$/);
    const saved = API_ENDPOINTS[0].title;
    API_ENDPOINTS[0].title = saved + "x";
    try {
      expect(catalogVersion()).not.toBe(v);
    } finally {
      API_ENDPOINTS[0].title = saved;
    }
  });
  it("guide 有列在目錄裡，規則與通用、排程、更新檢查提示詞都提到它", () => {
    expect(API_ENDPOINTS.some((e) => e.method === "GET" && e.path === "/api/agent/guide")).toBe(true);
    expect(AGENT_RULES.some((r) => r.includes("/api/agent/guide"))).toBe(true);
    for (const id of ["general", "schedule", "api-update"]) {
      expect(AGENT_PROMPTS.find((p) => p.id === id)?.build("U", "K")).toContain("/api/agent/guide");
    }
  });
  it("提示詞、規則、API 目錄、更新紀錄都不提溝通紀錄或 API 使用紀錄", () => {
    const text = [
      ...AGENT_PROMPTS.map((p) => p.title + p.when + p.build("U", "K")),
      ...AGENT_RULES,
      JSON.stringify(API_ENDPOINTS),
      JSON.stringify(API_CHANGELOG),
    ].join("\n");
    for (const bad of ["溝通紀錄", "comm-log", "commlog", "API 使用紀錄", "API紀錄", "/api/ops"]) expect(text).not.toContain(bad);
  });
});

describe("模擬倉淨值附 0050 對照", () => {
  const sim = { initialCash: 1_000_000, createdAt: "2026-12-01 09:00:00" };
  const nav = [
    { day: "2026-12-01", equity: 1_000_000, cash: 1_000_000, indexClose: 100 },
    { day: "2026-12-02", equity: 1_050_000, cash: 0, indexClose: 101 },
    { day: "2026-12-05", equity: 1_100_000, cash: 0, indexClose: 102 },
  ];
  const candles = [
    { time: "2026-12-01", open: 0, high: 0, low: 0, close: 200, volume: 0 },
    { time: "2026-12-02", open: 0, high: 0, low: 0, close: 210, volume: 0 },
    { time: "2026-12-04", open: 0, high: 0, low: 0, close: 220, volume: 0 },
  ];
  it("對齊日期、沒有 K 線的日子用前一根、算報酬與超額", () => {
    const r = attachBench0050(nav, candles, sim);
    expect(r.nav.map((p) => p.bench0050Close)).toEqual([200, 210, 220]);
    expect(r.nav.map((p) => p.bench0050ReturnPct)).toEqual([0, 5, 10]);
    expect(r.nav.map((p) => p.returnPct)).toEqual([0, 5, 10]);
    expect(r.summary).toMatchObject({ symbol: "0050", from: "2026-12-01", to: "2026-12-05", excessVs0050Pct: 0 });
  });
  it("沒有 K 線時欄位為 null、不報錯；沒有淨值時摘要為 null", () => {
    expect(attachBench0050(nav, [], sim).nav[0]).toMatchObject({ bench0050Close: null, bench0050ReturnPct: null, excessVs0050Pct: null, returnPct: 0 });
    expect(attachBench0050([], candles, sim).summary).toBeNull();
  });
  it("首日盤中建倉就有損益：報酬以起始資金為基準、跟列表同一算法，0050 以建立日開盤為基準（小奧 FBd3c9178…）", () => {
    const day1 = [{ day: "2026-12-24", equity: 1_004_011, cash: 0, indexClose: 38_040.02 }];
    const k = [
      { time: "2026-12-23", open: 89.95, high: 90.2, low: 87.05, close: 87.05, volume: 1 },
      { time: "2026-12-24", open: 88.7, high: 89.7, low: 88.2, close: 89.25, volume: 1 },
    ];
    const r = attachBench0050(day1, k, { initialCash: 1_000_000, createdAt: "2026-12-24 10:05:00" });
    const list = valueSim({ cash: 1_004_011, initialCash: 1_000_000, positions: [] }, () => null);
    expect(r.nav[0].returnPct).toBe(Math.round(list.returnPct * 100) / 100);
    expect(r.summary).toMatchObject({ returnPct: 0.4, bench0050ReturnPct: 0.62, excessVs0050Pct: -0.22, bench0050BasePrice: 88.7, bench0050BaseDay: "2026-12-24", bench0050BaseField: "open" });
    // 收盤後才建立：用當天收盤；建立日休市：用之前最近一個交易日收盤
    expect(attachBench0050(day1, k, { initialCash: 1_000_000, createdAt: "2026-12-24 20:00:00" }).summary).toMatchObject({ bench0050BasePrice: 89.25, bench0050BaseField: "close" });
    const holiday = attachBench0050([{ ...day1[0], day: "2026-12-28" }], k, { initialCash: 1_000_000, createdAt: "2026-12-26 09:00:00" });
    expect(holiday.summary).toMatchObject({ bench0050BasePrice: 89.25, bench0050BaseDay: "2026-12-24" });
  });
  it("依期間長短挑 K 線區間", () => {
    expect(benchRangeFor("2026-12-01", "2026-12-23")).toBe("3m");
    expect(benchRangeFor("2026-01-01", "2026-12-23")).toBe("2y");
    expect(benchRangeFor("2020-01-01", "2026-12-23")).toBe("5y");
  });
});

describe("新聞寫入批次與排程時點", () => {
  it("runId 自訂、slot 檢查", () => {
    expect(parseNewsBatch({ runId: "2026-12-23_15:00", slot: "15:00" }, RESEARCH_SLOTS)).toEqual({ batchId: "2026-12-23_15:00", slot: "15:00" });
    expect(parseNewsBatch({}, RESEARCH_SLOTS).batchId).toMatch(/^NB/);
    expect(() => parseNewsBatch({ slot: "10:00" }, RESEARCH_SLOTS)).toThrow(NewsInputError);
    expect(() => parseNewsBatch({ runId: "有中文" }, RESEARCH_SLOTS)).toThrow(NewsInputError);
  });
});

describe("股票來源格式說明", () => {
  it("說明列出 ai 的正確寫法與指標可用值", () => {
    expect(STOCK_SOURCES_HELP).toContain('{"source":"ai","mode":"action_picks"');
    expect(STOCK_SOURCES_HELP).toContain("volume_today");
    expect(STOCK_SOURCES_HELP).toContain("watchlist");
  });
  it("格式不認得的來源指出第幾個，正確的不報錯", () => {
    expect(sourcesFormatError([{ source: "list", symbols: ["2330"] }, { source: "action_picks" }], { allowStrategy: true })).toContain("第 2 個");
    expect(sourcesFormatError([{ source: "ai", mode: "action_picks", count: 10 }], { allowStrategy: true })).toBeNull();
    expect(sourcesFormatError(undefined)).toBeNull();
    expect(normalizeSources([{ source: "ai", mode: "action_picks", count: 10 }])).toHaveLength(1);
  });
});

describe("回測可信度警告", async () => {
  const { backtestWarning } = await import("@/lib/strategy/backtest");
  const stats = (buys: number) => ({ buys, sells: 0, wins: 0, winRate: null, avgHoldDays: null, fees: 0, realized: 0 });
  it("用到本站評等且零交易：不可信並說明原因", () => {
    const r = backtestWarning({ unsupported: ["本站綜合評等"], stats: stats(0), skipped: [] }, 5);
    expect(r.reliable).toBe(false);
    expect(r.warning).toContain("0% 不代表策略表現");
  });
  it("一般日K策略有交易：可信、沒有警告", () => {
    expect(backtestWarning({ unsupported: [], stats: stats(3), skipped: [] }, 5)).toEqual({ reliable: true, warning: null });
  });
  it("零交易但沒用到無歷史指標：提醒條件可能太嚴", () => {
    expect(backtestWarning({ unsupported: [], stats: stats(0), skipped: [] }, 5).warning).toContain("條件可能太嚴");
  });
});

describe("收盤後發布的新聞不判背離", async () => {
  const { checkNews } = await import("@/lib/agentApi/newsCheck");
  const q = new Map([["2330", { symbol: "2330", name: "台積電", price: 2065, changePercent: -3.73, tradeTime: "2026-12-23T05:30:00Z" }]]);
  it("19:39 公布的利多比對 13:30 收盤：無法比對＋說明，不是背離", () => {
    const r = checkNews({ sentiment: "positive", publishedAt: "2026-12-23T19:39:00+08:00", symbols: ["2330"] }, q, new Date("2026-12-23T13:00:00Z"));
    expect(r.symbols[0].verdict).toBe("無法比對");
    expect(r.flags.join()).toContain("待下一個交易時段驗證");
  });
  it("盤中公布的利多遇大跌：照樣判背離", () => {
    const r = checkNews({ sentiment: "positive", publishedAt: "2026-12-23T10:00:00+08:00", symbols: ["2330"] }, q, new Date("2026-12-23T06:00:00Z"));
    expect(r.symbols[0].verdict).toBe("背離");
  });
});
