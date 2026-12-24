import type { NextRequest } from "next/server";
import { handle } from "@/lib/strategy/http";
import { listAlertRuns } from "@/lib/strategy/serverAlertStore";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 伺服器警示的評估紀錄（每次評估：幾條、觸發幾條、哪些代號失敗與原因）：?from=&to=&limit=（預設 50、最多 300） */
export const GET = (req: NextRequest) =>
  handle(req, async (o) => {
    const q = req.nextUrl.searchParams;
    const from = q.get("from") ?? "";
    const to = q.get("to") ?? "";
    return { runs: await listAlertRuns(o.userId, { from: DAY.test(from) ? from : undefined, to: DAY.test(to) ? to : undefined, limit: Number(q.get("limit")) || 50 }) };
  });
