/**
 * 帳號權限的唯一來源：權限代碼、角色範本、投資策略、以及「哪個網址需要哪個權限」。
 * proxy（擋請求）、導覽列（隱藏選單）、管理頁（勾選表格）、API 都只讀這一份，
 * 新增功能時只要在這裡加一行，三邊就會一起生效。
 *
 * 設計沿用 FonegleWeb：權限以「功能模組」授權，13 最高管理員不受限制。
 * 這個檔案會被 proxy 載入，不能 import 任何 Node 專用模組。
 */

export const PERM = {
  SUPER_ADMIN: 13,
  ADMIN: 3,
  /** 基本行情：首頁大盤與排行、個股頁、搜尋篩選（2026-12-25 起不再包含下面拆出去的頁面） */
  MARKET: 30,
  AI_CHAT: 31,
  ACTION: 32,
  SIM_PORTFOLIO: 33,
  SCOREBOARD: 34,
  /** 模擬倉（2026-12-25 起策略庫、回測、智能清單、即時提醒另外拆出） */
  STRATEGY_LAB: 36,
  /** 用 API 金鑰串接（Muse 等 AI 代理、排程程式）：產生金鑰、寫入新聞 */
  API: 37,
  // 35（關注清單同步）2026-10-07 取消：關注清單與庫存一律綁定帳號，試算表裡殘留的 35 會被 parsePerms 忽略
  // 2026-12-25 使用者要求「有權限的人才能看到自己可以使用的功能……我之後就可以讓別人看不到相關功能」：
  // 依導覽列的每個頁面拆成獨立權限（舊的 30／32／36 會自動展開成拆分後的全部，見 LEGACY_EXPAND）。
  HIGHLIGHTS: 40,
  MARKET_HEAT: 41,
  GLOBAL: 42,
  CALENDAR: 43,
  NEWS: 44,
  REVIEW: 45,
  OVERVIEW: 46,
  STRATEGY_LIB: 47,
  BACKTEST: 48,
  SMART_LIST: 49,
  ALERTS: 50,
  /** 投信動向：每日投信買賣超／連買連賣、投信基金月前十大持股（2026-12-27 新增，獨立一項讓管理員可單獨開關） */
  TRUST_FLOW: 51,
} as const;

export type PermCode = (typeof PERM)[keyof typeof PERM];

export const PERM_GROUPS = ["管理", "行情與市場", "AI 與建議", "模擬倉與策略", "串接"] as const;
export type PermGroup = (typeof PERM_GROUPS)[number];

export const PERMISSION_LIST: Array<{ code: PermCode; label: string; detail: string; group: PermGroup }> = [
  { code: PERM.SUPER_ADMIN, label: "最高管理員", detail: "全部功能；只有最高管理員能授予或移除此權限", group: "管理" },
  { code: PERM.ADMIN, label: "系統管理", detail: "帳號與權限（看得到所有人的權限）、登入狀態與紀錄", group: "管理" },
  { code: PERM.MARKET, label: "基本行情", detail: "首頁大盤與排行、個股頁、搜尋篩選", group: "行情與市場" },
  { code: PERM.HIGHLIGHTS, label: "每日焦點", detail: "漲跌幅榜、成交量榜、技術訊號共振股", group: "行情與市場" },
  { code: PERM.MARKET_HEAT, label: "市場熱度", detail: "類股熱力圖、類股輪動、法人排行、資金流向", group: "行情與市場" },
  { code: PERM.TRUST_FLOW, label: "投信動向", detail: "每日投信買賣超與連買連賣、各投信基金月前十大持股與增減、個股被哪幾家投信持有", group: "行情與市場" },
  { code: PERM.GLOBAL, label: "全球市場", detail: "各國股市、原物料、總經、連動判斷、產業推估", group: "行情與市場" },
  { code: PERM.CALENDAR, label: "事件行事曆", detail: "除權息、法說會、財報期限、處置／注意股", group: "行情與市場" },
  { code: PERM.NEWS, label: "重大新聞與研究", detail: "重大新聞、研究資料", group: "行情與市場" },
  { code: PERM.AI_CHAT, label: "AI 問答", detail: "右下角 AI 問答、個股 AI 分析、回報", group: "AI 與建議" },
  { code: PERM.ACTION, label: "今日建議", detail: "今日建議／明日操作、每日快報", group: "AI 與建議" },
  { code: PERM.OVERVIEW, label: "推薦總覽", detail: "一次看 AI 建議、訊號共振、提醒與 AI 持股", group: "AI 與建議" },
  { code: PERM.REVIEW, label: "推薦回顧", detail: "每次推薦的買點與照做報酬、AI模擬優化倉", group: "AI 與建議" },
  { code: PERM.SCOREBOARD, label: "評等看板", detail: "評等紀錄、勝率統計、學習紀錄", group: "AI 與建議" },
  { code: PERM.SIM_PORTFOLIO, label: "AI 模擬組合", detail: "AI 模擬投資組合", group: "AI 與建議" },
  { code: PERM.STRATEGY_LAB, label: "模擬倉", detail: "自己的模擬倉、合併比較", group: "模擬倉與策略" },
  { code: PERM.STRATEGY_LIB, label: "策略庫", detail: "建立策略與參考指標、策略疊圖", group: "模擬倉與策略" },
  { code: PERM.BACKTEST, label: "策略回測", detail: "用策略回頭跑過去 1～3 年", group: "模擬倉與策略" },
  { code: PERM.SMART_LIST, label: "智能清單", detail: "依策略每天掃描全市場", group: "模擬倉與策略" },
  { code: PERM.ALERTS, label: "即時提醒", detail: "追蹤名單、伺服器警示、買點通知", group: "模擬倉與策略" },
  { code: PERM.API, label: "API 串接", detail: "產生 API 金鑰給 AI 代理（例如 Muse）或排程程式使用、寫入新聞；金鑰的權限＝這個帳號的其他權限", group: "串接" },
];

