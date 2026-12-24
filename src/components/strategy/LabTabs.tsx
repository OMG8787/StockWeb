import Link from "next/link";

/** 模擬倉／策略庫／參考指標三頁共用的切換列 */
const TABS = [
  { href: "/sim", label: "📈 模擬倉" },
  { href: "/sim/accounts", label: "🔗 合併比較" },
  { href: "/strategies", label: "🧠 策略庫" },
  { href: "/strategies/compare", label: "📊 策略疊圖" },
  { href: "/strategies/backtest", label: "⏪ 策略回測" },
  { href: "/strategies/smart", label: "🧠 智能清單" },
  { href: "/strategies/alerts", label: "🔔 即時提醒" },
  { href: "/indicators", label: "📐 參考指標" },
];

export default function LabTabs({ active, intro }: { active: string; intro: string }) {
  return (
    <div className="space-y-2">
      {/* 手機：頁首導覽已經有同一排子分頁（全站檢查：兩排重複），這排只在平板以上顯示 */}
      <div data-no-gloss className="hidden gap-1 overflow-x-auto border-b border-(--gridline) sm:flex">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            prefetch={false}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm ${active === t.href ? "border-(--accent) font-semibold" : "border-transparent text-(--text-secondary)"}`}
          >
            {t.label}
          </Link>
        ))}
      </div>
      <p className="text-sm text-(--text-muted)">{intro}</p>
    </div>
  );
}
