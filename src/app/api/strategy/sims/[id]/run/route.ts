import type { NextRequest } from "next/server";
import { handle } from "@/lib/strategy/http";
import { runSimManual } from "@/lib/strategy/runner";

// 全市場模式要抓上百檔日K，給足時間（Vercel Hobby 上限內）
export const maxDuration = 300;
/** 等前一個執行（例如自動檢查）做完最多 60 秒；抓資料期限從請求開始算 230 秒，留時間寫回 */
const LOCK_WAIT_MS = 60_000;
const FETCH_DEADLINE_MS = 230_000;

/**
 * 立即依策略執行一次（收盤型以最新有收盤資料的交易日為準、同一交易日只執行一次；盤中型盤中用即時價、盤前 08:30～08:59 只列觀察名單）。
 * 同一個模擬倉同一時間只會有一個執行（鎖，FBceffd94）：前一個還沒做完就等它，等超過 60 秒回 409。
 */
export const POST = (req: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  handle(req, async (o) => {
    const { id } = await params;
    return runSimManual(o.userId, id, { waitMs: LOCK_WAIT_MS, deadline: Date.now() + FETCH_DEADLINE_MS });
  });