/**
 * 2026-12-25 拆分前存的權限字串（沒有 PERM_FORMAT_TAG）要展開：舊的「行情瀏覽」「今日建議」「模擬倉與策略」
 * 原本就包含這些頁面，展開後每個人能用的功能跟拆分前完全一樣；管理員之後存檔就變成新格式、可以逐項取消。
 */
export const LEGACY_EXPAND: Partial<Record<PermCode, PermCode[]>> = {
  [PERM.MARKET]: [PERM.HIGHLIGHTS, PERM.MARKET_HEAT, PERM.GLOBAL, PERM.CALENDAR, PERM.NEWS],
  [PERM.ACTION]: [PERM.REVIEW, PERM.OVERVIEW],
  [PERM.STRATEGY_LAB]: [PERM.STRATEGY_LIB, PERM.BACKTEST, PERM.SMART_LIST, PERM.ALERTS],
};
/** 新格式權限字串的開頭標記（formatPerms 寫入；parsePerms 看到才不展開舊權限） */
export const PERM_FORMAT_TAG = "v2";

const MARKET_ALL: PermCode[] = [PERM.MARKET, PERM.HIGHLIGHTS, PERM.MARKET_HEAT, PERM.TRUST_FLOW, PERM.GLOBAL, PERM.CALENDAR, PERM.NEWS];
const LAB_ALL: PermCode[] = [PERM.STRATEGY_LAB, PERM.STRATEGY_LIB, PERM.BACKTEST, PERM.SMART_LIST, PERM.ALERTS];

export const ROLE_TEMPLATES: Array<{ id: string; label: string; perms: PermCode[] }> = [
  { id: "admin", label: "管理員", perms: [PERM.ADMIN, ...MARKET_ALL, PERM.AI_CHAT, PERM.ACTION, PERM.OVERVIEW, PERM.REVIEW, PERM.SIM_PORTFOLIO, PERM.SCOREBOARD, ...LAB_ALL] },
  { id: "advanced", label: "進階使用者", perms: [...MARKET_ALL, PERM.AI_CHAT, PERM.ACTION, PERM.OVERVIEW, PERM.REVIEW, PERM.SIM_PORTFOLIO, PERM.SCOREBOARD, ...LAB_ALL] },
  { id: "basic", label: "一般使用者", perms: [...MARKET_ALL, PERM.AI_CHAT, ...LAB_ALL] },
  { id: "viewer", label: "只看行情", perms: [PERM.MARKET] },
];

/** 投資策略（每個帳號一個）。目前只記錄與顯示，尚未影響 AI 建議內容。 */
export const STRATEGIES: Array<{ id: string; label: string }> = [
  { id: "default", label: "本站綜合評等（預設）" },
  { id: "conservative", label: "保守穩健" },
  { id: "aggressive", label: "積極成長" },
  { id: "swing", label: "短線波段" },
  { id: "long", label: "長線存股" },
];

