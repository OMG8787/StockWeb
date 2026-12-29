import type { NextRequest } from "next/server";
import { body, handle } from "@/lib/strategy/http";
import { deleteSim, listSims, saveSim, StrategyError } from "@/lib/strategy/store";
import { withLiveValues } from "@/lib/strategy/simLive";

/** 列表：每個模擬倉另附即時估值 equityLive／returnPctLive／asOf／excessVs0050Live（simLive.ts；equity／returnPct 仍是最後寫回值） */
export const GET = (req: NextRequest) => handle(req, async (o) => ({ items: await withLiveValues(await listSims(o.userId)) }));
export const POST = (req: NextRequest) => 
  handle(req, async (o, linked) => {
    const input = await body<{ id?: string }>(req);
    // 代操作只開放改現有的模擬倉：新建會占對方名額，建了自己又刪不掉
    if (linked && !input.id) throw new StrategyError("代操作不能替對方新建模擬倉，請對方自己建立", 403);
    return { item: await saveSim(o, input) };
  });
export const DELETE = (req: NextRequest) =>
  handle(req, async (o) => {
    await deleteSim(o, req.nextUrl.searchParams.get("id") ?? "");
    return { ok: true };
  });
