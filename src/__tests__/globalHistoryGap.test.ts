import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchHistory } from "@/lib/global/markets";

// 2026-12-29 FB2c9b4870：Yahoo 日 K 收盤是 null 的日子被略過 → 資料日期落後
const day = (d: string, h = 9) => Date.parse(`2026-12-${d}T${String(h).padStart(2, "0")}:00:00Z`) / 1000;
const chart = (timestamp: number[], close: Array<number | null>) => ({ chart: { result: [{ meta: { regularMarketPrice: 1, gmtoffset: 0 }, timestamp, indicators: { quote: [{ close }] } }] } });

afterEach(() => vi.unstubAllGlobals());

describe("日 K 缺收盤用小時線補", () => {
  it("有小時線就補當天最後一筆；小時線沒有（休市）維持缺著", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      const body = url.includes("interval=1h") ? chart([day("23", 1), day("23", 5)], [10.5, 11]) : chart([day("21"), day("22"), day("23"), day("24")], [9, 10, null, null]);
      return new Response(JSON.stringify(body));
    });
    const h = await fetchHistory("^N225", "6mo", false);
    expect(h.dates).toEqual(["2026-12-21", "2026-12-22", "2026-12-23"]);
    expect(h.closes).toEqual([9, 10, 11]);
  });
});
