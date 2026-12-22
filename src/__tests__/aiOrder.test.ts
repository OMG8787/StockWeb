import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/data/kv", async () => {
  const { RuntimeKv } = await import("@/lib/data/runtimeKv");
  return { kvEnabled: true, redis: new RuntimeKv() };
});

const order = await import("@/lib/ai/aiOrder");
const { providerKeys } = await import("@/lib/ai/providerKeys");
const { aggregateProviderStats } = await import("@/lib/ai/modelStats");
const health = await import("@/lib/ai/providerHealth");
const { callAiProviders, orderByHealth } = await import("@/lib/ai/provider");
const { ProviderHttpError } = await import("@/lib/ai/openaiCompat");

const row = (provider: "gemini" | "nvidia" | "groq" | "anthropic", ok: number, fail: number, msAvg = 5000, rulePass = 0, ruleFail = 0) => ({
  provider,
  ok,
  fail,
  msSum: ok * msAvg,
  rulePass,
  ruleFail,
});

describe("金鑰清單（多把金鑰）", () => {
  it("GEMINI_API_KEYS、_1/_2、單一金鑰依序合併並去重", () => {
    const env = { GEMINI_API_KEYS: "a, b", GEMINI_API_KEY_1: "c", GEMINI_API_KEY_2: "a", GEMINI_API_KEY: "d" };
    expect(providerKeys("gemini", env)).toEqual(["a", "b", "c", "d"]);
    expect(providerKeys("nvidia", { NVIDIA_API_KEY: "n" })).toEqual(["n"]);
    expect(providerKeys("groq", {})).toEqual([]);
  });
  it("Claude 沒有 ALLOW_PAID_AI=true 就不算有金鑰（零花費）", () => {
    expect(providerKeys("anthropic", { ANTHROPIC_API_KEY: "x" })).toEqual([]);
    expect(providerKeys("anthropic", { ANTHROPIC_API_KEY: "x", ALLOW_PAID_AI: "true" })).toEqual(["x"]);
  });
});

describe("自動排序", () => {
  it("沒有統計＝原本固定順序逐項相同", () => {
    expect(order.autoProviderOrder(order.DEFAULT_PROVIDER_ORDER, [])).toEqual(["gemini", "nvidia", "groq", "anthropic"]);
  });
  it("樣本不足不移動；差距不到門檻也不移動", () => {
    expect(order.autoProviderOrder(order.DEFAULT_PROVIDER_ORDER, [row("gemini", 10, 10), row("nvidia", 20, 0)])).toEqual(
      order.DEFAULT_PROVIDER_ORDER
    );
    expect(order.autoProviderOrder(order.DEFAULT_PROVIDER_ORDER, [row("gemini", 90, 10), row("nvidia", 97, 3)])).toEqual(
      order.DEFAULT_PROVIDER_ORDER
    );
  });
  it("Gemini 成功率明顯較差時 NVIDIA 排到前面；Claude 永遠最後", () => {
    const stats = [row("gemini", 50, 50), row("nvidia", 95, 5), row("groq", 99, 1, 1000), row("anthropic", 100, 0)];
    const r = order.autoProviderOrder(order.DEFAULT_PROVIDER_ORDER, stats);
    expect(r[r.length - 1]).toBe("anthropic");
    expect(r.indexOf("nvidia")).toBeLessThan(r.indexOf("gemini"));
    expect(r.indexOf("groq")).toBeLessThan(r.indexOf("gemini"));
  });
  it("回答後檢查通過率低也會扣分", () => {
    const stats = [row("gemini", 100, 0, 3000, 5, 15), row("nvidia", 100, 0, 3000, 19, 1)];
    expect(order.autoProviderOrder(["gemini", "nvidia"], stats)).toEqual(["nvidia", "gemini"]);
  });
  it("AI_PROVIDER_ORDER 覆寫固定順序", () => {
    expect(order.baseProviderOrder({ AI_PROVIDER_ORDER: "nvidia, gemini, xx" })).toEqual(["nvidia", "gemini"]);
    expect(order.baseProviderOrder({})).toEqual(order.DEFAULT_PROVIDER_ORDER);
  });
  it("每日統計加總", () => {
    const rows = aggregateProviderStats([{ "gemini|ok": 3, "gemini|ms": 900, "nvidia|fail": "2", "x|bogus": 1 }, null, { "gemini|ok": 1 }]);
    expect(rows.find((r) => r.provider === "gemini")).toMatchObject({ ok: 4, msSum: 900 });
    expect(rows.find((r) => r.provider === "nvidia")).toMatchObject({ fail: 2 });
  });
});

