import { NextResponse, type NextRequest } from "next/server";
import { adminOverview } from "@/lib/auth/accounts";
import { PERMISSION_LIST, PERM_GROUPS, ROUTE_RULES } from "@/lib/auth/permissions";
import { authErrorResponse, sessionFrom } from "@/lib/auth/server";

/**
 * 權限總覽（2026-12-25 使用者：「只有有權限的人可以看到大家權限」）：只有系統管理／最高管理員（proxy 擋 /api/admin，
 * API 金鑰不能呼叫）。回傳每個權限管哪些網址，以及每個帳號有哪些權限。
 */
export async function GET(req: NextRequest) {
  const session = sessionFrom(req);
  if (!session) return NextResponse.json({ error: "未登入" }, { status: 401 });
  try {
    const { users } = await adminOverview(session, 1);
    const permissions = PERMISSION_LIST.map((p) => ({
      ...p,
      paths: ROUTE_RULES.filter((r) => r.need.includes(p.code)).flatMap((r) => r.prefixes),
    }));
    return NextResponse.json({
      groups: PERM_GROUPS,
      permissions,
      users: users.map((u) => ({
        account: u.account,
        name: u.name,
        isActive: u.isActive,
        perms: u.perms,
        labels: PERMISSION_LIST.filter((p) => u.perms.includes(p.code)).map((p) => p.label),
      })),
    });
  } catch (err) {
    return authErrorResponse(err);
  }
}
