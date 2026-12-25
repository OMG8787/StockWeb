import { PERM, PERMISSION_LIST, hasPerm, type PermCode } from "@/lib/auth/permissions";

/**
 * AI 問答依提問帳號的權限決定附哪些參考資料（2026-12-25 使用者：「AI 也要依權限限制，根據該帳號權限決定API權限」）。
 * 唯一來源：每一類參考資料對應網站上的哪個功能權限，跟那個功能的頁面／API（permissions.ts ROUTE_RULES）同一個權限代碼，
 * 所以「網站上看不到的資料，AI 也不會講」。perms 不給（評測、排程腳本）＝不限制。
 */
export const AI_DATA_PERMS = {
  /** 個股資料、本站評等、排行、技術／概念篩選、大盤指數 */
  market: PERM.MARKET,
  /** 美國總經、數據變化 → 產業推估 */
  global: PERM.GLOBAL,
  /** 多個類股比較（類股強弱） */
  marketHeat: PERM.MARKET_HEAT,
  /** 新聞、重大事件 */
  news: PERM.NEWS,
  /** 今日建議名單 */
  action: PERM.ACTION,
} as const satisfies Record<string, PermCode>;

export type AiDataKind = keyof typeof AI_DATA_PERMS;
export type AiDataAccess = Record<AiDataKind, boolean> & { deniedNote: string };

export function aiDataAccess(perms?: readonly number[]): AiDataAccess {
  const entries = Object.entries(AI_DATA_PERMS) as Array<[AiDataKind, PermCode]>;
  const flags = Object.fromEntries(entries.map(([k, code]) => [k, !perms || hasPerm(perms, [code])])) as Record<AiDataKind, boolean>;
  const denied = entries.filter(([k]) => !flags[k]).map(([, code]) => PERMISSION_LIST.find((p) => p.code === code)?.label ?? String(code));
  const deniedNote = denied.length
    ? `【這個帳號沒有的權限】${[...new Set(denied)].map((l) => `「${l}」`).join("、")}：相關資料沒有提供給你。` +
      "使用者問到這些內容時，照實說明「你的帳號沒有這項功能的權限，需要請管理員開通」，不可自己推測或編造這些資料，也不要提到其他帳號看得到什麼。"
    : "";
  return { ...flags, deniedNote };
}
