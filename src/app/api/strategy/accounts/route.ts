import type { NextRequest } from "next/server";
import { sessionFrom } from "@/lib/auth/server";
import { getAccountSummaries } from "@/lib/strategy/accountCompare";
import { handle } from "@/lib/strategy/http";

export const maxDuration = 60;

/** 自己＋已連結帳號的模擬倉績效、策略、回報（唯讀） */
export const GET = (req: NextRequest) => handle(req, async (o) => getAccountSummaries({ ...o, name: sessionFrom(req)?.name ?? o.account }));
