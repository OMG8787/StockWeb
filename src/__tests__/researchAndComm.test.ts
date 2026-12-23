import { afterEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, Map<string, unknown>>();
const lists = new Map<string, string[]>();
vi.mock("@/lib/data/kv", () => {
  const client = {
    hsetnx: async (k: string, f: string, v: unknown) => {
      const h = store.get(k) ?? new Map();
      store.set(k, h);
      if (h.has(f)) return 0;
      h.set(f, v);
      return 1;
    },
    lrange: async (k: string) => lists.get(k) ?? [],
    pipeline() {
      const ops: Array<() => unknown> = [];
      const p = {
        hgetall: (k: string) => (ops.push(() => Object.fromEntries(store.get(k) ?? new Map())), p),
        rpush: (k: string, v: string) => (ops.push(() => lists.set(k, [...(lists.get(k) ?? []), v])), p),
        expire: () => (ops.push(() => 1), p),
        exec: async () => ops.map((f) => f()),
      };
      return p;
    },
  };
  return { kvEnabled: true, redis: client };
});

const { parseResearchInput, ResearchInputError, addResearch, listResearch, bucketsBetween, researchBucket } = await import("@/lib/agentApi/researchStore");
const { commActor, withCommLog, readCommDay, commLogKey } = await import("@/lib/archive/commLog");
const { NextRequest } = await import("next/server");
const { KEY_BLOCKED_PREFIXES, isApiKeyBlocked } = await import("@/lib/auth/apiKeys");
const { API_ENDPOINTS } = await import("@/lib/agentApi/catalog");
const { AGENT_PROMPTS } = await import("@/lib/agentApi/prompts");

afterEach(() => vi.unstubAllEnvs());

const snap = { kind: "snapshot", date: "2026-12-23", slot: "15:00", title: "15:00 台股收盤快照", summary: "加權重挫", importance: 4, data: { indices: { TAIEX: { price: 37271.13 } } } };

describe("研究資料（Muse 每天 8 次快照、歷史事件、研究結論）", () => {
  it("snapshot 一定要有 8 個時點之一；finding 一定要有 method", () => {
    expect(() => parseResearchInput({ ...snap, slot: "16:00" }, 0)).toThrow(ResearchInputError);
    expect(() => parseResearchInput({ kind: "finding", date: "2026-12-23", title: "t", summary: "s" }, 0)).toThrow(/method/);
    expect(parseResearchInput(snap, 0).slot).toBe("15:00");
  });
  it("data 太大、日期格式錯、重要性超出範圍都擋", () => {
    expect(() => parseResearchInput({ ...snap, data: { x: "a".repeat(9000) } }, 0)).toThrow(/data 太大/);
    expect(() => parseResearchInput({ ...snap, date: "2026/12/23" }, 0)).toThrow(/YYYY-MM-DD/);
    expect(() => parseResearchInput({ ...snap, importance: 9 }, 0)).toThrow(/1～5/);
  });
  it("分桶：事件依年份、其餘依月份；查詢期間跨年也算得對", () => {
    expect(researchBucket("event", "1997-07-02")).toBe("research:v1:event:1997");
    expect(researchBucket("snapshot", "2026-12-23")).toBe("research:v1:snapshot:2026-12");
    expect(bucketsBetween("snapshot", "2026-11-20", "2027-01-05")).toEqual(["research:v1:snapshot:2026-11", "research:v1:snapshot:2026-12", "research:v1:snapshot:2027-01"]);
    expect(bucketsBetween("event", "1997-01-01", "1999-12-31")).toHaveLength(3);
  });
  it("寫入只增不刪：同日同時點同帳號重送算重複；查得回來", async () => {
    const who = { account: "Austin", name: "高割離席" };
    const a = await addResearch([parseResearchInput(snap, 0)], who);
    const b = await addResearch([parseResearchInput({ ...snap, summary: "改過" }, 0)], who);
    expect(a.added).toHaveLength(1);
    expect(b.duplicates).toHaveLength(1);
    const items = await listResearch({ kind: "snapshot", from: "2026-12-01", to: "2026-12-31", limit: 10 });
    expect(items).toHaveLength(1);
    expect(items[0].summary).toBe("加權重挫");
  });
});

describe("溝通紀錄（不對代理公開）", () => {
  it("只記代理（API 金鑰）與開發者（服務金鑰）；一般使用者不記", () => {
    vi.stubEnv("SERVICE_API_KEY", "s".repeat(30));
    expect(commActor(new Headers({ "x-sw-api-scope": "rw" }))).toBe("agent");
    expect(commActor(new Headers({ authorization: `Bearer ${"s".repeat(30)}` }))).toBe("claude");
    expect(commActor(new Headers())).toBeNull();
  });
  it("包住的 handler：回應照常回給呼叫端，紀錄寫進當天的 list", async () => {
    const handler = withCommLog(async () => Response.json({ ok: true, id: "FB1" }));
    const req = new NextRequest("https://x.test/api/agent/issues", { method: "POST", body: JSON.stringify({ title: "測試" }), headers: { "x-sw-api-scope": "rw" } });
    const res = await handler(req, undefined);
    expect(await res.json()).toEqual({ ok: true, id: "FB1" });
    await vi.waitFor(async () => expect((await readCommDay(commLogKey(new Date()).slice(-10))).length).toBeGreaterThan(0));
    const [e] = await readCommDay(commLogKey(new Date()).slice(-10));
    expect(e.actor).toBe("agent");
    expect(e.request).toContain("測試");
    expect(e.response).toContain("FB1");
  });
  it("讀取端點擋 API 金鑰、不在 API 一覽、提示詞與說明都不提紀錄", () => {
    expect(KEY_BLOCKED_PREFIXES).toContain("/api/ops");
    expect(isApiKeyBlocked("/api/ops/comm-log")).toBe(true);
    expect(API_ENDPOINTS.some((e) => e.path.includes("/api/ops"))).toBe(false);
    const text = JSON.stringify(API_ENDPOINTS) + AGENT_PROMPTS.map((p) => p.build("https://x", "k")).join("\n");
    expect(text).not.toMatch(/comm-log|溝通紀錄|API 使用紀錄|kind=api/);
  });
});
