import { NextResponse, type NextRequest } from "next/server";
import { API_GUIDE } from "@/lib/agentApi/apiGuide";
import { API_CHANGELOG, API_GROUPS, AGENT_RULES, catalogVersion, changesSince, endpointsFor } from "@/lib/agentApi/catalog";
import { type ApiKeyScope } from "@/lib/auth/apiKeys";
import { sessionFrom } from "@/lib/auth/server";
import { AGENT_ISSUE_ACTIONS, AGENT_ISSUE_CATEGORIES, AGENT_LOG_CATEGORY_LABEL, AGENT_PROPOSER_LABEL } from "@/lib/feedbackStore";
import { SITE_URL } from "@/lib/site";

/**
 * 一支 API 拿到全部用法（2026-12-23 使用者要求：之後改 API 補說明，AI 代理自己打來看就知道有沒有新功能）。
 * 內容全部讀 catalog.ts（API 一覽、更新紀錄、版本號）與 apiGuide.ts（使用說明章節），跟 /help/api、docs 同一份。
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  const p = req.nextUrl.searchParams;
  const since = p.get("since") ?? "";
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) return NextResponse.json({ error: "since 格式是 YYYY-MM-DD" }, { status: 400 });
  const scopeHeader = req.headers.get("x-sw-api-scope");
  const scope: ApiKeyScope | null = s.sid.startsWith("apikey:") ? (scopeHeader === "read" ? "read" : "rw") : null;
  const all = endpointsFor(s.perms, scope);
  return NextResponse.json({
    catalogVersion: catalogVersion(),
    updatedAt: API_CHANGELOG[0]?.date ?? null,
    changes: changesSince(since || undefined),
    baseUrl: SITE_URL,
    docs: `${SITE_URL}/help/api`,
    auth: "Authorization: Bearer <API 金鑰>（swk_ 開頭）",
    guide: API_GUIDE,
    rules: AGENT_RULES,
    issueCategories: AGENT_ISSUE_CATEGORIES,
    issueLogCategories: AGENT_LOG_CATEGORY_LABEL,
    issueProposers: AGENT_PROPOSER_LABEL,
    issueActions: AGENT_ISSUE_ACTIONS,
    groups: API_GROUPS,
    endpoints: p.get("allowedOnly") === "1" ? all.filter((e) => e.allowed) : all,
  });
}
