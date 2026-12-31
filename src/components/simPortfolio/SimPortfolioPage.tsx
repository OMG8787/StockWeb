"use client";

import Link from "next/link";
import { useState } from "react";
import { isConsProfile, type SimProfileId } from "@/lib/simPortfolio/profiles";
import type { SimPremarketPlan } from "@/lib/simPortfolio/types";
import MuseProposalPanel from "./MuseProposalPanel";
import SimCompareTable from "./SimCompareTable";
import SimProfileTabs from "./SimProfileTabs";
import MarkdownLite from "../MarkdownLite";
import NavChart from "./NavChart";
import SimArchiveSection from "./SimArchiveSection";
import AllocationBar from "./AllocationBar";
import SimPortfolioHoldingsTable from "./SimPortfolioHoldingsTable";
import HoldingBasisList from "./HoldingBasisList";
import SimLoadState from "./SimLoadState";
import { fmtTime, ntd, pct, simDisclaimer, tone, useSimPortfolio } from "./useSimPortfolio";

const card = "rounded-lg border border-(--gridline) bg-(--surface-1) p-4 sm:p-5";

/**
 * /portfolio 完整頁：成效、淨值走勢、持股表、AI 每日檢討、交易紀錄、規則與成交假設。
 * 2026-12-28：積極派／保守派／Muse 提案切換（網址 ?profile=conservative、?profile=muse 直接開）；上方路線比較、Muse 提案頁多「提案內容」。
 */
