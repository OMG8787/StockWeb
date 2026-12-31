"use client";

import Link from "next/link";
import { useState } from "react";
import { cardCls } from "@/components/auth/ui";
import { LoadState, useJson } from "@/components/global/shared";
import LabTabs from "@/components/strategy/LabTabs";
import { money, upDownCls } from "@/components/strategy/api";
import type { AccountJudgement, AccountSummary, SimSummary } from "@/lib/strategy/accountCompare";

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const pct = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);

export default function AccountsCompareClient() {
  const { data, error, retry } = useJson<{ accounts: AccountSummary[] }>("/api/strategy/accounts");
  const linked = (data?.accounts.length ?? 0) > 1;
  return (
    <div className="space-y-5 pb-24">
      <LabTabs active="/sim/accounts" intro="把已連結帳號的模擬倉放在一起，看誰做得好、持股哪裡不同、為什麼不同。" />
      {!data ? (
        <LoadState error={error} retry={retry} height="h-64" />
      ) : (
        <>
          {!linked && (
            <p className={`${cardCls} text-sm`}>
              還沒有連結其他帳號。到{" "}
              <Link href="/account" className="text-(--accent) underline">
                帳號設定
              </Link>{" "}
              的「連結帳號」送出申請，對方同意後就會出現在這裡。
            </p>
          )}
          <Performance accounts={data.accounts} />
          {linked && <Judgement />}
          {data.accounts.map((a) => (
            <AccountDetail key={a.account} a={a} />
          ))}
        </>
      )}
    </div>
  );
}

