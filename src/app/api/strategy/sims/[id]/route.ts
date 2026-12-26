import type { NextRequest } from "next/server";
import { getChart } from "@/lib/data/chart";
import { attachBench0050, BENCH_SYMBOL, benchRangeFor, benchStartDay } from "@/lib/strategy/benchNav";
import { handle } from "@/lib/strategy/http";
import { getSim, listSimHistory } from "@/lib/strategy/store";
import { taipeiDayKey } from "@/lib/pollingSchedule";

/** 模擬倉明細：狀態＋交易紀錄＋每日淨值（每筆附 0050 同期對照，見 lib/strategy/benchNav.ts） */
export const GET = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  handle(req, async (o) => {
    const { id } = await params;
    const sim = await getSim(o.userId, id);
    const { trades, nav } = await listSimHistory(o.userId, id);
    const chart = nav.length
      ? await getChart(BENCH_SYMBOL, benchRangeFor(benchStartDay(sim.createdAt, nav[0].day), taipeiDayKey())).catch(() => null)
      : null;
    const bench = attachBench0050(nav, chart?.candles ?? [], sim);
    return { sim, trades, nav: bench.nav, vs0050: bench.summary };
  });
