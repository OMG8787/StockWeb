import { ETF_PREMIUM_NOTE, classifyEtfPremium, etfPremiumMessage, getEtfPremium } from "@/lib/data/etfPremium";

/** ETF 個股頁「估計淨值與折溢價」（伺服器元件）。溢價達門檻紅色警示、折價達門檻提示；資料與門檻都來自 lib/data/etfPremium。 */
export default async function EtfPremiumCard({ symbol }: { symbol: string }) {
  const p = await getEtfPremium(symbol).catch(() => null);
  const level = classifyEtfPremium(p?.premiumPct);
  const msg = etfPremiumMessage(p?.premiumPct);
  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5" aria-labelledby="etf-premium-title">
      <h2 id="etf-premium-title" className="mb-2 text-base font-semibold">
        估計淨值與折溢價
      </h2>
      {!p ? (
        <p className="text-sm text-(--text-muted)">這檔 ETF 目前沒有估計淨值資料（可能剛上市、尚未開盤或資料來源暫時取不到）。</p>
      ) : (
        <div className="space-y-2 text-sm">
          {msg && (
            <p className={`rounded-xl border px-3 py-2 font-medium ${level === "premium" ? "border-red-500/40 bg-red-500/10 text-red-600" : "border-amber-500/40 bg-amber-500/10 text-amber-700"}`}>
              {level === "premium" ? "⚠ " : "ℹ "}
              {msg}
            </p>
          )}
          <dl className="grid grid-cols-3 gap-2 text-center">
            <Cell label="成交價" value={p.price.toFixed(2)} />
            <Cell label="估計淨值" value={p.nav.toFixed(2)} />
            <Cell label="折溢價" value={`${p.premiumPct > 0 ? "+" : ""}${p.premiumPct.toFixed(2)}%`} />
          </dl>
          <p className="text-xs text-(--text-muted)">估計時間 {p.asOf}（台北時間）。{ETF_PREMIUM_NOTE}</p>
        </div>
      )}
    </section>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-(--page-plane) px-2 py-2">
      <dt className="text-xs text-(--text-muted)">{label}</dt>
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