function Performance({ accounts }: { accounts: AccountSummary[] }) {
  const rows = accounts.flatMap((a) => a.sims.map((s) => ({ a, s }))).sort((x, y) => (y.s.excessVs0050Pct ?? -Infinity) - (x.s.excessVs0050Pct ?? -Infinity));
  return (
    <section className={cardCls}>
      <h2 className="font-semibold">績效比較</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-(--text-muted)">還沒有模擬倉。</p>
      ) : (
        <>
        {/* 手機：一個模擬倉一張小卡（2026-12-31：表格右側欄位被切掉、只剩「同」）；md 以上照舊表格 */}
        <ul className="mt-3 divide-y divide-(--gridline) text-sm tabular-nums md:hidden">
          {rows.map(({ a, s }) => (
            <li key={s.id} className="py-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {s.name}
                  <span className="block text-xs text-(--text-muted)">{a.self ? `${a.account}（自己）` : a.account}</span>
                </div>
                <div className="shrink-0 text-right">
                  <div className={upDownCls(s.returnPct)}>{pct(s.returnPct)}</div>
                  <div className={`text-xs ${upDownCls(s.excessVs0050Pct ?? 0)}`}>贏 0050 {s.excessVs0050Pct == null ? "—" : `${s.excessVs0050Pct > 0 ? "+" : ""}${s.excessVs0050Pct.toFixed(2)}`}</div>
                </div>
              </div>
              <div className="mt-0.5 text-xs text-(--text-muted)">
                同期 0050 {pct(s.bench0050Pct)}・最大回撤 {pct(s.maxDrawdownPct)}・勝率 {s.winRate == null ? "—" : `${s.winRate}%（${s.sells} 筆）`}・{s.from ? `${s.from} 起` : "還沒有淨值紀錄"}
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-3 hidden overflow-x-auto md:block">
          <table className="w-full min-w-[36rem] text-sm tabular-nums">
            <thead className="border-b border-(--gridline) text-xs text-(--text-muted)">
              <tr>
                <th className="py-2 text-left font-normal">帳號與模擬倉</th>
                {["總報酬", "贏 0050", "同期 0050", "最大回撤", "勝率", "期間"].map((c) => (
                  <th key={c} className="px-2 text-right font-normal">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ a, s }) => (
                <tr key={s.id} className="border-b border-(--gridline) align-top">
                  <th scope="row" className="min-w-24 max-w-32 py-2 text-left font-normal [overflow-wrap:anywhere] sm:max-w-56">
                    {s.name}
                    <span className="block text-xs text-(--text-muted)">{a.self ? `${a.account}（自己）` : a.account}</span>
                  </th>
                  <td className={`px-2 py-2 text-right ${upDownCls(s.returnPct)}`}>{pct(s.returnPct)}</td>
                  <td className={`px-2 py-2 text-right ${upDownCls(s.excessVs0050Pct ?? 0)}`}>{s.excessVs0050Pct == null ? "—" : `${s.excessVs0050Pct > 0 ? "+" : ""}${s.excessVs0050Pct.toFixed(2)}`}</td>
                  <td className="px-2 py-2 text-right">{pct(s.bench0050Pct)}</td>
                  <td className="px-2 py-2 text-right">{pct(s.maxDrawdownPct)}</td>
                  <td className="px-2 py-2 text-right">{s.winRate == null ? "—" : `${s.winRate}%（${s.sells} 筆）`}</td>
                  <td className="whitespace-nowrap px-2 py-2 text-right text-xs text-(--text-muted)">{s.from ? `${s.from} 起` : "還沒有淨值紀錄"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      <p className="mt-2 text-xs text-(--text-muted)">「總報酬」用即時報價算。「贏 0050」是百分點，從模擬倉有第一筆每日淨值那天算起，所以可能跟總報酬的起點差一天。期間不同的模擬倉，請看「贏 0050」比較，不要直接比總報酬。</p>
    </section>
  );
}

function Judgement() {
  const { data, error, retry } = useJson<AccountJudgement>("/api/strategy/accounts/judgement");
  return (
    <section className={cardCls}>
      <h2 className="font-semibold">持股差在哪裡</h2>
      {!data ? (
        <>
          <p className="mt-1 text-sm text-(--text-muted)">{error ? "" : "正在比對每檔股票在各策略的訊號，約需半分鐘。"}</p>
          <LoadState error={error} retry={retry} height="h-40" />
        </>
      ) : data.items.length === 0 ? (
        <p className="mt-2 text-sm text-(--text-muted)">{data.marketPause ? `各帳號目前都沒有持股。${data.marketPause}。` : "各帳號目前都沒有持股。"}</p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-(--gridline)">
            {data.items.map((i) => (
              <li key={`${i.market}:${i.symbol}`} className="py-3 text-sm [overflow-wrap:anywhere]">
                <Link href={`/stock/${i.symbol}?market=${i.market}`} prefetch={false} className="font-medium hover:underline">
                  {i.name} <span className="text-(--text-muted) tabular-nums">{i.symbol}</span>
                </Link>
                <p className="mt-1">{i.conclusion}</p>
                <dl className="mt-2 grid gap-2 text-[13px] text-(--text-secondary) sm:grid-cols-2">
                  {i.views.map((v) => (
                    <div key={v.account}>
                      <dt className="font-medium text-(--text-primary)">
                        {v.account}：{v.held ? "持有" : "沒有持有"}
                      </dt>
                      {v.reasons.map((r) => (
                        <dd key={r} className="mt-0.5">
                          {r}
                        </dd>
                      ))}
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          {data.omitted > 0 && <p className="mt-2 text-xs text-(--text-muted)">只比較持有金額最大的 {data.items.length} 檔，另有 {data.omitted} 檔沒有列出。</p>}
        </>
      )}
    </section>
  );
}

function AccountDetail({ a }: { a: AccountSummary }) {
  return (
    <section className={`${cardCls} space-y-3`}>
      <h2 className="font-semibold" data-no-gloss>
        {a.account}
        <span className="ml-2 text-xs font-normal text-(--text-muted)">{a.self ? "自己" : a.canOperate ? "已開放你代操作" : "只能查看"}</span>
      </h2>
      {a.sims.map((s) => (
        <SimBlock key={s.id} s={s} account={a.self ? null : a.account} />
      ))}
      <details className="text-sm">
        <summary className="cursor-pointer">策略（{a.strategies.length}）</summary>
        <ul className="mt-2 space-y-2">
          {a.strategies.map((s) => (
            <li key={s.id}>
              {s.name}
              <span className="block text-xs text-(--text-muted)">{s.summary}</span>
              <span className="block text-xs text-(--text-secondary)">{s.history}</span>
            </li>
          ))}
        </ul>
      </details>
      <details className="text-sm">
        <summary className="cursor-pointer">回報（待處理 {a.issues.open} 筆）</summary>
        {a.issues.latest.length === 0 ? (
          <p className="mt-2 text-xs text-(--text-muted)">沒有回報紀錄。</p>
        ) : (
          <ul className="mt-2 space-y-1 text-xs">
            {a.issues.latest.map((i) => (
              <li key={i.id}>
                {i.title}
                <span className="ml-2 text-(--text-muted)">{i.status}</span>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}

interface Trade {
  id: string;
  day: string;
  side: "buy" | "sell";
  symbol: string;
  name: string;
  shares: number;
  price: number;
  pnl: number | null;
  reason: string;
}

function SimBlock({ s, account }: { s: SimSummary; account: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="border-t border-(--gridline) pt-3 text-sm" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && setOpen(true)}>
      <summary className="cursor-pointer">
        {s.name}
        <span className="ml-2 text-xs text-(--text-muted)">
          總值 {money(s.equity)}，持股 {s.positions.length} 檔
        </span>
      </summary>
      <div className="mt-2 space-y-2 text-[13px] text-(--text-secondary)">
        <p>策略：{s.strategyName}{s.autoTrade ? "" : "（自動交易關閉）"}</p>
        {s.positions.length > 0 && (
          <ul className="space-y-0.5 tabular-nums">
            {s.positions.map((p) => (
              <li key={`${p.market}:${p.symbol}`}>
                {p.name} {p.symbol}：{p.shares.toLocaleString("en-US")} 股，均價 {num(p.avgCost)}，{p.buyDay} 買進
              </li>
            ))}
          </ul>
        )}
        {s.lastRunNote && <p>最近執行：{s.lastRunNote}</p>}
        <Link href={`/sim/${s.id}${account ? `?account=${encodeURIComponent(account)}` : ""}`} prefetch={false} className="inline-block text-(--accent)">
          開啟這個模擬倉 →
        </Link>
        {open && <Trades id={s.id} account={account} />}
      </div>
    </details>
  );
}

const TRADES_SHOWN = 10;

function Trades({ id, account }: { id: string; account: string | null }) {
  const { data, error, retry } = useJson<{ trades: Trade[] }>(`/api/strategy/sims/${id}${account ? `?account=${encodeURIComponent(account)}` : ""}`);
  if (!data) return <LoadState error={error} retry={retry} height="h-16" />;
  if (!data.trades.length) return <p>還沒有交易。</p>;
  return (
    <div>
      <p className="font-medium text-(--text-primary)">最近 {Math.min(TRADES_SHOWN, data.trades.length)} 筆交易</p>
      <ul className="mt-1 space-y-1">
        {data.trades.slice(0, TRADES_SHOWN).map((t) => (
          <li key={t.id}>
            <span className="tabular-nums">
              {t.day} {t.side === "buy" ? "買進" : "賣出"} {t.name} {t.shares.toLocaleString("en-US")} 股 @ {num(t.price)}
              {t.pnl != null && <span className={`ml-1 ${upDownCls(t.pnl)}`}>損益 {money(t.pnl)}</span>}
            </span>
            {t.reason && <span className="block text-xs text-(--text-muted)">{t.reason}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
