"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import LabTabs from "@/components/strategy/LabTabs";
import ChartHover from "@/components/charts/ChartHover";
import type { AccountLink } from "@/lib/auth/accountLinks";
import SimForm from "@/components/strategy/SimForm";
import { api, runBusy, money, pct, universeLabel, upDownCls, useList, type Sim, type Strategy } from "@/components/strategy/api";
import { btnGhost, btnPrimary, cardCls, inputCls } from "@/components/auth/ui";
import StockRiskBadge from "@/components/StockRiskBadge";
import { valueSim } from "@/lib/strategy/simValue";
import { SIM_CHECK_LOG_KEEP, slotLabel } from "@/lib/strategy/simSlots";
import { useStockRiskFlags } from "@/lib/useStockRiskFlags";

interface Trade {
  id: string;
  day: string;
  at: string;
  side: "buy" | "sell";
  market: "TW" | "US";
  symbol: string;
  name: string;
  shares: number;
  price: number;
  fee: number;
  pnl: number | null;
  source: "auto" | "manual";
  reason: string;
}
interface NavPoint {
  day: string;
  equity: number;
  cash: number;
  indexClose: number | null;
  /** 0050 同期收盤（API 附上，見 lib/strategy/benchNav.ts） */
  bench0050Close?: number | null;
}
interface Detail {
  sim: Sim;
  trades: Trade[];
  /** 作廢的交易（例如併發重複記帳），不進勝率與統計 */
  voidedTrades?: Array<Trade & { void?: string }>;
  nav: NavPoint[];
}

const th = "px-2 py-2 text-left text-xs font-medium text-(--text-muted) whitespace-nowrap";
const td = "px-2 py-2 text-sm whitespace-nowrap";

/** 淨值走勢（模擬倉 vs 加權指數 vs 0050，都換算成起點 0% 的報酬率） */
function NavChart({ nav, initialCash }: { nav: NavPoint[]; initialCash: number }) {
  if (nav.length < 2) return <p className="text-sm text-(--text-muted)">累積兩個交易日以上的淨值後會顯示走勢圖。</p>;
  const W = 600;
  const H = 160;
  const simR = nav.map((p) => (p.equity / initialCash - 1) * 100);
  const base = nav.find((p) => p.indexClose)?.indexClose ?? null;
  const idxR = nav.map((p) => (base && p.indexClose ? (p.indexClose / base - 1) * 100 : null));
  const benchBase = nav.find((p) => p.bench0050Close)?.bench0050Close ?? null;
  const benchR = nav.map((p) => (benchBase && p.bench0050Close ? (p.bench0050Close / benchBase - 1) * 100 : null));
  const all = [...simR, ...idxR.filter((x): x is number => x != null), ...benchR.filter((x): x is number => x != null), 0];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const y = (v: number) => H - 10 - ((v - lo) / (hi - lo || 1)) * (H - 20);
  const x = (i: number) => (i / (nav.length - 1)) * W;
  const line = (vals: Array<number | null>) =>
    vals.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(" ");
  const lines = [
    { name: "模擬倉", color: "var(--accent)", values: simR as Array<number | null> },
    { name: "加權指數", color: "var(--text-muted)", values: idxR },
    { name: "0050", color: "var(--text-muted)", values: benchR },
  ];
  const points = nav.map((p, i) => ({
    key: p.day,
    x: x(i),
    title: p.day,
    rows: [
      ...lines.map((l) => {
        const v = l.values[i];
        return { name: l.name, color: l.color, value: v == null ? "—" : pct(v), y: v == null ? undefined : y(v) };
      }),
      { name: "淨值", value: `${money(p.equity)} 元` },
    ],
  }));
  return (
    <div>
      <ChartHover width={W} height={H} points={points} label="淨值走勢">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-40 w-full" preserveAspectRatio="none" role="img" aria-label="淨值走勢">
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--gridline)" strokeDasharray="4 4" />
        <polyline points={line(idxR)} fill="none" stroke="var(--text-muted)" strokeWidth={1.5} />
        <polyline points={line(benchR)} fill="none" stroke="var(--text-muted)" strokeWidth={1.5} strokeDasharray="5 3" />
        <polyline points={line(simR)} fill="none" stroke="var(--accent)" strokeWidth={2.5} />
      </svg>
      </ChartHover>
      {/* 起訖日一列、圖例另一列（2026-12-31：手機上三者擠同一列，日期被折成兩行） */}
      <div className="flex justify-between text-xs text-(--text-muted) tabular-nums">
        <span>{nav[0].day}</span>
        <span>{nav.at(-1)!.day}</span>
      </div>
      <div className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-0.5 text-xs text-(--text-muted)">
        <span className="whitespace-nowrap text-(--accent)">━ 模擬倉 {pct(simR.at(-1)!)}</span>
        {idxR.at(-1) != null && <span className="whitespace-nowrap">━ 加權指數 {pct(idxR.at(-1)!)}</span>}
        {benchR.at(-1) != null && <span className="whitespace-nowrap">┅ 0050 {pct(benchR.at(-1)!)}</span>}
      </div>
    </div>
  );
}

