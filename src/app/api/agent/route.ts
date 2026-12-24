import { NextResponse, type NextRequest } from "next/server";
import { API_GROUPS, AGENT_RULES, catalogVersion, endpointsFor } from "@/lib/agentApi/catalog";
import { getAgentInbox } from "@/lib/agentApi/inbox";
import { NEWS_MAX_PER_POST } from "@/lib/agentApi/newsCheck";
import { API_KEY_SCOPE_LABEL, type ApiKeyScope } from "@/lib/auth/apiKeys";
import { hasPerm, PERM, PERMISSION_LIST } from "@/lib/auth/permissions";
import { sessionFrom } from "@/lib/auth/server";
import { AGENT_ISSUE_ACTIONS, AGENT_ISSUE_CATEGORIES, AGENT_LOG_CATEGORY_LABEL, AGENT_PROPOSER_LABEL } from "@/lib/feedbackStore";
import { SITE_URL } from "@/lib/site";
import { getSystemSettings } from "@/lib/systemSettings";

/**
 * AI 代理的第一站：我是誰、這把金鑰能用哪些 API（allowed／why）、工作規則。
 * 內容來源 lib/agentApi/catalog.ts（與 /help/api、docs/API使用說明.md 同一份）。
 */
export async function GET(req: NextRequest) {
  const s = sessionFrom(req);
  if (!s) return NextResponse.json({ error: "未登入" }, { status: 401 });
  const scopeHeader = req.headers.get("x-sw-api-scope");
  const scope: ApiKeyScope | null = s.sid.startsWith("apikey:") ? (scopeHeader === "read" ? "read" : "rw") : null;
  const usesBoard = !!scope || hasPerm(s.perms, [PERM.API]);
  const [sys, inbox] = await Promise.all([
    getSystemSettings(),
    // 收件匣讀不到不影響這支 API（回 null）
    usesBoard ? getAgentInbox({ role: "agent", uid: s.uid, account: s.acc, name: s.name }).catch(() => null) : null,
  ]);
  return NextResponse.json({
    system: { apiKeysEnabled: sys.apiKeysEnabled, autoFixEnabled: sys.autoFixEnabled },
    me: {
      account: s.acc,
      name: s.name,
      perms: s.perms.map((c) => ({ code: c, label: PERMISSION_LIST.find((p) => p.code === c)?.label ?? String(c) })),
      via: scope ? "api-key" : "browser",
    },
    inbox,
    scope: scope ? { id: scope, label: API_KEY_SCOPE_LABEL[scope] } : null,
    baseUrl: SITE_URL,
    docs: `${SITE_URL}/help/api`,
    catalogVersion: catalogVersion(),
    guide: `${SITE_URL}/api/agent/guide`,
    rules: AGENT_RULES,
    issueCategories: AGENT_ISSUE_CATEGORIES,
    issueLogCategories: AGENT_LOG_CATEGORY_LABEL,
    issueProposers: AGENT_PROPOSER_LABEL,
    issueActions: AGENT_ISSUE_ACTIONS,
    newsMaxPerPost: NEWS_MAX_PER_POST,
    groups: API_GROUPS,
    endpoints: endpointsFor(s.perms, scope),
  });
}
