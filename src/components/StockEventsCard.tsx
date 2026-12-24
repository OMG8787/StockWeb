import { getStockEvents, type StockEvents } from "@/lib/data/events";
import { exDividendAmountText, SBL_SURGE_PCT } from "@/lib/data/events/risk";

/**
 * 個股頁「事件與風險」區塊（伺服器元件，Suspense 串流不拖住報價）：處置／注意標籤、除權息倒數、
 * 法說會、財報與月營收期限、當沖比、借券賣出。資料與文字都來自 lib/data/events（唯一來源）。
 */
export default async function StockEventsCard({ symbol }: { symbol: string }) {
  const ev = await getStockEvents(symbol).catch(() => null);
  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5" aria-labelledby="stock-events-title">
      <h2 id="stock-events-title" className="mb-2 text-base font-semibold">
        事件與風險
      </h2>
      {ev ? <Body ev={ev} /> : <p className="text-sm text-(--text-muted)">事件資料暫時取不到，請稍後再試。</p>}
    </section>
  );
}

function md(iso: string): string {
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
}

function lots(shares: number): string {
  return `${Math.round(shares / 1000).toLocaleString("zh-TW")} 張`;
}

function Body({ ev }: { ev: StockEvents }) {
  const dangers = ev.warnings.filter((w) => w.level !== "info");
  const hasEvent = Boolean(ev.disposal || ev.attention || ev.exDividend || ev.conference || dangers.length);
  return (
    <div className="space-y-2 text-sm">
      {ev.disposal && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-red-600">
          <p className="font-semibold">⚠ {ev.disposal.label}（{ev.disposal.board === "TWSE" ? "證交所" : "櫃買中心"}公告）</p>
          <p className="mt-0.5 text-(--text-secondary)">
            措施：{ev.disposal.measuresText}。處置原因：{ev.disposal.reason}。處置期間成交受限、價格容易失真，回測與實際成交可能有落差。
          </p>
        </div>
      )}
      {ev.attention && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2">
          <p className="font-semibold text-amber-600">注意股（{md(ev.attention.date)} 公布{ev.attention.count ? `，累計 ${ev.attention.count} 次` : ""}）</p>
          <p className="mt-0.5 break-words text-(--text-secondary)">{ev.attention.reason}</p>
        </div>
      )}
      {dangers
        .filter((w) => w.code !== "disposal" && w.code !== "disposalUpcoming" && w.code !== "attention")
        .map((w) => (
          <p key={w.code} className={`rounded-xl px-3 py-2 ${w.level === "danger" ? "bg-red-500/10 text-red-600" : "bg-amber-500/10 text-amber-700"}`}>
            {w.text}
          </p>
        ))}
      {!hasEvent && <p className="text-(--text-muted)">近期沒有特別事件。</p>}
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
        {ev.exDividend && (
          <Item label="除權息">
            {ev.exDividend.daysUntil === 0 ? "今天" : `${ev.exDividend.daysUntil} 天後（${md(ev.exDividend.date)}）`}
            {ev.exDividend.kind}
            {exDividendAmountText(ev.exDividend)}
          </Item>
        )}
        {ev.conference && (
          <Item label="法說會">
            {md(ev.conference.date)}
            {ev.conference.time ? ` ${ev.conference.time}` : ""}
            {ev.conference.place ? `・${ev.conference.place}` : ""}
          </Item>
        )}
        {ev.financialReportDeadline && <Item label="財報">{ev.financialReportDeadline.label}</Item>}
        <Item label="月營收">{ev.monthlyRevenueDeadline.label}</Item>
        {ev.dayTrade && (
          <Item label="當沖比">
            {ev.dayTrade.ratioPct !== undefined ? (
              <>
                {ev.dayTrade.ratioPct}%（{ev.dayTrade.levelLabel}，{md(ev.dayTrade.date)}）
              </>
            ) : (
              <>當沖 {lots(ev.dayTrade.dayTradeShares)}（{md(ev.dayTrade.date)}，成交量未取得）</>
            )}
            {ev.dayTrade.suspension ? "・暫停先賣後買當沖" : ""}
          </Item>
        )}
        {ev.sbl && (
          <Item label="借券賣出餘額">
            {lots(ev.sbl.balance)}（{md(ev.sbl.date)}，較前日 {ev.sbl.change >= 0 ? "+" : "−"}
            {lots(Math.abs(ev.sbl.change))}
            {ev.sbl.changePct !== undefined && Math.abs(ev.sbl.changePct) >= 0.1 ? `，${ev.sbl.changePct > 0 ? "+" : ""}${ev.sbl.changePct}%` : ""}）
          </Item>
        )}
      </dl>
      <p className="text-xs text-(--text-muted)">
        資料來源：證交所、櫃買中心、公開資訊觀測站公開資料。期限為法定最晚日（遇假日順延）；當沖比 60% 以上為「過熱」（交易所注意股門檻），借券賣出單日增加 {SBL_SURGE_PCT}% 以上且逾 200 張會提醒。
      </p>
    </div>
  );
}

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="shrink-0 text-(--text-muted)">{label}</dt>
      <dd className="min-w-0 break-words tabular-nums">{children}</dd>
    </div>
  );
}
