import { NextResponse, type NextRequest } from "next/server";
import { withCommLog } from "@/lib/archive/commLog";
import { hasPerm, isAdmin, PERM } from "@/lib/auth/permissions";
import { sessionFrom } from "@/lib/auth/server";
import { ConsParamError } from "@/lib/simPortfolio/profiles";
import { adoptCheck, adoptProposal, attachProposalBacktest, paramDiff, submitProposal, tunableTable, SIM_ADOPT_MDD_TOLERANCE } from "@/lib/simPortfolio/proposal";
import { readSimState } from "@/lib/simPortfolio/store";

/**
 * Muse 提案影子組合（lib/simPortfolio/proposal.ts）。
 * - GET：可調參數表（範圍、預設、現行保守派、目前提案）、目前提案、參數差異、採用條件、之前的提案、採用紀錄。
 * - POST {params, reason}：送出提案（有「API 串接」權限的帳號；Muse 用 API 金鑰）。一天一份。
 * - PATCH {action:"backtest", proposalId, backtest}：回測結果寫回（只限開發端服務金鑰，scripts/backtest/simProposal.ts）。
 * - PATCH {action:"adopt", proposalId, force?}：採用（只限網頁登入的管理員；API 金鑰不能採用）。
 */
const fail = (err: unknown) => {
  if (err instanceof ConsParamError) return NextResponse.json({ error: err.message }, { status: 400 });
  console.error("[api] sim-portfolio/proposal failed:", err);
  const msg = err instanceof Error && err.message.includes("執行中") ? err.message : "模擬組合暫時無法存取，請稍後再試";
  return NextResponse.json({ error: msg }, { status: 503 });
};

async function jsonBody(req: NextRequest): Promise<Record<string, unknown> | null> {
  const v: unknown = await req.json().catch(() => null);
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const badJson = () => NextResponse.json({ error: "body 不是合法的 JSON 物件，請檢查引號、逗號與 Content-Type: application/json" }, { status: 400 });

async function handleGET() {
  try {
    const [cons, muse] = await Promise.all([readSimState("conservative"), readSimState("muse")]);
    return NextResponse.json({
      tunable: tunableTable(cons, muse),
      proposal: muse?.proposal ?? null,
      proposalDiff: muse?.proposal ? paramDiff(muse.proposal.baseParams, muse.proposal.params) : [],
      adopt: adoptCheck(muse, cons),
      shadow: muse?.proposal ? { startDay: muse.nav.length ? muse.startDay : null, navPoints: muse.nav.length, trades: muse.trades.length } : null,
      proposalHistory: muse?.proposalHistory ?? [],
      adoptions: cons?.adoptions ?? [],
      currentParams: cons?.consParams ?? {},
      howTo: [
        "POST 本網址 {\"params\": {\"atrMultiple\": 2.5, \"expiryDays\": 30}, \"reason\": \"為什麼要改、依據是什麼\"}：params 只寫要改的參數（相對現行保守派），範圍見 tunable。",
        "一天只能送一份；送出後影子組合從 100 萬重新開始，下一個重點時點（09:30、11:00、12:30）起照新參數跑（之後盤中每 10 分鐘連續檢查）。舊提案移進 proposalHistory（附同期報酬）。",
        `採用條件：回測每一段報酬都不低於現行、最大回撤沒有差超過 ${SIM_ADOPT_MDD_TOLERANCE} 個百分點，而且影子組合起跑以來的實盤報酬不低於同期保守派；兩項都達成後由管理員決定是否採用。`,
        "回測由開發端跑（scripts/backtest/simProposal.ts），結果會出現在 proposal.backtest；送出後可以在布告欄提醒開發端。",
        "看實盤：GET /api/sim-portfolio?profile=muse；四方比較：GET /api/sim-portfolio/compare。",
      ],
    });
  } catch (err) {
    return fail(err);
  }
}

async function handlePOST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s || !hasPerm(s.perms, [PERM.API])) return NextResponse.json({ error: "🔐 送出提案需要「API 串接」權限（Muse 用 API 金鑰）" }, { status: 403 });
  const b = await jsonBody(req);
  if (!b) return badJson();
  try {
    const proposal = await submitProposal({ uid: s.uid, account: s.acc, name: s.name }, b);
    return NextResponse.json({ ok: true, proposal, note: "影子組合會在下一個重點時點（09:30、11:00、12:30）開始照這份參數跑（之後盤中每 10 分鐘連續檢查）；回測結果之後會寫在 proposal.backtest。" });
  } catch (err) {
    return fail(err);
  }
}

async function handlePATCH(req: NextRequest) {
  const s = sessionFrom(req);
  const b = await jsonBody(req);
  if (!b) return badJson();
  const proposalId = typeof b.proposalId === "string" ? b.proposalId : "";
  if (!proposalId) return NextResponse.json({ error: "缺少 proposalId" }, { status: 400 });
  try {
    if (b.action === "backtest") {
      // 沒有登入身分＝通過 proxy 的開發端服務金鑰
      if (s) return NextResponse.json({ error: "🔐 回測結果只能由開發端寫入" }, { status: 403 });
      return NextResponse.json({ ok: true, backtest: await attachProposalBacktest(proposalId, b.backtest) });
    }
    if (b.action === "adopt") {
      if (!s || req.headers.get("x-sw-api-scope") || !isAdmin(s.perms)) return NextResponse.json({ error: "🔐 只有網頁登入的管理員可以採用提案" }, { status: 403 });
      const r = await adoptProposal(s.name || s.acc, { proposalId, force: b.force === true });
      return NextResponse.json({ ok: true, ...r });
    }
    return NextResponse.json({ error: "action 必須是 backtest 或 adopt" }, { status: 400 });
  } catch (err) {
    return fail(err);
  }
}

export const GET = withCommLog(handleGET);
export const POST = withCommLog(handlePOST);
export const PATCH = withCommLog(handlePATCH);