describe("順序展開與額度用完", () => {
  it("每家一把金鑰時展開＝原本順序；多把金鑰依序展開；指定金鑰只用那一把", () => {
    const one = () => 1;
    expect(order.expandAttempts(order.DEFAULT_PROVIDER_ORDER.map((provider) => ({ provider })), one).map((a) => a.provider)).toEqual([
      "gemini",
      "nvidia",
      "groq",
      "anthropic",
    ]);
    const keys = (p: string) => (p === "gemini" ? 2 : p === "anthropic" ? 0 : 1);
    expect(
      order.expandAttempts([{ provider: "anthropic" }, { provider: "gemini" }, { provider: "nvidia", model: "m1", key: 1 }, { provider: "groq", key: 3 }], keys)
    ).toEqual([
      { provider: "gemini", model: undefined, keyIndex: 0 },
      { provider: "gemini", model: undefined, keyIndex: 1 },
      { provider: "nvidia", model: "m1", keyIndex: 0 },
    ]);
  });
  it("清理管理頁送來的順序", () => {
    expect(
      order.sanitizeOrderEntries([{ provider: "gemini" }, { provider: "gemini" }, { provider: "bad" }, { provider: "nvidia", model: "a b", key: 12 }, "x"])
    ).toEqual([{ provider: "gemini" }, { provider: "nvidia" }]);
  });
  it("判斷每日額度用完（每分鐘的不算）", () => {
    expect(order.isDailyQuotaError(new ProviderHttpError("Groq HTTP 429：Rate limit reached on requests per day (RPD)", 429))).toBe(true);
    expect(order.isDailyQuotaError(new Error("HTTP 429 for x: quotaId GenerateRequestsPerDayPerProjectPerModel-FreeTier"))).toBe(true);
    expect(order.isDailyQuotaError(new ProviderHttpError("Groq HTTP 429：tokens per minute (TPM)", 429))).toBe(false);
    expect(order.isDailyQuotaError(new Error("HTTP 500 per day"))).toBe(false);
  });
  it("重置時間：Gemini＝美西午夜、其他＝台灣午夜", () => {
    const now = new Date("2026-12-22T08:00:00Z"); // 台灣 16:00、美西 00:00（冬令 PST）
    expect(new Date(order.quotaResetAt("nvidia", now)).toISOString()).toBe("2026-12-22T16:00:00.000Z");
    expect(new Date(order.quotaResetAt("gemini", now)).toISOString()).toBe("2026-12-23T08:00:00.000Z");
    const summer = new Date("2026-07-01T06:00:00Z"); // 美西 PDT 23:00
    expect(new Date(order.quotaResetAt("gemini", summer)).toISOString()).toBe("2026-07-01T07:00:00.000Z");
  });
  it("額度用完的跳過、到期恢復；全部用完照原清單", async () => {
    order.resetAiOrderState();
    const list = [
      { provider: "gemini" as const, keyIndex: 0 },
      { provider: "gemini" as const, keyIndex: 1 },
    ];
    const now = new Date("2026-12-22T09:00:00Z");
    const resetAt = await order.markQuotaExhausted(list[0], now);
    const ex = await order.readExhausted(list, now.getTime());
    expect(order.skipExhausted(list, ex)).toEqual([list[1]]);
    expect(await order.readExhausted(list, resetAt + 1)).toEqual({});
    await order.markQuotaExhausted(list[1], now);
    expect(order.skipExhausted(list, await order.readExhausted(list, now.getTime()))).toEqual(list);
  });
});

