"use client";

import { useState } from "react";
import type { Explanation } from "@/lib/ai/explain";

const VERDICT_CLS: Record<string, string> = { 支持: "text-(--price-up)", 不支持: "text-(--price-down)" };

/** 個股頁「為什麼這樣判斷」：點開才讀 /api/explain，列出結論、各面向原文與來源、反方理由、歷史表現、出場條件。 */
export default function ExplainCard({ symbol, market }: { symbol: string; market: string }) {
  const [data, setData] = useState<Explanation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    if (data || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/explain/${encodeURIComponent(symbol)}?market=${market}`);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) throw new Error(body?.error ?? "判斷依據暫時讀不到，請稍後再試");
      setData(body as Explanation);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 sm:p-5">
      <details onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && load()}>
        <summary className="cursor-pointer text-base font-semibold">為什麼這樣判斷</summary>
        <div className="mt-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {loading && <p className="text-(--text-muted)">讀取判斷依據中…</p>}
          {error && (
            <p role="alert">
              {error}{" "}
              <button type="button" onClick={load} className="text-(--accent) underline">
                重試
              </button>
            </p>
          )}
          {data && <Body e={data} />}
        </div>
      </details>
    </section>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="font-medium">{title}</h3>
      <div className="mt-1 space-y-1 text-(--text-secondary)">{children}</div>
    </div>
  );
}

function Body({ e }: { e: Explanation }) {
  const { zone, pullbackAdd } = e.levels;
  return (
    <div className="space-y-4">
      <Block title="結論">
        {e.marketPause && <p className="font-medium text-(--text-primary)">{e.marketPause}。下面是個股本身的評等。</p>}
        <p>還沒持有：{e.conclusion}</p>
        <p>已經持有：{e.holding}</p>
        <p>{e.reason}</p>
      </Block>
      <Block title={`各面向（支持 ${e.supportCount}、不支持 ${e.againstCount}）`}>
        <ul className="divide-y divide-(--gridline) border-y border-(--gridline)">
          {e.facets.map((f) => (
            <li key={f.name} className="py-2">
              <span className="text-(--text-primary)">{f.name}</span> <span className={`font-medium ${VERDICT_CLS[f.verdict] ?? ""}`}>{f.verdict}</span>
              <p>{f.detail}</p>
              {f.source && (
                <p className="text-[12px] text-(--text-muted)">
                  來源：{f.source}
                  {f.asOf ? `，資料日期 ${f.asOf}` : ""}
                </p>
              )}
            </li>
          ))}
        </ul>
        <p className="text-[12px] text-(--text-muted)">{e.rule}</p>
      </Block>
      <Block title="反方理由">{e.against.length ? e.against.map((a) => <p key={a}>{a}</p>) : <p>目前沒有不支持的面向，也沒有短線風險提示。</p>}</Block>
      <Block title="買點、出場與改判條件">
        {zone && (
          <p>
            買點 {zone.low}～{zone.high}
            {pullbackAdd != null ? `，拉回到 ${pullbackAdd} 附近可加碼` : ""}
          </p>
        )}
        <p>{e.exitRule}</p>
        <p>改判條件：{e.changeWhen}</p>
      </Block>
      {(e.history.length > 0 || e.similar) && (
        <Block title="同樣的結論過去準不準">
          {e.history.map((h) => (
            <p key={h.days}>{h.text}</p>
          ))}
          {e.similar && <p>{e.similar}</p>}
        </Block>
      )}
      <p className="text-[12px] text-(--text-muted)">{e.note}</p>
    </div>
  );
}
