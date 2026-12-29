import { NextResponse, type NextRequest } from "next/server";
import { withCommLog } from "@/lib/archive/commLog";
import { canUseApi } from "@/lib/auth/apiKeys";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import { dailyBoardText } from "@/lib/dailyBoard/build";
import { readDailyBoard } from "@/lib/dailyBoard/read";

/**
 * 每日布告欄清單（lib/dailyBoard）：AI 模擬組合三派、今日建議、小奧模擬倉到當下為止的清單。
 * GET ?format=json（預設）｜text（給 LINE 群組直接貼的純文字）。純讀。
 * 內容含小奧帳號的持股，所以跟布告欄一樣只給「API 串接」權限與管理員；服務金鑰（沒有登入身分）也可以。
 */
async function handleGET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !canUseApi(s.perms)) return NextResponse.json({ error: "🔐 每日布告欄清單需要「API 串接」權限" }, { status: 403 });
  const format = req.nextUrl.searchParams.get("format") ?? "json";
  if (format !== "json" && format !== "text") return NextResponse.json({ error: "format 只能是 json 或 text" }, { status: 400 });
  try {
    const board = await readDailyBoard();
    const headers = { "Cache-Control": "no-store" };
    if (format === "text") return new NextResponse(dailyBoardText(board), { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
    return NextResponse.json({ ...board, text: dailyBoardText(board) }, { headers });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export const GET = withCommLog(handleGET);