describe("設定讀寫", () => {
  beforeEach(() => order.resetAiOrderState());
  it("沒存過＝自動；存自訂後生效；回到自動", async () => {
    expect((await order.effectiveOrderEntries()).mode).toBe("auto");
    await order.saveAiOrderConfig({ mode: "custom", entries: [{ provider: "nvidia" }, { provider: "gemini", model: "gemini-3.5-flash" }] }, "管理員", "t");
    order.resetAiOrderState();
    expect(await order.effectiveOrderEntries()).toEqual({ mode: "custom", entries: [{ provider: "nvidia" }, { provider: "gemini", model: "gemini-3.5-flash" }] });
    await expect(order.saveAiOrderConfig({ mode: "custom", entries: [] }, "管理員", "t")).rejects.toThrow();
    await order.saveAiOrderConfig({ mode: "auto" }, "管理員", "t");
    order.resetAiOrderState();
    expect((await order.effectiveOrderEntries()).entries.map((e) => e.provider)).toEqual(order.DEFAULT_PROVIDER_ORDER);
  });
});

describe("callAiProviders 多金鑰備援", () => {
  const saved = { ...process.env };
  beforeEach(async () => {
    order.resetAiOrderState();
    health.resetProviderHealth();
    const { redis } = await import("@/lib/data/kv");
    await redis!.del("ai:quota-out:v1:nvidia||1", "ai:quota-out:v1:nvidia||2");
    for (const k of Object.keys(process.env)) if (/_API_KEY/.test(k) || k === "AI_PROVIDER_ORDER") delete process.env[k];
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.restoreAllMocks();
  });

  it("NVIDIA 第 1 把 429（每日額度）→ 換第 2 把成功；第 1 把記為額度用完、下次直接跳過", async () => {
    process.env.NVIDIA_API_KEYS = "key-one,key-two";
    const used: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const auth = String((init?.headers as Record<string, string>).Authorization);
      used.push(auth);
      if (auth.endsWith("key-one")) return new Response("requests per day limit", { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "好的" }, finish_reason: "stop" }] }), { status: 200 });
    });
    const r = await callAiProviders("系統", [{ role: "user", content: "問" }]);
    expect(r).toMatchObject({ usedAi: true, provider: "nvidia", answer: "好的" });
    expect(used).toEqual(["Bearer key-one", "Bearer key-two"]);
    await new Promise((res) => setTimeout(res, 10));
    used.length = 0;
    health.resetProviderHealth();
    await callAiProviders("系統", [{ role: "user", content: "問" }]);
    expect(used).toEqual(["Bearer key-two"]);
  });

  it("每分鐘限流的 429 只熔斷那一把，不記成今日額度用完", async () => {
    process.env.NVIDIA_API_KEYS = "key-one,key-two";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const auth = String((init?.headers as Record<string, string>).Authorization);
      if (auth.endsWith("key-one")) return new Response("too many requests per minute", { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "OK" }, finish_reason: "stop" }] }), { status: 200 });
    });
    await callAiProviders("系統", [{ role: "user", content: "問" }]);
    expect(health.isProviderCoolingDown("nvidia#1")).toBe(true);
    expect(health.isProviderCoolingDown("nvidia#2")).toBe(false);
    expect(await order.readExhausted([{ provider: "nvidia", keyIndex: 0 }])).toEqual({});
  });

  it("熔斷中的排到最後（單一金鑰時鍵＝供應商 id，與原本相同）", () => {
    process.env.GEMINI_API_KEY = "g";
    process.env.NVIDIA_API_KEY = "n";
    health.recordProviderFailure("gemini", new ProviderHttpError("x", 503));
    const r = orderByHealth([
      { provider: "gemini", keyIndex: 0 },
      { provider: "nvidia", keyIndex: 0 },
    ]);
    expect(r.map((a) => a.provider)).toEqual(["nvidia", "gemini"]);
  });
});
