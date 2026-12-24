import type { NextRequest } from "next/server";
import { sessionFrom } from "@/lib/auth/server";
import { getAccountJudgement } from "@/lib/strategy/accountCompare";
import { handle } from "@/lib/strategy/http";

// 要算每檔股票在各帳號策略的目前訊號
export const maxDuration = 120;

/** 各帳號模擬持股的合併看法與分歧原因 */
export const GET = (req: NextRequest) => handle(req, async (o) => getAccountJudgement({ ...o, name: sessionFrom(req)?.name ?? o.account }));
