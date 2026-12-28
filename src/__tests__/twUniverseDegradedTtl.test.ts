import { describe, expect, it, vi } from "vitest";

// 2026-12-28 FB66d7da：證交所上市清單抓失敗時退回 SEED，原本仍存 24 小時，5388 中磊整天查不到；
// 現在證交所或櫃買任一份失敗都只存 5 分鐘（降級 TTL）。
const writes: number[] = [];
let twseOk = true;
vi.mock("@/lib/data/cache", () => ({
  peekCached: async () => undefined,
  writeCached: async (_k: string, _v: unknown, ttl: number) => void writes.push(ttl),
}));
const row = (symbol: string, exchange: "TWSE" | "TPEx") => ({ symbol, market: "TW", name: symbol, sector: "x", currency: "TWD", exchange });
vi.mock("@/lib/data/twse", () => ({
  fetchTwseListedCompanies: async () => {
    if (!twseOk) throw new Error("down");
    return [row("5388", "TWSE")];
  },
  fetchTwseEtfList: async () => [],
}));
vi.mock("@/lib/data/tpex", () => ({ fetchTpexListedCompanies: async () => [row("3105", "TPEx")], fetchTpexEtfList: async () => [] }));
vi.mock("@/lib/data/emerging", () => ({ fetchEmergingListedCompanies: async () => [] }));

describe("台股清單快取期限", () => {
  it("證交所失敗（退回 SEED）用 5 分鐘、兩邊都成功用 24 小時", async () => {
    const { getTwUniverse, findInUniverse } = await import("@/lib/data/universe");
    twseOk = false;
    await getTwUniverse();
    expect(writes.at(-1)).toBe(5 * 60_000);
    expect(findInUniverse("5388", "TW")).toBeUndefined();
    twseOk = true;
    await getTwUniverse();
    expect(writes.at(-1)).toBe(24 * 60 * 60_000);
    expect(findInUniverse("5388", "TW")?.exchange).toBe("TWSE");
  });
});
