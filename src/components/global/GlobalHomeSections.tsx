import Link from "next/link";
import { getFundFlow } from "@/lib/global";
import { getGlobalMarkets, type GlobalItem } from "@/lib/global/markets";
import { pctTextClass } from "@/components/market/marketFormat";

/** 首頁用的兩個伺服器區塊：資金往哪裡走（結論）、各國股市與其他市場（精簡數字）。抓不到就不顯示，不擋首頁。 */

export async function FundFlowSection() {
  const f = await getFundFlow().catch(() => null);
  if (!f) return null;
  return (
    <section className="mt-4 rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5" aria-labelledby="fund-flow-title">
      <h2 id="fund-flow-title" className="text-lg font-bold">資金往哪裡走</h2>
      <p className="mt-1 text-base font-semibold">
        <span className="mr-2 rounded-full bg-(--candy-lemon-soft) px-2.5 py-0.5 text-sm">{f.stance}</span>
        {f.headline}
      </p>
      <p className="mt-2 text-sm"><b>怎麼做：</b>{f.position}。</p>
      {f.directions.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {f.directions.map((d) => <li key={d.text}><b>{d.kind}</b>｜{d.text}</li>)}
        </ul>
      )}
      <details className="mt-2 text-[13px]">
        <summary className="cursor-pointer text-(--accent)">看理由與風險</summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div>
            <p className="font-semibold">理由</p>
            <ul className="list-disc pl-5 text-(--text-secondary)">{f.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
          <div>
            <p className="font-semibold">風險</p>
            <ul className="list-disc pl-5 text-(--text-secondary)">{f.risks.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        </div>
      </details>
      <p className="mt-2 text-xs text-(--text-muted)">{f.note}</p>
    </section>
  );
}

const EQUITY_KEYS = ["n225", "ks11", "hsi", "sse", "dji", "spx", "ixic", "sox", "ftse", "dax", "sensex", "asx"];
const OTHER_KEYS = ["gold", "brent", "btc", "us10y", "dxy", "usdtwd", "vix", "copper"];

export async function GlobalStripSection() {
  const g = await getGlobalMarkets().catch(() => null);
  if (!g || g.items.length === 0) return null;
  const by = new Map(g.items.map((i) => [i.key, i]));
  const pick = (keys: string[]) => keys.map((k) => by.get(k)).filter((i): i is GlobalItem => !!i);
  return (
    <section className="mt-4 rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5" aria-labelledby="global-strip-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="global-strip-title" className="text-lg font-bold">全球市場</h2>
        <Link href="/global" className="text-sm text-(--accent) hover:underline">看走勢、總經與連動判斷 →</Link>
      </div>
      <Grid title="各國股市" items={pick(EQUITY_KEYS)} />
      <Grid title="原物料、匯率與其他" items={pick(OTHER_KEYS)} />
      <p className="mt-3 text-xs text-(--text-muted)">資料來源 Yahoo Finance，約延遲 15 分鐘；標「收」是已收盤，數字是最近一個交易日。</p>
    </section>
  );
}

function Grid({ title, items }: { title: string; items: GlobalItem[] }) {
  if (!items.length) return null;
  return (
    <>
      <h3 className="mt-3 text-[13px] font-semibold text-(--text-secondary)">{title}</h3>
      <ul className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-3 lg:grid-cols-4">
        {items.map((i) => (
          <li key={i.key} className="flex items-baseline justify-between gap-2 border-b border-(--gridline) pb-1" title={[i.contract ? `${i.contract.label}（${i.contract.symbol.split(".")[0]}）` : "", i.twImpact ? `對台股：${i.twImpact.tone}，${i.twImpact.text}` : ""].filter(Boolean).join("；") || undefined}>
            <span className="min-w-0 truncate">
              {i.name}
              {i.status === "已收盤" && <span className="ml-1 text-[11px] text-(--text-muted)">收</span>}
            </span>
            <span className={`shrink-0 tabular-nums ${pctTextClass(i.change)}`}>
              {i.change == null ? "—" : `${i.change > 0 ? "+" : ""}${i.change.toFixed(2)}${i.isRate ? "點" : "%"}`}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
