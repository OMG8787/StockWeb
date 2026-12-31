import type { Metadata } from "next";
import Link from "next/link";
import { readBoardView, readScoreView, type BoardRow } from "@/lib/dualBoard/report";
import { DUAL_BOARD_POOL_TOP_N } from "@/lib/dualBoard/core";

/**
 * 小奧加權評分 × 本站綜合評等雙榜（lib/dualBoard）：只讀每日排程算好存在資料庫的紀錄，不現場計算。
 * 資料與 GET /api/agent/dual-board 同一份組裝（report.ts）。src/proxy.ts 的 /scoreboard 權限涵蓋這頁。
 */
export const metadata: Metadata = {
  title: "雙榜比較",
  description: "小奧加權評分與本站綜合評等在同一份股票池、同一天收盤資料上各自排名，並列分歧與 1／5／20 日成績。",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const card = "rounded-lg border border-(--gridline) bg-(--surface-1) p-4";
const th = "px-2 py-1 text-left font-medium text-(--text-muted) whitespace-nowrap";
const td = "px-2 py-1 whitespace-nowrap tabular-nums";
const fmtPct = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v}%`);
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-(--price-up)" : v < 0 ? "text-(--price-down)" : "");

function MuseCell({ r }: { r: BoardRow }) {
  if (!r.muse) return <span className="text-(--text-muted)">缺資料{r.museError ? `（${r.museError}）` : ""}</span>;
  return (
    <span>
      <b>{r.muse.score}</b> 分{r.muse.buy ? "・買" : ""}
      {r.muse.missing.length > 0 && <span className="ml-1 text-[12px] text-(--text-muted)">缺 {r.muse.missing.join("、")}</span>}
    </span>
  );
}

function SystemCell({ r }: { r: BoardRow }) {
  if (!r.system) return <span className="text-(--text-muted)">缺資料</span>;
  return (
    <span>
      {r.system.buy ? "建議買進" : "先不要買"}
      {r.system.confidence ? `（把握${r.system.confidence}）` : ""}
      <span className="ml-1 text-[12px] text-(--text-muted)">
        支持 {r.system.support}／不支持 {r.system.against}
      </span>
    </span>
  );
}

function BoardTable({ title, rows }: { title: string; rows: BoardRow[] }) {
  return (
    <section className={card}>
      <h2 className="font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-(--text-muted)">還沒有資料。</p>
      ) : (
        <>
        {/* 手機：一檔一張（2026-12-31：表格在手機上「本站評等」欄被切掉，而那正是雙榜比較的重點）；md 以上照舊表格 */}
        <ul className="mt-2 divide-y divide-(--gridline) text-sm md:hidden">
          {rows.map((r) => (
            <li key={r.symbol} className="py-2">
              <div>
                <span className="mr-1.5 text-(--text-muted) tabular-nums">{r.rank}</span>
                <Link href={`/stock/${r.symbol}`} className="text-(--accent) underline">
                  {r.name} {r.symbol}
                </Link>
              </div>
              <div className="mt-0.5 text-[13px]"><span className="text-(--text-muted)">小奧評分 </span><MuseCell r={r} /></div>
              <div className="text-[13px]"><span className="text-(--text-muted)">本站評等 </span><SystemCell r={r} /></div>
            </li>
          ))}
        </ul>
        <div className="mt-2 hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>#</th>
                <th className={th}>股票</th>
                <th className={th}>小奧評分</th>
                <th className={th}>本站評等</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.symbol} className="border-t border-(--gridline)">
                  <td className={td}>{r.rank}</td>
                  <td className={td}>
                    <Link href={`/stock/${r.symbol}`} className="text-(--accent) underline">
                      {r.name} {r.symbol}
                    </Link>
                  </td>
                  <td className={td}>
                    <MuseCell r={r} />
                  </td>
                  <td className={td}>
                    <SystemCell r={r} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}

function DivergenceList({ title, rows, empty = "沒有分歧。" }: { title: string; rows: BoardRow[]; empty?: string }) {
  return (
    <section className={card}>
      <h2 className="font-semibold">
        {title}（{rows.length}）
      </h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-(--text-muted)">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-2 text-sm">
          {rows.map((r) => (
            <li key={r.symbol} className="border-t border-(--gridline) pt-2">
              <div className="font-medium">
                <Link href={`/stock/${r.symbol}`} className="text-(--accent) underline">
                  {r.name} {r.symbol}
                </Link>
                <span className="ml-2">
                  <MuseCell r={r} />・<SystemCell r={r} />
                </span>
              </div>
              <div className="text-[13px] text-(--text-secondary)">
                小奧：
                {(r.muse?.hits ?? [])
                  .map((h) => `${h.pass === true ? "✓" : h.pass === false ? "✗" : "？"}${h.name}（${h.weight}）`)
                  .join("、") || "—"}
              </div>
              {r.system?.status && <div className="text-[13px] font-medium">本站結論原因：{r.system.status.text}</div>}
              <div className="text-[13px] text-(--text-secondary)">本站：{r.system?.reason ?? "—"}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function DualBoardPage() {
  const [view, score] = await Promise.all([readBoardView().catch(() => null), readScoreView().catch(() => null)]);
  const scoreRows = (score?.scores ?? []).filter((s) => s.version === "all");
  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">⚖️ 雙榜比較</h1>
        <p className="text-sm leading-relaxed text-(--text-secondary)">
          小奧的加權評分規則（策略庫裡的計分策略，由同一個策略引擎計算）與本站綜合評等，每個交易日收盤後在同一份股票池（成交值前 {DUAL_BOARD_POOL_TOP_N}{" "}
          名＋今日建議＋小奧模擬倉候選＋九倉持股）上各自排名；缺資料的條件不計分並標「缺」。全程程式計算，不用 AI。回到{" "}
          <Link href="/scoreboard" className="text-(--accent) underline">
            成績看板
          </Link>
          。
        </p>
        <p className="text-[13px] text-(--text-muted)">
          {view
            ? `資料日 ${view.date}：已算 ${view.progress.done}/${view.progress.total} 檔${view.progress.complete ? "" : "（計算中，交易日 16:50 起每 5 分鐘一批）"}；小奧策略「${view.museStrategy.name}」權重版本 ${view.museStrategy.version}、買進門檻 ${view.museStrategy.buyScore} 分；本站評等版本 ${view.systemVersion}`
            : "還沒有雙榜紀錄（交易日 16:50 後開始計算）。"}
        </p>
        {view && (
          <p className="text-[13px] text-(--text-muted)">
            股票池 {view.pool.total} 檔：
            {Object.entries(view.pool.bySource)
              .map(([k, v]) => `${k} ${v}`)
              .join("、")}
            （同一檔可能來自多個來源）。
            {view.pool.missing.length > 0 && <span className="font-medium text-(--text-secondary)">未納入：{view.pool.missing.join("、")}。</span>}
          </p>
        )}
        {view && view.notes.length > 0 && <p className="text-[13px] text-(--text-muted)">股票池備註：{view.notes.join("；")}</p>}
        {view && view.dataGaps.notBacktestable.length > 0 && (
          <p className="text-[13px] text-(--text-muted)">沒有逐日歷史、目前不能回測的條件：{view.dataGaps.notBacktestable.join("、")}（每日紀錄照常累積，之後用真實紀錄計分）。</p>
        )}
      </header>

      {view && (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <BoardTable title="小奧評分榜" rows={view.museBoard} />
            <BoardTable title="本站評等榜" rows={view.systemBoard} />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <DivergenceList title="小奧買、本站不買" rows={view.divergence.museOnly} />
            <DivergenceList title="本站買、小奧不買" rows={view.divergence.systemOnly} />
          </div>
          <DivergenceList
            title="本站待確認（不算分歧：已達或已跌破門檻，等連續 2 個交易日確認）"
            rows={view.divergence.pendingConfirm ?? []}
            empty="目前沒有待確認的股票。"
          />
        </>
      )}

      <section className={card}>
        <h2 className="font-semibold">雙榜成績</h2>
        <p className="mt-1 text-[13px] text-(--text-muted)">
          {score && score.days > 0
            ? `已完成 ${score.days} 個交易日（${score.firstDate}～${score.lastDate}）。${score.note}`
            : "還沒有完成的交易日；第一天算完後隔天開始有 1 日成績。"}
        </p>
        {scoreRows.length > 0 && (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>榜</th>
                  <th className={th}>範圍</th>
                  <th className={th}>期間</th>
                  <th className={th}>筆數</th>
                  <th className={th}>勝率</th>
                  <th className={th}>平均報酬</th>
                  <th className={th}>平均超額（vs 0050）</th>
                  <th className={th}>平均最大回撤</th>
                </tr>
              </thead>
              <tbody>
                {scoreRows.flatMap((s) =>
                  s.horizons.map((h) => (
                    <tr key={`${s.board}-${s.subset}-${h.horizon}`} className="border-t border-(--gridline)">
                      <td className={td}>{s.board === "muse" ? "小奧" : "本站"}</td>
                      <td className={td}>{s.subset === "top" ? "前 30 名" : "只算買進"}</td>
                      <td className={td}>{h.horizon} 日</td>
                      <td className={td}>
                        {h.n}
                        {h.n < (score?.minSamples ?? 30) && <span className="ml-1 rounded bg-(--page-plane) px-1 text-[12px] text-(--text-muted)">樣本不足</span>}
                      </td>
                      <td className={td}>{h.winRate == null ? "—" : `${h.winRate}%`}</td>
                      <td className={`${td} ${tone(h.avgReturn)}`}>{fmtPct(h.avgReturn)}</td>
                      <td className={`${td} ${tone(h.avgExcess)}`}>{fmtPct(h.avgExcess)}</td>
                      <td className={td}>{fmtPct(h.avgMaxDrawdown)}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        )}
        {score && score.versions.length > 0 && (
          <p className="mt-2 text-[13px] text-(--text-muted)">
            權重版本：
            {score.versions.map((v) => `${v.board === "muse" ? "小奧" : "本站"} ${v.version}（${v.firstDate}～${v.lastDate}，${v.days} 天）`).join("；")}。各版本分開的成績見 API（GET /api/agent/dual-board?view=score）。
          </p>
        )}
      </section>
    </div>
  );
}