export const DEFAULT_STRATEGY = "default";

export function strategyLabel(id: string): string {
  return STRATEGIES.find((s) => s.id === id)?.label ?? STRATEGIES[0].label;
}

const KNOWN_CODES = new Set<number>(PERMISSION_LIST.map((p) => p.code));

/**
 * 資料庫存的權限字串 → 權限代碼；未知代碼直接丟掉。
 * 沒有 PERM_FORMAT_TAG 的舊字串（2026-12-25 拆分前）照 LEGACY_EXPAND 展開；陣列（畫面送來、cookie 裡的）一律照原樣。
 */
export function parsePerms(raw: string | number[] | undefined | null): PermCode[] {
  const legacy = !Array.isArray(raw) && !String(raw ?? "").split(/[,|\s]+/).includes(PERM_FORMAT_TAG);
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,|\s]+/);
  const out = new Set<PermCode>();
  for (const v of list) {
    const n = Number(v);
    if (!KNOWN_CODES.has(n)) continue;
    out.add(n as PermCode);
    if (legacy) for (const c of LEGACY_EXPAND[n as PermCode] ?? []) out.add(c);
  }
  return [...out].sort((a, b) => a - b);
}

/** 管理員送來的權限（畫面勾選）：照勾的算，不展開舊權限。 */
export function parsePermsInput(raw: unknown): PermCode[] {
  return parsePerms(Array.isArray(raw) ? raw.map(Number) : []);
}

/** 寫回資料庫的格式：`v2,30,31`（開頭標記代表已是拆分後的格式） */
export function formatPerms(perms: readonly number[]): string {
  return [PERM_FORMAT_TAG, ...parsePerms([...perms])].join(",");
}

/** 擁有 need 裡任一個權限即可；need 空陣列＝登入即可；13 不受限制。 */
export function hasPerm(perms: readonly number[], need: readonly number[]): boolean {
  if (perms.includes(PERM.SUPER_ADMIN)) return true;
  if (need.length === 0) return true;
  return need.some((n) => perms.includes(n));
}

export function isAdmin(perms: readonly number[]): boolean {
  return hasPerm(perms, [PERM.ADMIN]);
}

/** 不需要登入的路徑（登入頁、登入／申請帳號／忘記密碼 API、排程） */
const PUBLIC_PREFIXES = ["/login", "/api/auth/login", "/api/auth/setup", "/api/auth/register", "/api/auth/forgot", "/api/cron/"];

/** 登入後即可使用、不需要任何功能權限的路徑（帳號設定、登出、改密碼、自己的關注清單與庫存；
 *  /api/agent＝AI 代理 API 目錄、問題回報看板、新聞，各自在 route 裡再檢查權限；/api/ops＝本機腳本用服務金鑰） */
const ANY_USER_PREFIXES = ["/account", "/api/auth/", "/api/watchlist", "/help", "/api/help-ask", "/api/agent", "/api/ops"];

/**
 * 網址 → 需要的權限（擁有其中任一個即可）。依序比對，第一個符合的生效。
 * 頁面與它用到的 API 寫在同一行，避免頁面開了、API 卻被擋。
 * **都不符合＝只有最高管理員能用**（2026-12-25 起：新增頁面或 API 忘了登記會被擋，permissionRoutes.test 會列出沒登記的路徑），
 * 不再預設給「行情瀏覽」，避免新功能沒設權限就被所有人看到。
 */
