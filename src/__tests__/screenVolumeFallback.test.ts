import { beforeEach, describe, expect, it, vi } from "vitest";

// FB2f01b670（2026-12-29）：盤中全市場報價表抓不到，成交量（5 日平均）前 20 名整份變空——改成先用上一次成功的排名，再用昨收量能排名
const search = vi.fn();
const store = new Map<string, unknown>();
vi.mock("@/lib/data", async (orig) => ({ ...(await orig<typeof import("@/lib/data")>()), searchStocks: (...a: unknown[]) => search(...a) }));
vi.mock("@/lib/data/marketQuoteMap", () => ({ MARKET_MAP_RETRY_WAIT_MS: 0 }));
vi.mock("@/lib/data/universe", () => ({ ensureTwUniverseWarm: async () => {}, findInUniverse: (s: string) => ({ name: `名${s}` }) }));
const HIST = { lastRecordedDate: "2026-12-26", bySymbol: { "2330": [10, 10, 10, 10, 10], "2317": [50, 50, 50, 50, 50], "2454": [30, 30, 30, 30, 30] } };
let hist: typeof HIST | null = HIST;
vi.mock("@/lib/data/volumeHistory", () => ({ getVolumeHistory: async () => hist }));
// 上一次成功排名存 Turso（durable.ts，GitHub Actions 與 Vercel 共用；12/31 前存 Runtime Cache，GitHub 端讀不到）
vi.mock("@/lib/data/durable", () => ({
  readDurable: async (k: string) => store.get(k),
  writeDurable: async (k: string, v: unknown) => void store.set(k, v),
}));

import { runSources } from "@/lib/strategy/screen";

const src = [{ source: "metric", metric: "volume_5d", position: "top", count: 2 }] as never;
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ symbol: ["2330", "2317", "2454"][i % 3] + (i >= 3 ? `x${i}` : ""), name: "x", market: "TW", volume: 1 }));

beforeEach(() => {
  search.mockReset();
  store.clear();
  hist = HIST;
});

describe("依成交量排名的備援", () => {
  it("報價表失敗、沒有上次排名：改用昨收量能排名並標明資料日", async () => {
    search.mockResolvedValue([]);
    const r = await runSources(src, "union", "u");
    expect(r.errors).toEqual([]);
    expect(r.items.map((x) => x.symbol)).toEqual(["2317", "2454"]);
    expect(r.fallbacks?.[0].message).toContain("改用昨收量能排名（成交量歷史，資料日 2026-12-26 收盤）");
  });
  it("成功時存下排名，之後失敗改用上一次成功的排名（附資料時間）", async () => {
    search.mockResolvedValue(items(400));
    const ok = await runSources(src, "union", "u");
    expect(ok.fallbacks).toBeUndefined();
    expect(ok.items.map((x) => x.symbol)).toEqual(["2317", "2454"]);
    search.mockResolvedValue([]);
    const r = await runSources(src, "union", "u");
    expect(r.items.map((x) => x.symbol)).toEqual(["2317", "2454"]);
    expect(r.fallbacks?.[0].message).toMatch(/改用上一次成功的排名（資料時間 \d{4}-\d{2}-\d{2}/);
  });
  it("報價表正常但成交量歷史讀不到（12/31 GitHub 端）：改用上一次成功的排名，不再整份變空", async () => {
    // 另一組設定（前 3 名）：上一則測試已存過「前 2 名」，同設定 10 分鐘內不會重存
    const src3 = [{ source: "metric", metric: "volume_5d", position: "top", count: 3 }] as never;
    search.mockResolvedValue(items(400));
    await runSources(src3, "union", "u");
    hist = null;
    const r = await runSources(src3, "union", "u");
    expect(r.errors).toEqual([]);
    expect(r.items.map((x) => x.symbol)).toEqual(["2317", "2454", "2330"]);
    expect(r.fallbacks?.[0].message).toContain("成交量歷史還在累積中");
    expect(r.fallbacks?.[0].message).toContain("改用上一次成功的排名");
  });
});
