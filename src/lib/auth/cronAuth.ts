import { NextResponse, type NextRequest } from "next/server";

/**
 * 會寫入資料的排程端點（每日歸檔、版本紀錄）的驗證——唯一來源。
 * 接受 Authorization: Bearer <CRON_SECRET> 或 Bearer <SERVICE_API_KEY>（兩者都至少 24 字才算數）。
 *
 * 2026-12-23：正式站沒有設 CRON_SECRET，而且**不能隨便設**——cron-job.org 呼叫 /api/cron/warm-cache 沒帶密鑰，
 * 一設就會被擋（連帶 AI 模擬組合停擺）。所以 GitHub Actions 改用正式站本來就有的服務金鑰（GitHub secret SERVICE_API_KEY）。
 * 回傳 null＝通過；否則回傳要直接回給呼叫端的錯誤。
 */
export function requireWriteCron(req: NextRequest): NextResponse | null {
  const keys = [process.env.CRON_SECRET, process.env.SERVICE_API_KEY].filter((k): k is string => !!k && k.length >= 24);
  if (!keys.length) return NextResponse.json({ error: "伺服器沒有設定 CRON_SECRET 或 SERVICE_API_KEY" }, { status: 503 });
  const auth = req.headers.get("authorization");
  return keys.some((k) => auth === `Bearer ${k}`) ? null : NextResponse.json({ error: "unauthorized" }, { status: 401 });
}
