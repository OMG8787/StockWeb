import type { NextRequest } from "next/server";
import { body, handle } from "@/lib/strategy/http";
import { StrategyError } from "@/lib/strategy/store";
import { ALERT_KINDS, ALL_HOLDINGS, SERVER_ALERT_LIMITS } from "@/lib/strategy/serverAlertKinds";
import { ALERT_WINDOWS } from "@/lib/strategy/serverAlertEval";
import { deleteServerAlertRule, readUserAlertRow, ruleView, saveServerAlertRule } from "@/lib/strategy/serverAlertStore";

/** 規則種類清單（畫面與 API 使用者照這份建規則；說明函式不能序列化，只送名稱、時段、參數） */
const KINDS = ALERT_KINDS.map(({ kind, label, timing, params }) => ({ kind, label, timing, params }));

/** 伺服器警示：GET 列出規則（含最近一次檢查結果）、POST 新增或修改一條、DELETE ?id= 刪除一條 */
export const GET = (req: NextRequest) =>
  handle(req, async (o) => {
    const row = await readUserAlertRow(o.userId);
    return {
      rules: row.rules.map((r) => ruleView(r, row.state)),
      lastEval: row.lastEval,
      lastHitAt: row.lastHitAt || null,
      kinds: KINDS,
      limits: { ...SERVER_ALERT_LIMITS, allHoldingsSymbol: ALL_HOLDINGS },
      windows: ALERT_WINDOWS,
    };
  });

export const POST = (req: NextRequest) => handle(req, async (o) => ({ rule: await saveServerAlertRule(o, await body(req)) }));

export const DELETE = (req: NextRequest) =>
  handle(req, async (o) => {
    const id = req.nextUrl.searchParams.get("id") ?? String((await body(req)).id ?? "");
    if (!id) throw new StrategyError("請指定要刪除的規則 id");
    await deleteServerAlertRule(o, id);
    return { ok: true };
  });
