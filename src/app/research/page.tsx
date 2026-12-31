import Link from "next/link";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { RESEARCH_KINDS, RESEARCH_KIND_LABEL, RESEARCH_SLOTS, listResearch, type ResearchKind } from "@/lib/agentApi/researchStore";

export const dynamic = "force-dynamic";
export const metadata = { title: "研究資料｜AI投資雷達" };

const IMPACT_LABEL: Record<string, string> = { positive: "🟢 利多", negative: "🔴 利空", neutral: "⚪ 中性", mixed: "🟡 多空交錯" };

/** 查詢範圍：歷史事件全部期間，其餘最近 31 天（台北日期）。 */
function researchRange(kind: ResearchKind): { today: string; from: string } {
  const now = new Date();
  return { today: taipeiDayKey(now), from: kind === "event" ? "1950-01-01" : taipeiDayKey(new Date(now.getTime() - 30 * 86_400_000)) };
}

/** 🔬 研究資料：AI 代理（Muse）寫入的市場快照（每天 8 次）、歷史事件、研究結論（lib/agentApi/researchStore.ts）。 */
export default async function ResearchPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const kind: ResearchKind = (RESEARCH_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as ResearchKind) : "snapshot";
  const { today, from } = researchRange(kind);
  const items = await listResearch({ kind, from, to: today, q: sp.q || undefined, slot: sp.slot || undefined, limit: 300 }).catch(() => []);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-xl font-semibold">🔬 研究資料</h1>
      <p className="text-sm text-(--text-muted)">AI 代理（Muse）寫入的資料：每天 8 次（{RESEARCH_SLOTS.join("、")}）的市場快照、1990 年起的歷史事件，以及它自己跑的分析與回測結論。內容由 AI 代理整理，重要數字請對照原始來源。</p>
      <nav className="flex flex-wrap gap-2 text-sm">
        {RESEARCH_KINDS.map((k) => (
          <Link key={k} href={`/research?kind=${k}`} className={`rounded-md border px-3 py-1.5 ${k === kind ? "border-(--accent) font-semibold" : "border-(--gridline)"}`}>
            {RESEARCH_KIND_LABEL[k]}
          </Link>
        ))}
      </nav>
      <form className="flex flex-wrap gap-2 text-sm" action="/research">
        <input type="hidden" name="kind" value={kind} />
        <input name="q" defaultValue={sp.q ?? ""} placeholder="關鍵字（例如 原油、升息、台積電）" className="min-w-0 flex-1 basis-full rounded-md border border-(--gridline) bg-(--surface-2) px-3 py-1.5 sm:basis-auto" />
        {kind === "snapshot" && (
          <select name="slot" defaultValue={sp.slot ?? ""} className="rounded-md border border-(--gridline) bg-(--surface-2) px-2 py-1.5">
            <option value="">全部時點</option>
            {RESEARCH_SLOTS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        )}
        <button type="submit" className="rounded-md bg-(--accent) px-3 py-1.5 text-white">查詢</button>
      </form>
      <p className="text-xs text-(--text-muted)">{kind === "event" ? "全部期間" : "最近 31 天"}共 {items.length} 筆（最多顯示 300 筆）。</p>
      {items.length === 0 && <p className="text-sm text-(--text-muted)">還沒有資料。AI 代理開始排程後會出現在這裡。</p>}
      <ul className="space-y-3">
        {items.map((r) => (
          <li key={r.id} className="rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-sm">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="tabular-nums font-medium">{r.date}{r.slot ? ` ${r.slot}` : ""}</span>
              <span className="font-semibold">{r.title}</span>
              {r.impact && <span className="text-xs">{IMPACT_LABEL[r.impact] ?? r.impact}</span>}
              <span className="text-xs text-(--text-muted)">重要性 {r.importance}／5{r.category ? `・${r.category}` : ""}{r.regions.length ? `・${r.regions.join("、")}` : ""}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap">{r.summary}</p>
            {r.method && <p className="mt-1 whitespace-pre-wrap text-xs text-(--text-muted)">方法：{r.method}{r.periodFrom ? `（${r.periodFrom}～${r.periodTo ?? ""}）` : ""}</p>}
            {r.assets.length > 0 && <p className="mt-1 text-xs text-(--text-muted)">相關：{r.assets.join("、")}</p>}
            {r.data && (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-(--accent)">數字資料</summary>
                <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-(--surface-2) p-2 text-xs">{JSON.stringify(r.data, null, 2)}</pre>
              </details>
            )}
            <p className="mt-1 text-xs text-(--text-muted)">
              {r.source || "來源未填"}
              {r.url && (
                <>
                  ・<a href={r.url} target="_blank" rel="noopener noreferrer" className="text-(--accent) underline">原文</a>
                </>
              )}
              ・{r.name || r.account} 寫入
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