/** account 有給＝看已連結帳號的模擬倉：沒開放代操作就只能看，而且一律不能刪除 */
export default function SimDetailClient({ id, account }: { id: string; account?: string }) {
  const q = account ? `?account=${encodeURIComponent(account)}` : "";
  const [canOperate, setCanOperate] = useState(!account);
  useEffect(() => {
    if (!account) return;
    fetch("/api/auth/links", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { items?: AccountLink[] } | null) => setCanOperate(!!d?.items?.some((l) => l.status === "已連結" && l.theyAllow && l.other.account.toLowerCase() === account.toLowerCase())))
      .catch(() => {});
  }, [account]);
  const router = useRouter();
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, { price: number } | null>>({});
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [symbol, setSymbol] = useState("");
  const [shares, setShares] = useState(1000);
  const strategies = useList<Strategy>(`/api/strategy/strategies${q}`);

  const load = useCallback(async () => {
    try {
      setData(await api<Detail>(`/api/strategy/sims/${encodeURIComponent(id)}${q}`));
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [id, q]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  // 持股的最新報價（算市值與未實現損益）
  const positions = data?.sim.positions;
  useEffect(() => {
    if (!positions?.length) return;
    const items = positions.map((p) => `${p.market}:${p.symbol}`).join(",");
    fetch(`/api/quotes?items=${encodeURIComponent(items)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setQuotes(d.items ?? {}))
      .catch(() => {});
  }, [positions]);

  const live = useMemo(() => {
    return data && valueSim(data.sim, (k) => quotes[k]?.price);
  }, [data, quotes]);
  // 處置／注意股警示（只標示，不影響模擬倉的買賣規則）
  const risk = useStockRiskFlags((data?.sim.positions ?? []).filter((p) => p.market === "TW").map((p) => p.symbol));

  async function act(fn: () => Promise<string>) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      // 整段「操作＋重新載入」都在遮罩裡：完成時畫面已經是最新的
      await runBusy("處理中…", async () => {
        setNotice(await fn());
        await load();
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) return <p className="text-sm text-(--price-up)">{error}</p>;
  if (!data || !live) return <p className="text-sm text-(--text-muted)">載入中…</p>;
  const { sim, trades, nav } = data;
  const strategy = strategies.items?.find((s) => s.id === sim.strategyId);
  const totalReturn = live.returnPct;
  const sells = trades.filter((t) => t.side === "sell" && t.pnl != null);
  const wins = sells.filter((t) => (t.pnl ?? 0) > 0).length;

  return (
    <div className="space-y-5 pb-24">
      <LabTabs active="/sim" intro="" />
      <div className="flex flex-wrap items-center gap-2">
        <Link href={account ? "/sim/accounts" : "/sim"} className="text-sm text-(--accent)">
          {account ? "← 合併比較" : "← 全部模擬倉"}
        </Link>
        <h1 className="text-xl font-semibold" data-no-gloss>{sim.name}</h1>
        <span className="text-sm text-(--text-muted)">
          {strategy ? `策略：${strategy.name}` : sim.strategyId ? "（策略已刪除）" : "只手動下單"}・
          {universeLabel(sim)}・{sim.autoTrade ? "自動交易中" : "未開自動交易"}
        </span>
      </div>

      {account && (
        <p className="rounded-md border border-(--gridline) px-3 py-2 text-sm">
          這是 {account} 的模擬倉。{canOperate ? "對方已開放你操作，下單與設定會直接改到對方的模擬倉。" : "你只能查看；要操作，請對方到帳號設定打開「允許操作」。"}
        </p>
      )}
      {error && <p className="text-sm text-(--price-up)">⚠️ {error}</p>}
      {notice && <p className="rounded-md border border-(--accent) bg-(--accent-soft) px-3 py-2 text-sm">{notice}</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          [live.missingQuotes ? `總值（${live.missingQuotes} 檔現價暫缺，以成本計）` : "總值（即時）", money(live.equity), ""],
          ["報酬率", pct(totalReturn), upDownCls(totalReturn)],
          ["現金", money(sim.cash), ""],
          ["已平倉勝率", sells.length ? `${Math.round((wins / sells.length) * 100)}%（${wins}/${sells.length}）` : "—", ""],
        ].map(([label, value, cls]) => (
          <div key={label} className={`${cardCls} !p-3`}>
            <div className="text-xs text-(--text-muted)">{label}</div>
            <div className={`text-lg font-bold ${cls}`}>{value}</div>
          </div>
        ))}
      </div>
      <p className="text-xs text-(--text-muted)">
        初始資金 {money(sim.initialCash)}・交易時機：{sim.schedule === "intraday" ? "盤中（08:30 盤前觀察、09:00～13:25 連續檢查、10:00／11:30／13:00 重點）" : "收盤後 16:40"}・建立於 {sim.createdAt.slice(0, 10)}
        {sim.lastRunNote && `・最近執行：${sim.lastRunDay && !sim.lastRunNote.startsWith(sim.lastRunDay) ? `${sim.lastRunDay} ` : ""}${sim.lastRunNote}`}
      </p>

      {canOperate && <div className="flex flex-wrap gap-2">
        {sim.strategyId && (
          <button
            type="button"
            className={btnPrimary}
            disabled={busy}
            onClick={() =>
              act(async () => {
                const r = await api<{ note: string; trades: number }>(`/api/strategy/sims/${id}/run${q}`, { body: {} });
                return `執行完成：${r.note}`;
              })
            }
          >
            {busy ? "執行中，可能要 1～3 分鐘…" : "▶ 立即依策略執行"}
          </button>
        )}
        <button type="button" className={btnGhost} onClick={() => setEditing((e) => !e)}>
          ⚙️ 設定
        </button>
        {!account && <button
          type="button"
          className={btnGhost}
          disabled={busy}
          onClick={() =>
            confirm(`確定刪除模擬倉「${sim.name}」？交易紀錄會一起刪除。`) &&
            act(async () => {
              await api(`/api/strategy/sims?id=${encodeURIComponent(id)}`, { method: "DELETE" });
              router.push("/sim");
              return "";
            })
          }
        >
          🗑 刪除
        </button>}
      </div>}

      {editing && (
        <SimForm
          sim={sim}
          account={account}
          strategies={strategies.items ?? []}
          onCancel={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            setNotice("設定已儲存");
            await load();
          }}
        />
      )}

      <section className={`${cardCls} space-y-2`}>
        <h2 className="font-semibold">淨值走勢</h2>
        <NavChart nav={nav} initialCash={sim.initialCash} />
      </section>

      {canOperate && <section className={`${cardCls} space-y-3`}>
        <h2 className="font-semibold">手動下單</h2>
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <select value={side} onChange={(e) => setSide(e.target.value as "buy" | "sell")} className={`${inputCls} !w-24`}>
            <option value="buy">買進</option>
            <option value="sell">賣出</option>
          </select>
          <input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="代號，例如 2330" className={`${inputCls} !w-36`} />
          <input type="number" min={1} value={shares} onChange={(e) => setShares(Number(e.target.value))} className={`${inputCls} !w-28`} />
          <span className="pb-2 text-xs text-(--text-muted)">股（1 張＝1000 股）</span>
          <button
            type="button"
            className={btnPrimary}
            disabled={busy || !symbol.trim() || !(shares >= 1)}
            onClick={() =>
              act(async () => {
                const r = await api<{ price: number; fee: number; pnl?: number; priceNote: string }>(`/api/strategy/sims/${id}/trade${q}`, { body: { side, symbol, shares } });
                return `已${side === "buy" ? "買進" : "賣出"} ${symbol.toUpperCase()} ${shares} 股，成交價 ${r.price}（${r.priceNote}），手續費／稅 ${money(r.fee)}${r.pnl != null ? `，損益 ${money(r.pnl)}` : ""}`;
              })
            }
          >
            送出
          </button>
        </div>
        <p className="text-xs text-(--text-muted)">以送出當下的最新報價成交（盤中為即時價，收盤後為收盤價）。</p>
      </section>}

      <section className="space-y-2">
        <h2 className="font-semibold">目前持股（{live.rows.length}）</h2>
        {live.rows.length === 0 ? (
          <p className="text-sm text-(--text-muted)">目前沒有持股。</p>
        ) : (
          <>
          {/* 手機：一檔一張卡片（2026-12-31 使用者：模擬倉手機跑版）；md 以上照舊表格 */}
          <ul className="space-y-2 md:hidden">
            {live.rows.map((r) => (
              <li key={`${r.market}:${r.symbol}`} className="rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/stock/${r.symbol}`} prefetch={false} className="font-medium hover:underline">
                      {r.name} <span className="text-xs text-(--text-muted)">{r.symbol}</span>
                    </Link>
                    {risk && r.market === "TW" && <StockRiskBadge flag={risk.flags[r.symbol.toUpperCase()]} today={risk.today} className="ml-1" />}
                  </div>
                  <div className={`shrink-0 whitespace-nowrap text-right font-semibold tabular-nums ${upDownCls(r.pnlPct ?? 0)}`}>{r.pnlPct == null ? "—" : pct(r.pnlPct)}</div>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[12px] text-(--text-secondary) tabular-nums">
                  <span>股數 {r.shares.toLocaleString()}</span><span>市值 {money(r.value)}</span>
                  <span>成本 {r.avgCost.toFixed(2)}</span><span>現價 {r.price ?? "—"}</span>
                  <span>買進 {r.buyDay}</span>
                </div>
                {canOperate && (
                  <button type="button" className={`${btnGhost} mt-2 text-xs`} onClick={() => { setSide("sell"); setSymbol(r.symbol); setShares(r.shares); }}>
                    賣出
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border border-(--gridline) bg-(--surface-1) md:block">
            <table className="w-full">
              <thead className="border-b border-(--gridline)">
                <tr>
                  {["股票", "股數", "成本", "現價", "市值", "損益%", "買進日", ""].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {live.rows.map((r) => (
                  <tr key={`${r.market}:${r.symbol}`} className="border-b border-(--gridline) last:border-0">
                    <td className={td}>
                      <Link href={`/stock/${r.symbol}`} prefetch={false} className="hover:underline">
                        {r.name} <span className="text-xs text-(--text-muted)">{r.symbol}</span>
                      </Link>
                      {risk && r.market === "TW" && <StockRiskBadge flag={risk.flags[r.symbol.toUpperCase()]} today={risk.today} className="ml-1" />}
                    </td>
                    <td className={td}>{r.shares.toLocaleString()}</td>
                    <td className={td}>{r.avgCost.toFixed(2)}</td>
                    <td className={td}>{r.price ?? "—"}</td>
                    <td className={td}>{money(r.value)}</td>
                    <td className={`${td} ${upDownCls(r.pnlPct ?? 0)}`}>{r.pnlPct == null ? "—" : pct(r.pnlPct)}</td>
                    <td className={td}>{r.buyDay}</td>
                    <td className={td}>
                      {canOperate && <button type="button" className={`${btnGhost} text-xs`} onClick={() => { setSide("sell"); setSymbol(r.symbol); setShares(r.shares); }}>
                        賣出
                      </button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {sim.schedule === "intraday" && (
        <section className="space-y-2">
          <h2 className="font-semibold">盤中檢查紀錄（{sim.checkLog.length}）</h2>
          <p className="text-xs text-(--text-muted)">
            盤前 08:30 依前一日收盤列出今日觀察名單（不成交）；09:00～13:25 每 30 分鐘用即時價連續檢查、有買點就成交（有交易或異常才各記一筆，其餘合併成每日「連續檢查摘要」）；10:00、11:30、13:00 重點時點每次都記一筆；手動執行也記一筆。收盤後 16:40 只結算淨值、不再交易。只保留最近 {SIM_CHECK_LOG_KEEP} 筆。
          </p>
          {sim.checkLog.length === 0 ? (
            <p className="text-sm text-(--text-muted)">還沒有檢查紀錄（下一個交易日 08:30 盤前檢查起開始）。</p>
          ) : (
            <>
            <ul className="space-y-2 md:hidden">
              {[...sim.checkLog].reverse().map((c, i) => (
                <li key={`${c.day}-${c.slot}-${c.at}-${i}`} className="rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-medium tabular-nums">{c.day.slice(5)} {c.at}・{slotLabel(c.slot)}</span>
                    <span className="text-[12px] text-(--text-muted) tabular-nums">掃描 {c.scanned} 檔・買 {c.buys}・賣 {c.sells}</span>
                  </div>
                  <div className="mt-1 text-[13px] [overflow-wrap:anywhere]">
                    {c.trades.length === 0 ? <span className="text-(--text-muted)">沒有符合條件的交易</span> : c.trades.map((t) => <div key={t}>{t}</div>)}
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto rounded-lg border border-(--gridline) bg-(--surface-1) md:block">
              <table className="w-full">
                <thead className="border-b border-(--gridline)">
                  <tr>
                    {["日期", "時間", "時點", "掃描", "買", "賣", "結果"].map((h) => (
                      <th key={h} className={th}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...sim.checkLog].reverse().map((c, i) => (
                    <tr key={`${c.day}-${c.slot}-${c.at}-${i}`} className="border-b border-(--gridline) align-top last:border-0">
                      <td className={td}>{c.day}</td>
                      <td className={td}>{c.at}</td>
                      <td className={td}>{slotLabel(c.slot)}</td>
                      <td className={td}>{c.scanned} 檔</td>
                      <td className={td}>{c.buys}</td>
                      <td className={td}>{c.sells}</td>
                      <td className="px-2 py-2 text-sm">
                        {c.trades.length === 0 ? <span className="text-(--text-muted)">沒有符合條件的交易</span> : c.trades.map((t) => <div key={t}>{t}</div>)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">交易紀錄（{trades.length}）</h2>
        {!!data.voidedTrades?.length && (
          <p className="text-xs text-(--text-muted)">
            另有 {data.voidedTrades.length} 筆作廢（重複記帳，持股現金當時只扣一次），不列入交易紀錄與勝率：
            {data.voidedTrades.map((t) => `${t.day} ${t.side === "buy" ? "買" : "賣"} ${t.symbol} ${t.shares} 股 @ ${t.price}`).join("；")}
          </p>
        )}
        {trades.length === 0 ? (
          <p className="text-sm text-(--text-muted)">還沒有交易。</p>
        ) : (
          <>
          <ul className="space-y-2 md:hidden">
            {trades.map((t) => (
              <li key={t.id} className="rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className={`mr-1.5 font-medium ${t.side === "buy" ? "text-(--price-up)" : "text-(--price-down)"}`}>{t.side === "buy" ? "買進" : "賣出"}</span>
                    {t.name} <span className="text-xs text-(--text-muted)">{t.symbol}</span>
                    <div className="text-[12px] text-(--text-muted) tabular-nums">
                      {t.day}・{t.shares.toLocaleString()} 股 @ {t.price}・費用 {money(t.fee)}・{t.source === "auto" ? "策略" : "手動"}
                    </div>
                  </div>
                  {t.pnl != null && <div className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${upDownCls(t.pnl)}`}>{money(t.pnl)}</div>}
                </div>
                {t.reason && <p className="mt-1 text-[12px] text-(--text-secondary) [overflow-wrap:anywhere]">{t.reason}</p>}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-lg border border-(--gridline) bg-(--surface-1) md:block">
            <table className="w-full">
              <thead className="border-b border-(--gridline)">
                <tr>
                  {["日期", "買賣", "股票", "股數", "價格", "費用", "損益", "來源", "原因"].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {trades.map((t) => (
                  <tr key={t.id} className="border-b border-(--gridline) last:border-0">
                    <td className={td}>{t.day}</td>
                    <td className={`${td} ${t.side === "buy" ? "text-(--price-up)" : "text-(--price-down)"}`}>{t.side === "buy" ? "買進" : "賣出"}</td>
                    <td className={td}>
                      {t.name} <span className="text-xs text-(--text-muted)">{t.symbol}</span>
                    </td>
                    <td className={td}>{t.shares.toLocaleString()}</td>
                    <td className={td}>{t.price}</td>
                    <td className={td}>{money(t.fee)}</td>
                    <td className={`${td} ${upDownCls(t.pnl ?? 0)}`}>{t.pnl == null ? "—" : money(t.pnl)}</td>
                    <td className={td}>{t.source === "auto" ? "策略" : "手動"}</td>
                    <td className="max-w-xs px-2 py-2 text-xs text-(--text-secondary)">{t.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
    </div>
  );
}
