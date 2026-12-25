import { withCommLog } from "@/lib/archive/commLog";
import { NextResponse, type NextRequest } from "next/server";
import {
  RESEARCH_KINDS,
  RESEARCH_MAX_PER_POST,
  ResearchInputError,
  addResearch,
  listResearch,
  parseResearchInput,
  type ResearchKind,
} from "@/lib/agentApi/researchStore";
import { canUseApi } from "@/lib/auth/apiKeys";
import { PERM, hasPerm } from "@/lib/auth/permissions";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";

/**
 * AI 代理寫入的研究資料（市場快照、歷史事件、研究結論），見 lib/agentApi/researchStore.ts。
 * - POST { items: [...] }：要有「API 串接」權限（或管理員）；一次最多 RESEARCH_MAX_PER_POST 筆；只增不刪。
 * - GET ?kind=snapshot|event|finding（必填）&from&to（YYYY-MM-DD）&region&slot&q&limit：有「行情瀏覽」權限即可；服務金鑰也可以。
 */
async function handlePOST(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  if (!canUseApi(s.perms)) return NextResponse.json({ error: "🔐 寫入研究資料需要「API 串接」權限" }, { status: 403 });
  const b = ((await req.json().catch(() => null)) ?? {}) as { items?: unknown };
  const raw = Array.isArray(b.items) ? b.items : [];
  if (!raw.length) return NextResponse.json({ error: "缺少 items（陣列）" }, { status: 400 });
  if (raw.length > RESEARCH_MAX_PER_POST) return NextResponse.json({ error: `一次最多 ${RESEARCH_MAX_PER_POST} 筆，請分批` }, { status: 400 });
  try {
    const inputs = raw.map((x, i) => parseResearchInput(x, i));
    return NextResponse.json(await addResearch(inputs, { account: s.acc, name: s.name }));
  } catch (err) {
    if (err instanceof ResearchInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    return authErrorResponse(err);
  }
}

export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (s && !hasPerm(s.perms, [PERM.NEWS])) return NextResponse.json({ error: "🔐 需要「重大新聞與研究」權限" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  const kind = p.get("kind") ?? "";
  if (!(RESEARCH_KINDS as readonly string[]).includes(kind)) return NextResponse.json({ error: `kind 必須是：${RESEARCH_KINDS.join("、")}` }, { status: 400 });
  const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const to = day(p.get("to")) || today;
  // 預設範圍：歷史事件全部（1950 起）；快照與結論最近 31 天
  const from = day(p.get("from")) || (kind === "event" ? "1950-01-01" : new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10));
  if (from > to) return NextResponse.json({ error: "from 不能晚於 to" }, { status: 400 });
  const limit = Math.min(1000, Math.max(1, Number(p.get("limit")) || 100));
  const items = await listResearch({
    kind: kind as ResearchKind,
    from,
    to,
    region: p.get("region") ?? undefined,
    slot: p.get("slot") ?? undefined,
    q: p.get("q") ?? undefined,
    limit,
  });
  return NextResponse.json({ kind, from, to, count: items.length, items });
}

// 代理與開發者的溝通紀錄（lib/archive/commLog.ts）
export const POST = withCommLog(handlePOST);
