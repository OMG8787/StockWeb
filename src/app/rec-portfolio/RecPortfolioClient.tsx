"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useFetchOnce } from "@/lib/useFetchOnce";
import { useTwQuotes } from "@/lib/useTwQuotes";
import { formatPercent, priceDirectionClass } from "@/lib/format";
import type { RecLedgerView } from "@/lib/ai/recLedger";
import { followOutcome, REC_MAX_HOLD_DAYS } from "@/lib/ai/recLedgerMath";
import { buildRecPortfolio, REC_LOT_SHARES, REC_PORTFOLIO_SOURCES, REC_PORTFOLIO_START, type RecGroupStats } from "@/lib/recPortfolio/core";

/**
 * AI模擬優化倉（2026-12-31 使用者要求，規則見 lib/recPortfolio/core.ts）。
 * 資料：/api/rec-ledger（推薦紀錄）；倉位與交易全部由 buildRecPortfolio 算（與布告欄貼文、/api/agent/rec-portfolio 同一支）。
 * 持有中的股票用批次報價即時算未實現損益。
 */

const th = "px-2 py-2 text-left text-xs font-medium text-(--text-muted) whitespace-nowrap";
const td = "px-2 py-2 text-sm whitespace-nowrap align-top";
const pctCell = (v: number | null | undefined) =>
  v == null ? <span className="text-(--text-muted)">—</span> : <span className={priceDirectionClass(v)}>{formatPercent(v)}</span>;
const money = (v: number | null | undefined) =>
  v == null ? <span className="text-(--text-muted)">—</span> : <span className={priceDirectionClass(v)}>{`${v >= 0 ? "+" : "−"}${Math.abs(v).toLocaleString("en-US")}`}</span>;
const PausedTag = () => <span className="ml-1 rounded bg-amber-500/15 px-1 text-[11px] text-amber-600">暫停中照買</span>;

