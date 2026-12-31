import { withCommLog } from "@/lib/archive/commLog";
import { NextResponse, type NextRequest } from "next/server";
import { canUseApi } from "@/lib/auth/apiKeys";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import { actionSnapshotScore, readActionSnapshots } from "@/lib/ai/actionSnapshot";

/**
 * 今日建議逐日存檔與計分（lib/ai/actionSnapshot.ts，FBcb7e68）：
 * - GET（預設 view=list）：每天的存檔（實際名單、暫停原因與原本會列的名單、不追標的、大盤摘要、撰寫模型、存檔時間）。
 * - GET ?view=score：逐檔 1／5／20 交易日報酬、相對 0050 超額、最大回撤，與 picks／wouldPick（反事實）／notChase 三組統計；weeks＝依存檔週分組（每週檢視）。
 * from／to＝YYYY-MM-DD。權限＝「API 串接」或管理員；服務金鑰也可以。
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

async function handleGET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !canUseApi(s.perms)) return NextResponse.json({ error: "🔐 今日建議存檔需要「API 串接」權限" }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const from = sp.get("from") ?? undefined;
  const to = sp.get("to") ?? undefined;
  if ((from && !DAY.test(from)) || (to && !DAY.test(to))) return NextResponse.json({ error: "from／to 必須是 YYYY-MM-DD" }, { status: 400 });
  const view = sp.get("view") ?? "list";
  if (view !== "list" && view !== "score") return NextResponse.json({ error: "view 只能是 list 或 score" }, { status: 400 });
  try {
    if (view === "score") {
      const r = await actionSnapshotScore(from, to);
      return NextResponse.json({
        ...r,
        note: "基準＝存檔當天官方收盤（baseBasis=close）；收盤出來前 basePrice 先放存檔當下價（baseBasis=snapshot，只供參考、不算報酬）；1／5／20 個交易日後收盤算報酬，超額＝同期 0050；還沒到期或日K抓不到的不計（不當 0）。picks＝實際列出、wouldPick＝大盤暫停時原本會列的前 5 檔（反事實）、notChase＝不建議追的那檔（avoidedPct＝之後跑輸 0050 的比例，越高代表避開越對）。weeks＝依存檔日所在週（週一起算）分組的同樣統計，新到舊，每週檢視看這裡。",
      });
    }
    const items = await readActionSnapshots(from, to);
    return NextResponse.json({ count: items.length, items, note: "每個交易日 09:30～13:30 存一份使用者當下看到的今日建議（名單與 AI 解說都要是當天 09:00 後的；11:00 仍不夠新照存並在 missing 寫明），之後不再改寫。listDate＝名單日期、prices＝存檔當下價、notChaseReason＝沒有不追標的的原因。2026-12-31 那份是修正前的版本（盤前名單、缺 notChase／ai）。" });
  } catch (err) {
    return authErrorResponse(err);
  }
}

export const GET = withCommLog(handleGET);
