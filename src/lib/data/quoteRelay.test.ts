import { afterEach, describe, expect, it, vi } from "vitest";
import { quoteRelayOrigin, relayTwQuotes } from "./quoteRelay";

const q = (symbol: string, price: number) => ({ symbol, market: "TW", price, name: symbol });

describe("台股報價轉抓（GitHub 排程向正式站要即時價）", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("沒設開關或在 Vercel 上一律不轉抓", async () => {
    vi.stubEnv("QUOTE_RELAY_ORIGIN", "");
    expect(quoteRelayOrigin()).toBeNull();
    vi.stubEnv("QUOTE_RELAY_ORIGIN", "https://x.test/");
    vi.stubEnv("VERCEL", "1");
    expect(quoteRelayOrigin()).toBeNull();
    const f = vi.fn();
    expect(await relayTwQuotes([{ market: "TW", symbol: "2330" }], f as unknown as typeof fetch)).toEqual([null]);
    expect(f).not.toHaveBeenCalled();
  });

  it("只轉抓台股、依原順序回傳，帶輪詢標記；抓不到的位置是 null", async () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("QUOTE_RELAY_ORIGIN", "https://x.test/");
    vi.stubEnv("SERVICE_API_KEY", "k".repeat(30));
    const f = vi.fn(async (url: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${"k".repeat(30)}`);
      expect(url).toBe(`https://x.test/api/quotes?items=${encodeURIComponent("TW:2330,TW:4540")}`);
      expect((init.headers as Record<string, string>)["x-live-poll"]).toBe("1");
      return new Response(JSON.stringify({ items: { "TW:2330": q("2330", 2140), "TW:4540": null } }));
    });
    const out = await relayTwQuotes(
      [{ market: "US", symbol: "AAPL" }, { market: "TW", symbol: "2330" }, { market: "TW", symbol: "4540" }],
      f as unknown as typeof fetch,
    );
    expect(out.map((x) => x?.price ?? null)).toEqual([null, 2140, null]);
  });

  it("正式站失敗時整批留 null（呼叫端自己抓）", async () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("QUOTE_RELAY_ORIGIN", "https://x.test");
    const f = vi.fn(async () => new Response("err", { status: 503 }));
    expect(await relayTwQuotes([{ market: "TW", symbol: "2330" }], f as unknown as typeof fetch)).toEqual([null]);
  });
});
