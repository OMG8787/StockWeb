import { withCommLog } from "@/lib/archive/commLog";
import { NextResponse, type NextRequest } from "next/server";
import { canUseApi } from "@/lib/auth/apiKeys";
import { PERM, hasPerm } from "@/lib/auth/permissions";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";
import { MAX_PER_POST, PredictionError, parseMusePrediction, predictionsReport, savePrediction } from "@/lib/predictions/ledger";
import { attachStockContext } from "@/lib/predictions/stockPrediction";

/**
 * 預測帳本的 AI 代理入口（lib/predictions/ledger.ts）：
 * - POST { predictions: [...] }：Muse（小奧）寫自己的預測（kind＝linkage／rrg-rotation／stock），source 固定 muse；要有「API 串接」權限；一次最多 MAX_PER_POST 筆；
 *   一次寫入、不可修改（同一天同一 id 再寫回 rejected）。
 * - GET：同 /api/global/predictions（雙方預測、計分、比較摘要）；要有「全球市場」或「API 串接」權限，服務金鑰也可以。
 */
async function handlePOST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  if (!canUseApi(s.perms)) return NextResponse.json({ error: "🔐 寫入預測需要「API 串接」權限" }, { status: 403 });
  const b = ((await req.json().catch(() => null)) ?? {}) as { predictions?: unknown };
  const raw = Array.isArray(b.predictions) ? b.predictions : [];
  if (!raw.length) return NextResponse.json({ error: "缺少 predictions（陣列）" }, { status: 400 });
  if (raw.length > MAX_PER_POST) return NextResponse.json({ error: `一次最多 ${MAX_PER_POST} 筆，請分批` }, { status: 400 });
  try {
    const now = Date.now();
    const parsed = raw.map((x, i) => parseMusePrediction(x, i, now, s.name || s.acc));
    // 個股預測：附名稱與寫入當下的本站評等快照（之後跟小奧比準）。查不到評等只退回那一筆（rejected 附原因），
    // 同批其他預測照常寫入（2026-12-28 FBad9c7b：原本整批 400，同批連動預測一起失敗）。
    const items: typeof parsed = [];
    const saved: string[] = [];
    const rejected: Array<{ id: string; reason: string }> = [];
    for (const [i, p] of parsed.entries()) {
      try {
        items.push(await attachStockContext(p, `第 ${i + 1} 筆`));
      } catch (err) {
        if (!(err instanceof PredictionError)) throw err;
        rejected.push({ id: p.id, reason: err.message });
      }
    }
    for (const p of items) {
      if (await savePrediction(p)) saved.push(p.id);
      else rejected.push({ id: p.id, reason: `今天（${p.date}）已經有同一個 id 的預測，預測寫入後不能修改` });
    }
    return NextResponse.json({ ok: true, date: parsed[0].date, saved, rejected });
  } catch (err) {
    if (err instanceof PredictionError) return NextResponse.json({ error: err.message }, { status: err.status });
    return authErrorResponse(err);
  }
}

async function handleGET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !hasPerm(s.perms, [PERM.GLOBAL]) && !canUseApi(s.perms)) return NextResponse.json({ error: "🔐 需要「全球市場」或「API 串接」權限" }, { status: 403 });
  try {
    return NextResponse.json(await predictionsReport(req.nextUrl.searchParams));
  } catch (err) {
    if (err instanceof PredictionError) return NextResponse.json({ error: err.message }, { status: err.status });
    return authErrorResponse(err);
  }
}

export const GET = withCommLog(handleGET);
export const POST = withCommLog(handlePOST);
