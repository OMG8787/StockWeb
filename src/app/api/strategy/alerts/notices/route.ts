import type { NextRequest } from "next/server";
import { body, handle } from "@/lib/strategy/http";
import { addNotices, listNotices } from "@/lib/strategy/noticeStore";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 通知紀錄（自己帳號）：?from=&to=（台北日期）&source=&limit=（預設 100、最多 500） */
export const GET = (req: NextRequest) =>
  handle(req, async (o) => {
    const q = req.nextUrl.searchParams;
    const day = (k: string) => (DAY.test(q.get(k) ?? "") ? q.get(k)! : undefined);
    return { account: o.account, notices: await listNotices(o.userId, { from: day("from"), to: day("to"), source: q.get("source") ?? undefined, limit: Number(q.get("limit")) || 100 }) };
  });

/** 網站跳出通知時自動記錄（AlertWatcher 呼叫） */
export const POST = (req: NextRequest) =>
  handle(req, async (o) => {
    const ua = req.headers.get("user-agent") ?? "";
    const device = /iPhone|iPad|Android|Mobile/i.test(ua) ? "手機／平板" : "電腦";
    return addNotices(o, (await body<{ notices?: unknown }>(req)).notices, device);
  });
