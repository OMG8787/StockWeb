import { after, NextResponse, type NextRequest } from "next/server";
import { handle, body } from "@/lib/strategy/http";
import { createFromTemplate } from "@/lib/strategy/templateCreate";
import { runMissingHistory } from "@/lib/strategy/historyTest";
import { HEAVY_JOBS_ON_VERCEL } from "@/lib/offload";
import { listIndicators, listStrategies } from "@/lib/strategy/store";
import { STRATEGY_TEMPLATES } from "@/lib/strategy/templates";

// 歷年回測在回應送出後接著跑（after）
export const maxDuration = 300;

/** 策略範本清單（API 代理用；網頁直接 import STRATEGY_TEMPLATES）。 */
export const GET = () =>
  NextResponse.json({
    items: STRATEGY_TEMPLATES.map(({ id, name, style, desc, risk, backtestable, evidence }) => ({ id, name, style, desc, risk, backtestable, evidence: evidence ?? null })),
  });

/** 策略範本一鍵建立：{ templateId } → 在自己的帳號建立需要的參考指標（已有相同的就沿用）與策略 */
export const POST = (req: NextRequest) =>
  handle(req, async (o) => {
    const made = await createFromTemplate(o, String((await body<{ templateId?: unknown }>(req)).templateId ?? ""));
    if (HEAVY_JOBS_ON_VERCEL) after(async () => {
      const [strategies, indicators] = await Promise.all([listStrategies(o.userId), listIndicators(o.userId)]);
      await runMissingHistory(strategies.filter((s) => s.id === made.strategyId), indicators);
    });
    return made;
  });