export default function SimPortfolioPage({ initialProfile = "aggressive" }: { initialProfile?: SimProfileId }) {
  const [profile, setProfile] = useState<SimProfileId>(initialProfile);
  const { data, failed, retry } = useSimPortfolio(undefined, profile);
  const change = (p: SimProfileId) => {
    setProfile(p);
    window.history.replaceState(null, "", p !== "aggressive" ? `/portfolio?profile=${p}` : "/portfolio");
  };
  const tabs = <SimProfileTabs value={profile} onChange={change} />;
  if (!data)
    return (
      <div className="space-y-5">
        {tabs}
        <SimLoadState failed={failed} onRetry={retry} />
      </div>
    );
  const cons = isConsProfile(data.profile ?? "aggressive");
  const muse = data.profile === "muse";
  const perf = data.perf;
  const r = data.rules;
  // 00631L 是 2026-10-07 才加的對照：舊資料沒有基準價，從第一次記到的那天起算；建倉當天就有的與其他對照同一天。
  const levFrom = data.base?.levFromDay && data.base.levFromDay !== data.startDay ? `${data.base.levFromDay} 起，晚於其他對照` : "自建倉當下";
  const signedPts = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        {tabs}
        <p className="text-[13px] text-(--text-secondary)">{data.profileSummary}</p>
      </div>
      <p className="rounded-md border border-(--gridline) bg-(--page-plane) px-3 py-2 text-[13px] leading-relaxed text-(--text-secondary)">
        ⚠️ {simDisclaimer(profile)}
      </p>
      <SimCompareTable />
      {muse && <MuseProposalPanel data={data} onChanged={retry} />}
      {!data.started || !perf ? (
        <section className={card}>
          <p className="text-sm text-(--text-secondary)">
            {!data.enabled
              ? "這個環境沒有設定資料庫，模擬投資組合未啟用。"
              : muse && !data.proposal
                ? "目前沒有提案，影子組合暫停。"
                : "還沒開始，下一個重點時點（09:30、11:00、12:30）自動建倉；之後盤中 09:00～13:25 每 30 分鐘連續檢查。"}
          </p>
        </section>
      ) : (
        <>
          <section className={card}>
            <h2 className="font-semibold">
              成效（{data.startDay} 起，初始 {ntd(data.initialCapital)} 元）
            </h2>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-3 sm:grid-cols-4">
              <Stat label="目前淨值" value={`${ntd(perf.nav)} 元`} />
              <Stat label="今日報酬" value={pct(perf.dayReturnPct)} cls={tone(perf.dayReturnPct)} />
              <Stat label="累計報酬" value={pct(perf.totalReturnPct)} cls={tone(perf.totalReturnPct)} />
              <Stat label="vs 0050（百分點）" value={signedPts(perf.vsEtfPct)} cls={tone(perf.vsEtfPct)} />
              <Stat label="同期 0050 買進持有（自建倉當下起算）" value={pct(perf.etfReturnPct)} cls={tone(perf.etfReturnPct)} />
              <Stat label="vs 00631L（百分點）" value={signedPts(perf.vsLevPct)} cls={tone(perf.vsLevPct)} />
              <Stat label={`同期 00631L 買進持有（2 倍槓桿，${levFrom}起算）`} value={pct(perf.levReturnPct)} cls={tone(perf.levReturnPct)} />
              <Stat label="同期加權指數（自建倉當下起算）" value={pct(perf.indexReturnPct)} cls={tone(perf.indexReturnPct)} />
              <Stat label="已實現損益" value={`${ntd(perf.realized)} 元`} cls={tone(perf.realized)} />
              <Stat label="未實現損益" value={`${ntd(perf.unrealized)} 元`} cls={tone(perf.unrealized)} />
              <Stat label="最大回撤" value={`${perf.maxDrawdownPct.toFixed(2)}%`} />
              <Stat label="已平倉勝率" value={perf.winRatePct == null ? "—（尚無平倉）" : `${perf.winRatePct}%`} />
              <Stat label="平均獎勵（報酬−大盤）" value={pct(perf.avgRewardPct)} cls={tone(perf.avgRewardPct)} />
              <Stat label="交易次數／現金" value={`${perf.tradeCount} 筆／${ntd(data.cash ?? 0)}`} />
            </div>
            {data.lastRun && (
              <p className="mt-3 text-[12px] text-(--text-muted)">
                最近一次執行：{fmtTime(data.lastRun.at)}｜{data.lastRun.note}
              </p>
            )}
            {data.tick && (
              <p className="mt-1 text-[12px] text-(--text-muted)">
                {data.tick.holiday
                  ? "今天非交易日，盤中不檢查。"
                  : `今天連續檢查 ${data.tick.count} 次（盤中每 30 分鐘；成交與未成交 ${data.tick.trades} 筆），最近一次 ${fmtTime(data.tick.lastAt)}｜${data.tick.note}`}
              </p>
            )}
          </section>

          {data.premarket && <PremarketCard plan={data.premarket} />}

          <section className={card}>
            <h2 className="font-semibold">累計報酬走勢</h2>
            <p className="mt-0.5 text-[12px] text-(--text-muted)">每個交易日一點（收盤後 14:35 那次為收盤淨值）；0050 與 00631L 只計價格、未含股利；00631L 是 2 倍槓桿 ETF，波動與損耗都比 0050 大，只當另一個對照。</p>
            <div className="mt-2">
              <NavChart points={data.nav ?? []} initialCapital={data.initialCapital} base={data.base ?? { etf: null, index: null, lev: null }} />
            </div>
          </section>

          <section className={card}>
            <h2 className="mb-2 font-semibold">目前持股（{data.holdings?.length ?? 0} 檔）</h2>
            {data.perf && <AllocationBar holdings={data.holdings ?? []} cash={data.cash ?? 0} nav={data.perf.nav} />}
            <div className="mt-4">
              <SimPortfolioHoldingsTable holdings={data.holdings ?? []} />
            </div>
            {!cons && <HoldingBasisList holdings={data.holdings ?? []} />}
            <p className="mt-2 text-[12px] text-(--text-muted)">未實現損益已扣假設現在賣出的手續費與證交稅（跟關注清單同一套算法）。</p>
          </section>

          {cons && (
            <section className={card}>
              <h2 className="font-semibold">最近一次決策{data.lastDecision ? `（${fmtTime(data.lastDecision.at)}）` : ""}</h2>
              {!data.lastDecision ? (
                <p className="mt-2 text-sm text-(--text-muted)">重點時點 09:30、11:00、12:30 判斷後會列出每一檔買或不買的原因（盤中每 30 分鐘的連續檢查只在有交易時記在交易紀錄）。</p>
              ) : (
                <div className="mt-2 space-y-3 text-[13px] leading-relaxed text-(--text-secondary)">
                  {data.lastDecision.notes.length > 0 && (
                    <ul className="list-disc pl-5">
                      {data.lastDecision.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                  <div>
                    <h3 className="font-medium text-(--text-primary)">持股</h3>
                    {data.lastDecision.holdings.length === 0 ? (
                      <p className="text-(--text-muted)">空手</p>
                    ) : (
                      <ul className="mt-1 space-y-0.5">
                        {data.lastDecision.holdings.map((h) => (
                          <li key={h.symbol}>
                            {h.name} <span className="text-(--text-muted)">{h.symbol}</span>：{h.why}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <h3 className="font-medium text-(--text-primary)">候選（AI 建議清單前 {data.candidateCount ?? 20} 檔，接近一年高點優先）</h3>
                    {data.lastDecision.candidates.length === 0 ? (
                      <p className="text-(--text-muted)">這個時點沒有候選</p>
                    ) : (
                      <ul className="mt-1 space-y-0.5">
                        {data.lastDecision.candidates.map((c) => (
                          <li key={c.symbol}>
                            {c.name} <span className="text-(--text-muted)">{c.symbol}</span>：{c.why}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {!cons && (
          <section className={card}>
            <h2 className="font-semibold">AI 每日檢討</h2>
            {(data.reviews ?? []).length === 0 ? (
              <p className="mt-2 text-sm text-(--text-muted)">每個交易日 14:35 收盤後寫一篇。</p>
            ) : (
              <div className="mt-2 space-y-4">
                {(data.reviews ?? []).slice(0, 5).map((rv) => (
                  <article key={rv.day} className="border-l-2 border-(--gridline) pl-3">
                    <div className="text-[12px] text-(--text-muted)">
                      {rv.day}｜{rv.usedAi ? `由 ${rv.model ?? "AI"} 撰寫` : "本站程式版（AI 暫時無法使用）"}
                    </div>
                    <div className="mt-1 text-sm leading-relaxed text-(--text-secondary)">
                      <MarkdownLite text={rv.text} />
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
          )}

          {(data.pending ?? []).length > 0 && (
            <section className={card}>
              <h2 className="mb-2 font-semibold">盤後定價委託中（{r.fixedFillTime} 以收盤價成交）</h2>
              <ul className="divide-y divide-(--gridline)">
                {(data.pending ?? []).map((p) => (
                  <li key={`${p.symbol}-${p.side}`} className="py-2 text-sm">
                    <span className={`mr-2 rounded px-1.5 text-[12px] ${p.side === "buy" ? "bg-(--price-up)/10 text-(--price-up)" : "bg-(--price-down)/10 text-(--price-down)"}`}>
                      {p.side === "buy" ? "委買" : "委賣"}
                    </span>
                    {p.name} <span className="text-(--text-muted)">{p.symbol}</span> {p.shares.toLocaleString("en-US")} 股（參考收盤價 {p.refPrice}）
                    <span className="ml-2 text-[12px] text-(--text-muted)">盤後定價委託，{r.fixedFillTime} 成交｜評等「{p.ratingLabel}」</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={card}>
            <h2 className="mb-2 font-semibold">交易紀錄</h2>
            {(data.trades ?? []).length === 0 ? (
              <p className="text-sm text-(--text-muted)">還沒有交易。</p>
            ) : (
              <ul className="divide-y divide-(--gridline)">
                {(data.trades ?? []).map((t, i) => (
                  <li key={`${t.at}-${t.symbol}-${i}`} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span
                        className={`rounded px-1.5 text-[12px] ${
                          t.status === "rejected"
                            ? "bg-(--page-plane) text-(--text-muted)"
                            : t.side === "buy"
                              ? "bg-(--price-up)/10 text-(--price-up)"
                              : "bg-(--price-down)/10 text-(--price-down)"
                        }`}
                      >
                        {t.status === "rejected" ? (t.side === "buy" ? "未買到" : "未賣出") : t.side === "buy" ? "買進" : "賣出"}
                      </span>
                      <Link href={`/stock/${t.symbol}?market=TW`} className="font-medium hover:text-(--accent)">
                        {t.name} <span className="text-(--text-muted)">{t.symbol}</span>
                      </Link>
                      {t.status === "rejected" ? (
                        <span className="text-(--text-secondary)">
                          {t.shares.toLocaleString("en-US")} 股｜{t.rejectReason ?? "未成交"}
                        </span>
                      ) : (
                        <span className="tabular-nums">
                          {t.shares.toLocaleString("en-US")} 股 @ {t.price}（{ntd(t.amount)} 元，費用 {ntd(t.fee)}）
                        </span>
                      )}
                      {t.side === "sell" && t.status !== "rejected" && (
                        <span className={`tabular-nums ${tone(t.realized)}`}>
                          已實現 {ntd(t.realized ?? 0)}（{pct(t.realizedPct)}，大盤 {pct(t.indexPct)}，獎勵 {pct(t.reward)}）
                        </span>
                      )}
                      <span className="ml-auto text-[12px] text-(--text-muted) tabular-nums">{fmtTime(t.at)}</span>
                    </div>
                    <p className="mt-0.5 text-[13px] text-(--text-secondary)">
                      評等「{t.ratingLabel}」｜{t.reason}
                    </p>
                    {t.basis && <p className="mt-0.5 text-[12px] text-(--text-muted)">成交依據：{t.basis}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {!cons && data.started && data.startDay && <SimArchiveSection startDay={data.startDay} />}

      <section className={card}>
        <h2 className="font-semibold">規則（程式決定，AI 不參與買賣）</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-(--text-secondary)">
          <li>
            執行時點（台北時間平日）：{r.slots.map((s) => `${s.label}（${s.fill}）`).join("、")}；同一時點一天只執行一次，非交易日不交易。
          </li>
          {cons && (data.ruleNotes ?? []).map((n) => <li key={n}>{n}</li>)}
          {cons && <li>新買進每檔約淨值 {r.newPositionPct}%，最多 {r.maxPositions} 檔、單檔上限 {r.maxPositionPct}%、可分批加碼時每次最多 {r.addPositionPct}%，單筆低於 {ntd(r.minTradeAmount)} 元不做。</li>}
          {!cons && <li>
            買進：候選＝當時「今日建議」名單中評等為「建議買進」的台股，依名單順序；每檔約淨值 {r.newPositionPct}%，最多 {r.maxPositions} 檔，單筆低於{" "}
            {ntd(r.minTradeAmount)} 元不做。
          </li>}
          <li>
            成交：盤中買進用最佳賣價、賣出用最佳買價（讀不到五檔才用最近成交價）；現價＝漲停且賣方無掛單（漲停鎖死）買不到、現價＝跌停且買方無掛單（跌停鎖死）賣不掉；
            舊版 13:35 盤後定價委託的紀錄是 {r.fixedFillTime} 以收盤價成交（已取消這個時點）；單筆最多成交當日成交量的{" "}
            {r.maxVolumeSharePct}%，超過部分成交；讀不到五檔與漲跌停價時退回保守規則（漲跌幅 ≥ {r.limitLockPct}% 視為鎖死）。未成交的單記在交易紀錄並寫明原因，不續掛，下一個時點重新評估。
          </li>
          {!cons && <li>
            持有中：重點時點（09:30、11:00、12:30）重讀本站評等並套上成本（停利）——「建議出場」全賣、「建議減碼」先賣一半（只減一次）、「可分批加碼」每次最多加 {r.addPositionPct}%、單檔上限{" "}
            {r.maxPositionPct}%。盤中每 30 分鐘的連續檢查只看價格：現價跌破「持有中出場價」就全部賣出、停利紀律（買進後曾賺 8% 以上又跌回成本以下）先賣一半；有空位就依名單買進。評等轉弱的賣出只在重點時點判斷，避免評等盤中忽上忽下造成來回交易。當天買的不因評等當天賣（停損除外）、當天賣的不買回。
          </li>}
          <li>
            成本：手續費買賣各 {r.buyFeeRate}%、賣出證交稅 {r.sellTaxRate}%（ETF 0.1%），逐項無條件捨去到元；股數以 1 股為單位（整張以外用零股），未計滑價與最低手續費。
          </li>
          {!cons && <li>
            學習：每筆交易依據的評等記進評等紀錄（來源「AI模擬投資組合」），由每日學習工作算 1／5／20 日獎勵；平倉時另算「扣成本報酬 − 同期加權指數」獎勵；每天收盤後 AI
            依這些數字寫檢討並存進學習紀錄。
          </li>}
          <li>對照組：{r.benchmark} 與加權指數從第一次建倉當下的價格起算（不是當天開盤或昨收，所以第一天會跟當日漲跌幅不同；0050 只計價格、未含股利）。</li>
          <li>
            {r.leveragedBenchmark}（元大台灣50正2）是 2 倍槓桿 ETF、只計價格（未含股利），2026-10-07 起新增為第三個對照；基準價從第一次記到的那天起算（舊資料沒有更早的基準價，所以
            {data.base?.levFromDay ?? "第一次記到的那天"}之前的走勢不畫、報酬不回推）。槓桿 ETF 每日重設槓桿，長期報酬不等於 0050 的 2 倍，比較時請留意。
          </li>
        </ul>
      </section>
    </div>
  );
}

/** 今天 08:30 的盤前名單（不成交；參考價＝前一日收盤）。 */
function PremarketCard({ plan }: { plan: SimPremarketPlan }) {
  return (
    <section className={card}>
      <h2 className="font-semibold">今日盤前名單（{fmtTime(plan.at)}，不成交）</h2>
      <p className="mt-0.5 text-[12px] text-(--text-muted)">08:30 依今日名單與持股試算，參考前一日收盤價；09:00 開盤後由連續檢查用即時價實際成交，價格與股數可能不同。</p>
      <div className="mt-2 space-y-2 text-[13px] leading-relaxed text-(--text-secondary)">
        <div>
          <h3 className="font-medium text-(--text-primary)">預計買進（{plan.buys.length}）</h3>
          {plan.buys.length === 0 ? (
            <p className="text-(--text-muted)">沒有</p>
          ) : (
            <ul className="mt-1 space-y-0.5">
              {plan.buys.map((b) => (
                <li key={b.symbol}>
                  {b.name} <span className="text-(--text-muted)">{b.symbol}</span>：約 {b.shares.toLocaleString("en-US")} 股 @ {b.price}（約 {ntd(b.amount)} 元）｜{b.why}
                </li>
              ))}
            </ul>
          )}
        </div>
        {plan.sells.length > 0 && (
          <div>
            <h3 className="font-medium text-(--text-primary)">預計賣出（{plan.sells.length}）</h3>
            <ul className="mt-1 space-y-0.5">
              {plan.sells.map((x) => (
                <li key={x.symbol}>
                  {x.name} <span className="text-(--text-muted)">{x.symbol}</span>：{x.shares.toLocaleString("en-US")} 股｜{x.why}
                </li>
              ))}
            </ul>
          </div>
        )}
        {plan.holdings.length > 0 && (
          <div>
            <h3 className="font-medium text-(--text-primary)">持股出場價</h3>
            <ul className="mt-1 space-y-0.5">
              {plan.holdings.map((h) => (
                <li key={h.symbol}>
                  {h.name} <span className="text-(--text-muted)">{h.symbol}</span>：{h.why}
                </li>
              ))}
            </ul>
          </div>
        )}
        {plan.candidates.length > 0 && (
          <details>
            <summary className="cursor-pointer text-(--text-muted)">其他候選與不買的原因（{plan.candidates.length}）</summary>
            <ul className="mt-1 space-y-0.5">
              {plan.candidates.map((c) => (
                <li key={c.symbol}>
                  {c.name} <span className="text-(--text-muted)">{c.symbol}</span>：{c.why}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}

function Stat({ label, value, cls = "" }: { label: string; value: string; cls?: string }) {
  return (
    <div className="rounded-md bg-(--page-plane) px-3 py-2">
      <div className="text-[12px] text-(--text-muted)">{label}</div>
      <div className={`mt-0.5 text-[15px] font-semibold tabular-nums sm:text-base ${cls}`}>{value}</div>
    </div>
  );
}