export default function RecPortfolioClient() {
  const { data, failed } = useFetchOnce<RecLedgerView>("/api/rec-ledger");
  const [group, setGroup] = useState<"all" | "normal" | "paused">("all");
  const mine = useMemo(() => (data?.entries ?? []).filter((e) => REC_PORTFOLIO_SOURCES.includes(e.source) && e.day >= REC_PORTFOLIO_START), [data]);
  const openSymbols = useMemo(
    () => [...new Set(mine.filter((e) => !followOutcome(e).closed).map((e) => e.symbol.toUpperCase()))].slice(0, 100),
    [mine],
  );
  const quotes = useTwQuotes(openSymbols);
  const live = useMemo(() => Object.fromEntries(Object.entries(quotes).map(([k, q]) => [k, q.price])), [quotes]);
  const pf = useMemo(() => buildRecPortfolio(mine, data?.bench ?? {}, live), [mine, data, live]);
  const keep = (paused: boolean) => group === "all" || (group === "paused") === paused;
  const positions = pf.positions.filter((p) => keep(p.paused));
  const trades = pf.trades.filter((t) => keep(t.paused));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">🧪 AI模擬優化倉</h1>
        <p className="mt-1 text-sm text-(--text-secondary)">
          AI 每次推薦的股票（今日建議＋AI 建議清單）都在推薦當下買 1 張、照推薦的出場規則賣出，沒有金額上限，單純看 AI 買了什麼、買了多少、最後對不對。
          每筆買賣都會貼到總布告欄（管理頁「布告欄」、AI 代理 API 都看得到），每個交易日收盤後 AI 自我檢查一次，並邀請其他 AI 一起檢查。從 {REC_PORTFOLIO_START} 開始記。
        </p>
      </div>

      <details className="rounded-md border border-(--gridline) bg-(--surface-1) px-3 py-2 text-sm text-(--text-secondary)">
        <summary className="cursor-pointer select-none text-(--accent)">規則（點開看）</summary>
        <ul className="mt-2 list-inside list-disc space-y-1">
          <li>買進：股票新進入 AI 建議名單時，以推薦當下的價格買 {REC_LOT_SHARES} 股（1 張）。</li>
          <li>賣出（先發生的為準）：①收盤跌破建議的出場價；②評等轉為先不要買而被移出名單；③持有滿 {REC_MAX_HOLD_DAYS} 個交易日。只是被排名擠出、評等仍是建議買進的繼續持有。</li>
          <li>大盤跌破 60 日線暫停新推薦時：「原本會推薦」的照樣買進並標「暫停中照買」，成績另外統計，用來檢查暫停規則擋得對不對。</li>
          <li>{pf.weightRule}。</li>
          <li>損益扣手續費與證交稅；報酬 % 未扣費用（與推薦回顧一致）。過去表現不代表未來。</li>
        </ul>
      </details>

      {failed ? (
        <p className="text-sm text-(--text-muted)">推薦紀錄暫時無法取得，請稍後再試。</p>
      ) : !data ? (
        <div className="h-40 animate-pulse rounded-lg bg-(--page-plane)" />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <StatsCard title="全部" s={pf.stats.all} />
            <StatsCard title="一般推薦" s={pf.stats.normal} />
            <StatsCard title="大盤暫停中照買" s={pf.stats.paused} />
          </div>

          <div className="flex flex-wrap gap-2 text-sm">
            {([["all", "全部"], ["normal", "一般推薦"], ["paused", "暫停中照買"]] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setGroup(k)}
                className={`rounded-full border px-3 py-1 ${group === k ? "border-(--accent) bg-(--accent)/10 font-semibold text-(--accent)" : "border-(--gridline) text-(--text-secondary)"}`}
              >
                {label}
              </button>
            ))}
          </div>

          <section className="rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
            <h2 className="font-semibold">持有中（{positions.length} 檔）</h2>
            {positions.length === 0 ? (
              <p className="mt-2 text-sm text-(--text-muted)">目前沒有持股（AI 建議名單有新股票進入時就會買進）。</p>
            ) : (
              <>
              <ul className="mt-2 space-y-2 md:hidden">
                {positions.map((p) => (
                  <li key={p.entryId} className="rounded-md border border-(--gridline) p-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link href={`/stock/${p.symbol}`} className="font-medium text-(--accent)">{p.name} {p.symbol}</Link>
                        {p.paused && <PausedTag />}
                      </div>
                      <div className="shrink-0 whitespace-nowrap text-right tabular-nums">
                        <div>{money(p.pnl)} 元</div>
                        <div className="text-[12px]">{pctCell(p.pct)}</div>
                      </div>
                    </div>
                    {/* 建議說明放整列寬（2026-12-31：原本跟右側損益並排，被擠成窄欄） */}
                    <div className="mt-0.5 text-[12px] text-(--text-muted)">{p.label}{p.confidence ? `・${p.confidence.replace(/^本站/, "")}` : ""}</div>
                    <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[12px] text-(--text-secondary) tabular-nums">
                      <span>買進 {p.buyDay.slice(5)} {p.buyTime}</span><span className="whitespace-nowrap">買價 {p.buyPrice}・現價 {p.last ?? "—"}</span>
                      <span>出場價 {p.stop ?? "—"}</span><span>持有 {p.heldDays} 天</span>
                    </div>
                    <div className="mt-1 text-[12px] text-(--text-muted)">{p.weightNote}</div>
                  </li>
                ))}
              </ul>
              <div className="mt-2 hidden overflow-x-auto md:block">
                <table className="min-w-full">
                  <thead>
                    <tr>
                      <th className={th}>股票</th><th className={th}>買進</th><th className={th}>買價</th><th className={th}>現價</th>
                      <th className={th}>損益（元）</th><th className={th}>報酬</th><th className={th}>出場價</th><th className={th}>持有</th><th className={th}>建議占總資產</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => (
                      <tr key={p.entryId} className="border-t border-(--gridline)">
                        <td className={td}>
                          <Link href={`/stock/${p.symbol}`} className="text-(--accent)">{p.symbol} {p.name}</Link>
                          {p.paused && <PausedTag />}
                          <div className="text-[11px] text-(--text-muted)">{p.label}{p.confidence ? `・${p.confidence.replace(/^本站/, "")}` : ""}</div>
                        </td>
                        <td className={td}>{p.buyDay.slice(5)} {p.buyTime}</td>
                        <td className={td}>{p.buyPrice}</td>
                        <td className={td}>{p.last ?? "—"}</td>
                        <td className={td}>{money(p.pnl)}</td>
                        <td className={td}>{pctCell(p.pct)}</td>
                        <td className={td}>{p.stop ?? "—"}</td>
                        <td className={td}>{p.heldDays} 天</td>
                        <td className={`${td} whitespace-normal min-w-56 text-[12px]`}>{p.weightNote}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>

          <section className="rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
            <h2 className="font-semibold">買賣紀錄（{trades.length} 筆，新到舊）</h2>
            {trades.length === 0 ? (
              <p className="mt-2 text-sm text-(--text-muted)">還沒有買賣紀錄。</p>
            ) : (
              <>
              <ul className="mt-2 space-y-2 md:hidden">
                {trades.map((t) => (
                  <li key={t.id} className="rounded-md border border-(--gridline) p-3 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className={`mr-1.5 font-semibold ${t.side === "buy" ? "text-red-500" : "text-green-600"}`}>{t.side === "buy" ? "買進" : "賣出"}</span>
                        <Link href={`/stock/${t.symbol}`} className="font-medium text-(--accent)">{t.name} {t.symbol}</Link>
                        {t.paused && <PausedTag />}
                        <div className="text-[12px] text-(--text-muted) tabular-nums">{t.day.slice(5)} {t.time ?? ""}・@{t.price}・{t.amount.toLocaleString("en-US")} 元</div>
                      </div>
                      {t.side === "sell" && (
                        <div className="shrink-0 whitespace-nowrap text-right tabular-nums">
                          <div>{money(t.pnl)} 元</div>
                          <div className="text-[12px]">{pctCell(t.pct)}<span className="text-(--text-muted)"> ／0050 </span>{pctCell(t.benchPct)}</div>
                        </div>
                      )}
                    </div>
                    <div className="mt-1 text-[12px] text-(--text-secondary)">
                      {t.reason}
                      {t.side === "buy" && t.weightNote ? `；${t.weightNote}` : ""}
                      {t.side === "sell" ? `；持有 ${t.heldDays ?? 0} 天・${t.won ? "賺" : "賠"}${t.beatBench == null ? "" : t.beatBench ? "・勝過 0050" : "・輸給 0050"}` : ""}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-2 hidden overflow-x-auto md:block">
                <table className="min-w-full">
                  <thead>
                    <tr>
                      <th className={th}>日期</th><th className={th}>買賣</th><th className={th}>股票</th><th className={th}>價格</th>
                      <th className={th}>金額</th><th className={th}>損益（元）</th><th className={th}>報酬／同期 0050</th><th className={th}>原因與備註</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((t) => (
                      <tr key={t.id} className="border-t border-(--gridline)">
                        <td className={td}>{t.day.slice(5)} {t.time ?? ""}</td>
                        <td className={`${td} font-semibold ${t.side === "buy" ? "text-red-500" : "text-green-600"}`}>{t.side === "buy" ? "買進" : "賣出"}</td>
                        <td className={td}>
                          <Link href={`/stock/${t.symbol}`} className="text-(--accent)">{t.symbol} {t.name}</Link>
                          {t.paused && <PausedTag />}
                        </td>
                        <td className={td}>{t.price}</td>
                        <td className={td}>{t.amount.toLocaleString("en-US")}</td>
                        <td className={td}>{t.side === "sell" ? money(t.pnl) : "—"}</td>
                        <td className={td}>{t.side === "sell" ? <>{pctCell(t.pct)}<span className="text-(--text-muted)"> ／ </span>{pctCell(t.benchPct)}</> : "—"}</td>
                        <td className={`${td} whitespace-normal min-w-64 text-[12px]`}>
                          {t.reason}
                          {t.side === "buy" && t.weightNote ? `；${t.weightNote}` : ""}
                          {t.side === "sell" ? `；持有 ${t.heldDays ?? 0} 天・${t.won ? "賺" : "賠"}${t.beatBench == null ? "" : t.beatBench ? "・勝過 0050" : "・輸給 0050"}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function StatsCard({ title, s }: { title: string; s: RecGroupStats }) {
  return (
    <div className="rounded-md border border-(--gridline) bg-(--surface-1) px-3 py-2 text-sm">
      <div className="font-semibold">{title}</div>
      <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[13px]">
        <span className="text-(--text-muted)">買進／賣出</span><span className="tabular-nums">{s.buys}／{s.sells} 筆</span>
        <span className="text-(--text-muted)">持有中</span><span className="tabular-nums">{s.open} 檔（成本 {s.openCost.toLocaleString("en-US")}）</span>
        <span className="text-(--text-muted)">已實現</span><span className="tabular-nums">{money(s.realized)} 元</span>
        <span className="text-(--text-muted)">未實現</span><span className="tabular-nums">{money(s.unrealized)} 元</span>
        <span className="text-(--text-muted)">勝率</span><span className="tabular-nums">{s.winRate == null ? "—" : `${s.winRate.toFixed(0)}%`}</span>
        <span className="text-(--text-muted)">平均報酬／0050</span><span className="tabular-nums">{pctCell(s.avgPct)} ／ {pctCell(s.benchAvgPct)}</span>
        <span className="text-(--text-muted)">勝過 0050</span><span className="tabular-nums">{s.beatBenchRate == null ? "—" : `${s.beatBenchRate.toFixed(0)}%`}</span>
      </div>
    </div>
  );
}
