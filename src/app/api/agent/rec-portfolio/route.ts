import { withCommLog } from "@/lib/archive/commLog";
import { NextResponse, type NextRequest } from "next/server";
import { canUseApi } from "@/lib/auth/apiKeys";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import { readRecLedger } from "@/lib/ai/recLedger";
import { buildRecPortfolio } from "@/lib/recPortfolio/core";
import { REC_PORTFOLIO_LINKS } from "@/lib/recPortfolio/job";

/**
 * AI模擬優化倉（lib/recPortfolio/core.ts）：AI 每次推薦買一張、照推薦的出場規則賣出的倉位、買賣紀錄與成績（一般推薦／大盤暫停中照買分開）。
 * 讓其他 AI（小奧）檢查推薦對不對；買賣與每日收盤自我檢查同時貼在總布告欄（作者「AI模擬優化倉」）。
 * 持有中的現價＝最新收盤（推薦紀錄每個交易日收盤補一次）。權限＝「API 串接」或管理員；服務金鑰也可以。
 */
async function handleGET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !canUseApi(s.perms)) return NextResponse.json({ error: "🔐 AI模擬優化倉需要「API 串接」權限" }, { status: 403 });
  try {
    const view = await readRecLedger();
    const pf = buildRecPortfolio(view.entries, view.bench);
    return NextResponse.json({
      ...pf,
      updatedAt: view.updatedAt,
      note: `每筆推薦（AI 建議名單新進入）以推薦價買 1 張；出場＝收盤跌破出場價／評等轉先不要買被移出／持有滿 20 個交易日（先發生為準）。paused＝大盤跌破 60 日線暫停新推薦時原本會推薦的，照買只為驗證、成績分開。pnl 扣手續費與證交稅（元），pct 未扣費用；持有中用最新收盤。${REC_PORTFOLIO_LINKS}`,
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export const GET = withCommLog(handleGET);