const LAB_SHARED: PermCode[] = [PERM.STRATEGY_LAB, PERM.STRATEGY_LIB, PERM.BACKTEST, PERM.SMART_LIST, PERM.ALERTS];
export const ROUTE_RULES: Array<{ prefixes: string[]; need: PermCode[] }> = [
  { prefixes: ["/admin", "/api/admin"], need: [PERM.ADMIN] },
  { prefixes: ["/review", "/rec-portfolio", "/api/rec-ledger"], need: [PERM.REVIEW] },
  { prefixes: ["/overview"], need: [PERM.OVERVIEW] },
  { prefixes: ["/action", "/api/action-brief", "/api/action-list-log", "/api/daily-brief", "/api/brief-archive"], need: [PERM.ACTION] },
  { prefixes: ["/portfolio", "/api/sim-portfolio"], need: [PERM.SIM_PORTFOLIO] },
  { prefixes: ["/scoreboard", "/api/rating-log", "/api/learning"], need: [PERM.SCOREBOARD] },
  { prefixes: ["/highlights"], need: [PERM.HIGHLIGHTS] },
  { prefixes: ["/api/momentum"], need: [PERM.HIGHLIGHTS, PERM.OVERVIEW] },
  // 投信動向要放在 /api/market 前面（同一個前綴底下，但是獨立權限）
  { prefixes: ["/api/market/investment-trust", "/api/market/trust-holdings"], need: [PERM.TRUST_FLOW] },
  { prefixes: ["/market", "/api/market"], need: [PERM.MARKET_HEAT] },
  { prefixes: ["/global", "/api/global"], need: [PERM.GLOBAL] },
  { prefixes: ["/calendar", "/api/events/calendar"], need: [PERM.CALENDAR] },
  { prefixes: ["/news", "/research", "/api/news-feed"], need: [PERM.NEWS] },
  { prefixes: ["/strategies/backtest", "/api/strategy/backtest"], need: [PERM.BACKTEST] },
  { prefixes: ["/strategies/smart", "/api/strategy/smart-list"], need: [PERM.SMART_LIST] },
  { prefixes: ["/strategies/alerts", "/api/strategy/alerts/"], need: [PERM.ALERTS] },
  // 提醒設定本體（GET／POST /api/strategy/alerts）：智能清單的設定存在同一份，所以兩個權限都能讀寫；底下的檢查、伺服器警示只限即時提醒
  { prefixes: ["/api/strategy/alerts"], need: [PERM.ALERTS, PERM.SMART_LIST] },
  { prefixes: ["/strategies", "/indicators", "/api/strategy/compare"], need: [PERM.STRATEGY_LIB] },
  { prefixes: ["/sim", "/api/strategy/sims", "/api/strategy/accounts"], need: [PERM.STRATEGY_LAB] },
  // 策略、指標、範本、選股來源、五檔：模擬倉、策略庫、回測、智能清單、提醒都會用到
  { prefixes: ["/api/strategy/strategies", "/api/strategy/indicators", "/api/strategy/catalog", "/api/strategy/templates", "/api/strategy/screen", "/api/strategy/orderbook"], need: LAB_SHARED },
  // 刻意列出 /api/ask-feedback（AI 回答回饋與網站回報）
  { prefixes: ["/api/ask", "/api/ask-feedback"], need: [PERM.AI_CHAT] },
  {
    prefixes: [
      "/", "/stock", "/search",
      "/api/chart", "/api/chips-ratios", "/api/etf-premium", "/api/events/flags", "/api/events/stock", "/api/explain",
      "/api/indicators/market", "/api/indicators/stock", "/api/indices", "/api/quote", "/api/quotes", "/api/search",
      "/api/sectors", "/api/symbol-lookup", "/api/taifex-futures", "/api/valuation", "/api/watchlist/advice",
    ],
    need: [PERM.MARKET],
  },
];

/** 沒登記的路徑：只有最高管理員能用 */
export const UNLISTED_NEED: PermCode[] = [PERM.SUPER_ADMIN];

function matches(pathname: string, prefix: string): boolean {
  if (prefix === "/") return pathname === "/"; // 首頁只比完全相同（要放在「結尾是 /」之前，否則會吃掉所有路徑）
  if (prefix.endsWith("/")) return pathname.startsWith(prefix);
  return pathname === prefix || pathname.startsWith(prefix + "/") || pathname.startsWith(prefix + "?");
}

export type RouteAccess = { kind: "public" } | { kind: "user"; need: PermCode[] };

export function routeAccess(pathname: string): RouteAccess {
  if (PUBLIC_PREFIXES.some((p) => matches(pathname, p))) return { kind: "public" };
  // 功能規則先比：/api/watchlist/advice（本站評等）在登入即可的 /api/watchlist 底下，但要「基本行情」
  for (const rule of ROUTE_RULES) {
    if (rule.prefixes.some((p) => matches(pathname, p))) return { kind: "user", need: rule.need };
  }
  if (ANY_USER_PREFIXES.some((p) => matches(pathname, p))) return { kind: "user", need: [] };
  return { kind: "user", need: UNLISTED_NEED };
}

/** 導覽列項目與需要的權限（SiteHeader 用；網址的實際擋法以 routeAccess 為準）。 */
export function canSeePath(perms: readonly number[], pathname: string): boolean {
  const access = routeAccess(pathname);
  return access.kind === "public" || hasPerm(perms, access.need);
}
