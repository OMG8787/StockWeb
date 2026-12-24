import type { NextRequest } from "next/server";
import { handle } from "@/lib/strategy/http";
import { runServerAlertsForUser } from "@/lib/strategy/serverAlerts";

export const maxDuration = 60;

/** 伺服器警示「立即評估一次」：用最新資料檢查這個帳號所有啟用的規則，觸發的一樣寫進觸發紀錄（同一天不重複通知） */
export const POST = (req: NextRequest) => handle(req, async (o) => ({ result: await runServerAlertsForUser(o) }));
