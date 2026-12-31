/**
 * 導覽列項目（純資料）。2026-10-08 使用者要求：滑鼠移到某一列，就能看到它底下的功能頁面（例如「模擬倉」）。
 * children＝這個項目底下的頁面；沒有 children 的項目就是單純的連結。
 * 桌機：滑鼠移上去（或鍵盤 Tab 到）展開選單；手機：目前所在群組的子頁面會多一排顯示在導覽列下面。
 * 每個項目／子頁面都依帳號權限過濾（canSeePath）。
 */

export interface NavChild {
  href: string;
  label: string;
  /** 一句話說明這頁做什麼（選單裡顯示） */
  desc: string;
}

export interface NavItem {
  href: string;
  label: string;
  children?: NavChild[];
  /** 這些路徑底下的頁面也算「目前在這個項目」（預設只有 href 本身、子頁面與其子路徑） */
  alsoActive?: string[];
}

export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "首頁" },
  {
    href: "/action",
    label: "今日建議",
    children: [
      { href: "/action", label: "今日建議", desc: "本站每天挑出的建議買進名單與操作時段" },
      { href: "/overview", label: "🧭 推薦總覽", desc: "一次看 AI 建議、技術訊號共振、提醒訊號與 AI 持股" },
      { href: "/review", label: "📈 推薦回顧", desc: "每次推薦的買點與價格，照建議操作賺多少" },
      { href: "/rec-portfolio", label: "🧪 AI模擬優化倉", desc: "AI 每次推薦都買一張、照出場規則賣，長期檢查推薦對不對" },
      { href: "/scoreboard", label: "成績看板", desc: "歷史評等的實際表現與勝率" },
    ],
  },
  {
    href: "/highlights",
    label: "每日焦點",
    children: [
      { href: "/highlights", label: "🔥 每日焦點", desc: "漲跌幅榜、成交量榜、技術訊號共振股" },
      { href: "/market", label: "🗺 市場熱度", desc: "類股熱力圖、類股輪動 RRG、三大法人買賣超排行" },
      { href: "/global", label: "🌏 全球市場", desc: "各國股市、原物料、加密貨幣、匯率、總經與連動判斷" },
      { href: "/calendar", label: "📅 事件行事曆", desc: "除權息、法說會、財報期限、處置／注意股" },
    ],
  },
  { href: "/portfolio", label: "AI 模擬組合" },
  {
    href: "/sim",
    label: "模擬倉",
    alsoActive: ["/strategies", "/indicators"],
    children: [
      { href: "/sim", label: "📈 模擬倉", desc: "用虛擬資金依策略自動買賣，或手動下單" },
      { href: "/sim/accounts", label: "🔗 合併比較", desc: "把已連結帳號的模擬倉放在一起比績效與持股" },
      { href: "/strategies", label: "🧠 策略庫", desc: "建立買賣規則與股票篩選" },
      { href: "/strategies/compare", label: "📊 策略疊圖", desc: "1～10 檔股票疊多個策略看訊號" },
      { href: "/strategies/backtest", label: "⏪ 策略回測", desc: "用策略回頭跑過去 1～3 年，看照做會不會賺" },
      { href: "/strategies/smart", label: "🧠 智能清單", desc: "依策略每天掃描全市場、自動累積候選股" },
      { href: "/strategies/alerts", label: "🔔 即時提醒", desc: "追蹤名單、定時鬧鐘、買點通知" },
      { href: "/indicators", label: "📐 參考指標", desc: "建立可調參數的判斷條件" },
    ],
  },
  {
    href: "/news",
    label: "重大新聞",
    alsoActive: ["/research"],
    children: [
      { href: "/news", label: "📰 重大新聞", desc: "系統自動抓的新聞與 AI 代理寫入的新聞" },
      { href: "/research", label: "🔬 研究資料", desc: "AI 代理每天 8 次的市場快照、歷史事件與研究結論" },
    ],
  },
  { href: "/search", label: "搜尋 / 篩選" },
];

/** 目前路徑屬於哪個導覽項目（最長前綴優先；首頁只在完全等於 / 時算） */
export function activeNavHref(pathname: string, items: NavItem[]): string | null {
  let best: { href: string; len: number } | null = null;
  for (const item of items) {
    const prefixes = [item.href, ...(item.alsoActive ?? []), ...(item.children?.map((c) => c.href) ?? [])];
    for (const p of prefixes) {
      const hit = p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(p + "/");
      if (hit && (!best || p.length > best.len)) best = { href: item.href, len: p.length };
    }
  }
  return best?.href ?? null;
}
