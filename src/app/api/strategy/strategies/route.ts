import { after, type NextRequest } from "next/server";
import { body, handle } from "@/lib/strategy/http";
import { runMissingHistory, withHistory } from "@/lib/strategy/historyTest";
import { deleteStrategy, listIndicators, listStrategies, prefetchStrategyTables, saveStrategy } from "@/lib/strategy/store";

// 歷年回測在回應送出後接著跑（after）
export const maxDuration = 300;

export const GET = (req: NextRequest) =>
  handle(req, async (o) => {
    await prefetchStrategyTables(o.userId);
    const [strategies, indicators] = await Promise.all([listStrategies(o.userId), listIndicators(o.userId)]);
    const items = await withHistory(strategies, indicators);
    if (items.some((s) => s.history.status === "untested")) after(() => runMissingHistory(strategies, indicators));
    return { items };
  });
export const POST = (req: NextRequest) =>
  handle(req, async (o) => {
    const saved = await saveStrategy(o, await body(req));
    const indicators = await listIndicators(o.userId);
    after(() => runMissingHistory([saved], indicators));
    return { item: (await withHistory([saved], indicators))[0] };
  });
export const DELETE = (req: NextRequest) =>
  handle(req, async (o) => {
    await deleteStrategy(o, req.nextUrl.searchParams.get("id") ?? "");
    return { ok: true };
  });
