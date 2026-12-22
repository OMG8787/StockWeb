import { NextResponse, type NextRequest } from "next/server";
import { getSystemSettings } from "@/lib/systemSettings";

/**
 * 系統開關狀態（唯讀）：給自動修改發布的 GitHub Actions（服務金鑰）與 AI 代理查看。
 * 不含更新者姓名；要改開關請系統管理員在帳號設定頁操作（/api/admin/settings）。
 */
export async function GET(_req: NextRequest) {
  const s = await getSystemSettings(0);
  return NextResponse.json({ apiKeysEnabled: s.apiKeysEnabled, autoFixEnabled: s.autoFixEnabled, updatedAt: s.updatedAt });
}
