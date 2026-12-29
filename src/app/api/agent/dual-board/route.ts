import { withCommLog } from "@/lib/archive/commLog";
import { NextResponse, type NextRequest } from "next/server";
import { canUseApi } from "@/lib/auth/apiKeys";
import { PERM, hasPerm } from "@/lib/auth/permissions";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import { DUAL_BOARD_TOP } from "@/lib/dualBoard/core";
import { readBoardView, readScoreView } from "@/lib/dualBoard/report";

/**
 * 小奧加權評分 × 本站綜合評等雙榜（lib/dualBoard）：
 * - GET（預設 view=board）：某一天（date，預設最近一天）的雙榜前 30、分歧清單（附兩邊理由與逐項命中）、計算進度、權重版本、資料缺口。
 * - GET ?view=score：雙榜前 30 的 1／5／20 交易日計分（勝率、平均報酬、超額 vs 0050、最大回撤），依權重版本分開、舊版本保留。
 * 要有「評等看板」或「API 串接」權限，服務金鑰也可以。只讀資料庫裡的每日紀錄，不現場計算。
 */
async function handleGET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !hasPerm(s.perms, [PERM.SCOREBOARD]) && !canUseApi(s.perms)) return NextResponse.json({ error: "🔐 需要「評等看板」或「API 串接」權限" }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  try {
    if (sp.get("view") === "score") return NextResponse.json(await readScoreView());
    const date = sp.get("date");
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "date 格式要是 YYYY-MM-DD" }, { status: 400 });
    const top = Math.min(DUAL_BOARD_TOP, Math.max(1, Number(sp.get("top")) || DUAL_BOARD_TOP));
    const view = await readBoardView(date, top);
    if (!view) return NextResponse.json({ error: date ? `${date} 沒有雙榜紀錄（交易日 16:50 後開始計算）` : "還沒有雙榜紀錄（交易日 16:50 後開始計算）" }, { status: 404 });
    return NextResponse.json(view);
  } catch (err) {
    return authErrorResponse(err);
  }
}

export const GET = withCommLog(handleGET);
