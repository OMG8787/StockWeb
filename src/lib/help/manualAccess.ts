import { PERM, canSeePath, hasPerm, type PermCode } from "@/lib/auth/permissions";
import type { ManualSection } from "./manual";

/**
 * 操作手冊章節依帳號權限顯示（2026-12-25 使用者：「有權限的人才能看到自己可以使用的功能」）。
 * 規則：章節有「相關頁面」連結時，至少要能開其中一頁才顯示；沒有連結的通用章節（名詞、個股頁、常見問題）都顯示。
 * 連結只指到登入即可的頁面、但內容是特定功能的章節，在這裡另外指定權限。
 * 手冊頁（ManualView）與教學助手（helpAnswer）都用這一個函式。
 */
const SECTION_NEED: Record<string, PermCode[]> = {
  api: [PERM.API],
  "linked-accounts": [PERM.STRATEGY_LAB],
  chat: [], // 教學助手人人可用；股票問答的部分在章節裡已寫明需要權限
};

export function canSeeManualSection(section: Pick<ManualSection, "id" | "links">, perms: readonly number[] | null | undefined): boolean {
  if (!perms) return true;
  const need = SECTION_NEED[section.id];
  if (need) return hasPerm(perms, need);
  if (!section.links?.length) return true;
  return section.links.some((l) => canSeePath(perms, l.href.split(/[?#]/)[0]));
}
