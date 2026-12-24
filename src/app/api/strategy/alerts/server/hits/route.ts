import type { NextRequest } from "next/server";
import { handle } from "@/lib/strategy/http";
import { hitPollSec } from "@/lib/strategy/serverAlertEval";
import { listAlertHits, publicHit, readUserAlertRow } from "@/lib/strategy/serverAlertStore";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 伺服器警示的觸發紀錄：?from=&to=（YYYY-MM-DD，台北日期）&symbol=&limit=（預設 100、最多 500）。
 * ?since=<ISO 時間>：只要這之後的新觸發（網站的通知用）；沒有新觸發時不讀紀錄表，只回 hasRules／lastHitAt／nextPollSec（建議多久後再問）。
 */
export const GET = (req: NextRequest) =>
  handle(req, async (o) => {
    const q = req.nextUrl.searchParams;
    const since = q.get("since") ?? "";
    if (since) {
      const row = await readUserAlertRow(o.userId);
      const hasRules = row.rules.some((r) => r.enabled);
      const base = { hasRules, lastHitAt: row.lastHitAt || null, nextPollSec: hitPollSec(hasRules) };
      if (!row.lastHitAt || row.lastHitAt <= since) return { ...base, hits: [] };
      return { ...base, hits: (await listAlertHits(o.userId, { sinceUtc: since, limit: 20 })).map(publicHit) };
    }
    const from = q.get("from") ?? "";
    const to = q.get("to") ?? "";
    const hits = await listAlertHits(o.userId, {
      from: DAY.test(from) ? from : undefined,
      to: DAY.test(to) ? to : undefined,
      symbol: q.get("symbol") ?? undefined,
      limit: Number(q.get("limit")) || 100,
    });
    return { hits: hits.map(publicHit) };
  });
