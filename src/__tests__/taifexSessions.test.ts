import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchTaifexFutures } from "@/lib/data/taifex";

// 2026-12-24 08:53 實測的交易所回應（日盤 MarketType 0、夜盤 MarketType 1）
const ROWS = {
  "0": { SymbolID: "TXFA7-F", DispEName: "TX017", Status: "", CLastPrice: "37874.00", CDiff: "510.00", CDiffRate: "1.36", CTotalVolume: "2067", CDate: "20261224", CTime: "085336" },
  "1": { SymbolID: "TXFA7-M", DispEName: "TX017", Status: "TC", CLastPrice: "38162.00", CDiff: "798.00", CDiffRate: "2.14", CTotalVolume: "36024", CDate: "20261223", CTime: "045959" },
};

function mockExchange() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const mt = JSON.parse(init.body).MarketType as "0" | "1";
      const lead = { SymbolID: "TXF-S", DispEName: "TXF", Status: "", CLastPrice: "", CDiff: "0", CDiffRate: "0", CTotalVolume: "", CDate: "", CTime: "" };
      return new Response(JSON.stringify({ RtCode: "0", RtMsg: "", RtData: { QuoteList: [lead, ROWS[mt]] } }));
    })
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("台指期日盤／夜盤", () => {
  it("日盤：MarketType 0、交易中、資料時間不跨日", async () => {
    mockExchange();
    const q = await fetchTaifexFutures("day");
    expect(q).toMatchObject({ session: "day", status: "trading", price: 37874, change: 510, asOf: "2026/12/24 08:53:36" });
    expect(q?.contractLabel).toBe("台指期（近月，1月合約）");
  });

  it("夜盤：05:00 前的成交時間補成隔天日期、TC＝已收盤", async () => {
    mockExchange();
    const q = await fetchTaifexFutures("night");
    expect(q).toMatchObject({ session: "night", status: "closed", price: 38162, asOf: "2026/12/24 04:59:59" });
  });
});
