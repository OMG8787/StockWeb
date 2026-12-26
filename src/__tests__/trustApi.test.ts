import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// 快取改成純記憶體（不碰 Redis），上游 fetch 用假的 SITCA 回應
const store = new Map<string, unknown>();
vi.mock("@/lib/data/cache", () => ({
  peekCached: async (k: string) => store.get(k),
  writeCached: async (k: string, v: unknown) => void store.set(k, v),
}));
vi.mock("@/lib/data/institutionalRank", () => ({
  expectedInstiDate: async () => "2026-12-24",
  getRecentInstiTables: async () =>
    Array.from({ length: 20 }, (_, i) => ({ date: `2026-12-${String(24 - i).padStart(2, "0")}`, rows: { "2330": [0, i < 3 ? 1000 : -1000, 0] } })),
}));
vi.mock("@/lib/data/marketQuoteMap", () => ({ getMarketQuoteMap: async () => new Map([["2330", { price: 1000, name: "台積電" }]]) }));
vi.mock("@/lib/data/twCompanyProfile", () => ({ getTwCompanyProfileMap: async () => new Map([["2330", { sharesOutstanding: 25_000_000_000 }]]) }));
vi.mock("@/lib/data/volumeHistory", () => ({ getTrailingAverageVolumeMap: async () => new Map([["2330", 1_000_000]]) }));
vi.mock("@/lib/data/universe", () => ({ ensureTwUniverseWarm: async () => undefined, findInUniverse: () => ({ name: "台積電" }) }));

const PAGE = `<input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="vs" /><input type="hidden" id="__VIEWSTATEGENERATOR" value="g" /><input type="hidden" id="__EVENTVALIDATION" value="ev" />
<select name="ctl00$ContentPlaceHolder1$ddlQ_YM" id="ctl00_ContentPlaceHolder1_ddlQ_YM"><option value="202610">x</option><option selected="selected" value="202611">y</option></select>`;
const td = (v: string | number) => `<td class='DTeven' align='left'>${v}</td>`;
const result = (amount: string) =>
  `<table><tr><td class='DTeven' align='left' rowspan='1'>元大台灣卓越50基金</td>${[1, "國內上市", "2330", "台積電", amount, "", "", 0, "50.1"].map(td).join("")}</tr></table>`;
const posts: string[] = [];
vi.stubGlobal(
  "fetch",
  vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return new Response(PAGE);
    const body = new URLSearchParams(String(init.body));
    posts.push(`${body.get("ctl00$ContentPlaceHolder1$ddlQ_YM")}:${body.get("ctl00$ContentPlaceHolder1$ddlQ_Class")}`);
    expect(body.get("__VIEWSTATE")).toBe("vs");
    return new Response(result(body.get("ctl00$ContentPlaceHolder1$ddlQ_YM") === "202611" ? "2,000,000" : "1,000,000"));
  })
);

const req = (u: string) => new NextRequest(new URL(u, "http://localhost"));

describe("GET /api/market/investment-trust", () => {
  it("名單與單一檔", async () => {
    const { GET } = await import("@/app/api/market/investment-trust/route");
    const r = await GET(req("/api/market/investment-trust?limit=5"));
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.dataDate).toBe("2026-12-24");
    expect(j.partial).toBe(false);
    expect(j.lists.streakBuy[0]).toMatchObject({ symbol: "2330", name: "台積電", streakDays: 3, net5Lots: 1 });
    const one = await (await GET(req("/api/market/investment-trust?symbol=2330"))).json();
    expect(one.stat.shareRatio20Pct).toBeCloseTo((-14000 / 25e9) * 100, 4);
    expect((await (await GET(req("/api/market/investment-trust?symbol=1101"))).json()).stat).toBeNull();
    // 同一份統計只寫一個 key
    expect([...store.keys()].filter((k) => k.startsWith("trust-flow:"))).toEqual(["trust-flow:2026-12-24:v1"]);
  });
  it("參數檢查", async () => {
    const { GET } = await import("@/app/api/market/investment-trust/route");
    expect((await GET(req("/api/market/investment-trust?limit=99"))).status).toBe(400);
    expect((await GET(req("/api/market/investment-trust?symbol=<x>"))).status).toBe(400);
  });
});

describe("GET /api/market/trust-holdings", () => {
  beforeEach(() => void (posts.length = 0));
  it("反查、投信比較、概況；同月份第二次走快取", async () => {
    const { GET } = await import("@/app/api/market/trust-holdings/route");
    const s = await (await GET(req("/api/market/trust-holdings?symbol=2330"))).json();
    expect(s).toMatchObject({ month: "202611", prevMonth: "202610", complete: true });
    expect(s.holders[0]).toMatchObject({ companyName: "元大投信", amount: 6_000_000, change: "加碼" }); // 3 類型各一檔同名基金
    expect(posts).toEqual(["202611:AA1", "202611:AH11", "202611:AL11", "202610:AA1", "202610:AH11", "202610:AL11"]);
    const c = await (await GET(req("/api/market/trust-holdings?company=A0005"))).json();
    expect(c.holdings[0]).toMatchObject({ code: "2330", change: "加碼", fundCount: 3 });
    const o = await (await GET(req("/api/market/trust-holdings"))).json();
    expect(o.companies.map((x: { id: string }) => x.id)).toEqual(["A0005"]);
    expect(posts).toHaveLength(6); // 之後都讀快取
  });
  it("參數檢查", async () => {
    const { GET } = await import("@/app/api/market/trust-holdings/route");
    expect((await GET(req("/api/market/trust-holdings?month=2026-11"))).status).toBe(400);
    expect((await GET(req("/api/market/trust-holdings?company=Z9999"))).status).toBe(400);
  });
});
