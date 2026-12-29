import type { NextRequest } from "next/server";
import { getChart } from "@/lib/data/chart";
import { attachBench0050, BENCH_SYMBOL, benchRangeFor, benchStartDay } from "@/lib/strategy/benchNav";
import { handle } from "@/lib/strategy/http";
import { getSim, listSimHistory } from "@/lib/strategy/store";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { withLiveValues } from "@/lib/strategy/simLive";

/**
 * 模擬倉明細：狀態（另附即時估值 equityLive 等，simLive.ts）＋有效交易紀錄＋作廢的交易（voidedTrades，不進統計）＋每日淨值（每筆附 0050 同期對照，見 lib/strategy/benchNav.ts）
 */
export const GET = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  handle(req, async (o) => {
    const { id } = await params;
    const [sim] = await withLiveValues([await getSim(o.userId, id)]);
    const { trades, nav, voidedTrades } = await listSimHistory(o.userId, id);
    const chart = nav.length
      ? await getChart(BENCH_SYMBOL, benchRangeFor(benchStartDay(sim.createdAt, nav[0].day), taipeiDayKey())).catch(() => null)
      : null;
    const bench = attachBench0050(nav, chart?.candles ?? [], sim);
    return { sim, trades, voidedTrades: voidedTrades ?? [], nav: bench.nav, vs0050: bench.summary };
  });
