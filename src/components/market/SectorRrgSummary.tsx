import LiveMascot from "@/components/mascot/LiveMascot";
import { fmtFlowAmount, RRG_PLAN_BACKTEST_NOTE, type RrgConclusion, type RrgPlanItem, type RrgSector, type RrgSummary } from "@/lib/market/rrgSummary";
import { RRG_QUADRANT_LABEL, RRG_QUADRANT_PLAIN, RRG_WINDOW } from "@/lib/market/rrg";
import { fmtPct, pctTextClass } from "./marketFormat";

/** 類股輪動的文字部分：上方白話結論、下方強弱／資金／布局統整。內容全部來自 API 的 summary（lib/market/rrgSummary.ts）。 */

const CARD = "rounded-xl border border-(--gridline) p-3";
const CONCLUSION_ICON: Record<RrgConclusion["key"], string> = { strongest: "🏆", rising: "📈", fading: "📉", weakest: "🐢" };

function NameButton({ name, onPick }: { name: string; onPick: (name: string) => void }) {
  return (
    <button type="button" onClick={() => onPick(name)} className="font-semibold underline decoration-dotted underline-offset-2" title="在圖上標出這個類股">
      {name}
    </button>
  );
}

export function RrgConclusions({ summary, onPick }: { summary: RrgSummary; onPick: (name: string) => void }) {
  return (
    <div className="mt-3">
      <LiveMascot mood="calm" line={summary.headline} market="TW" size="sm" />
      <ul className="mt-2 grid gap-2 sm:grid-cols-2" aria-label="白話結論">
        {summary.conclusions.map((c) => (
          <li key={c.key} className={CARD}>
            <p className="text-sm">
              <span aria-hidden>{CONCLUSION_ICON[c.key]} </span>
              <span className="font-bold">{c.title}：</span>
              {c.items.length === 0
                ? "目前沒有類股在這一區"
                : c.items.map((s, i) => (
                    <span key={s.name}>
                      {i > 0 && "、"}
                      <NameButton name={s.name} onPick={onPick} />
                    </span>
                  ))}
            </p>
            <p className="mt-0.5 text-xs text-(--text-muted)">{c.reason}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Ranking({ title, rows, empty, onPick }: { title: string; rows: RrgSector[]; empty: string; onPick: (name: string) => void }) {
  return (
    <div className={CARD}>
      <p className="text-sm font-bold">{title}</p>
      {rows.length === 0 && <p className="mt-1 text-xs text-(--text-muted)">{empty}</p>}
      <ol className="mt-1 space-y-1">
        {rows.map((s, i) => (
          <li key={s.name} className="text-sm">
            <span className="text-(--text-muted)">{i + 1}. </span>
            <NameButton name={s.name} onPick={onPick} />
            <span className="ml-1 text-xs text-(--text-secondary) tabular-nums">
              相對強度 {s.ratio.toFixed(2)}（週變化 {s.ratioChange > 0 ? "+" : ""}
              {s.ratioChange.toFixed(2)}）・指數週 <span className={pctTextClass(s.weekChangePercent)}>{fmtPct(s.weekChangePercent, 1)}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Flow({ title, rows, onPick }: { title: string; rows: RrgSector[]; onPick: (name: string) => void }) {
  return (
    <div className={CARD}>
      <p className="text-sm font-bold">{title}</p>
      {rows.length === 0 && <p className="mt-1 text-xs text-(--text-muted)">沒有金額明顯的類股</p>}
      <ol className="mt-1 space-y-1">
        {rows.map((s, i) => (
          <li key={s.name} className="text-sm">
            <span className="text-(--text-muted)">{i + 1}. </span>
            <NameButton name={s.name} onPick={onPick} />
            <span className="ml-1 text-xs text-(--text-secondary) tabular-nums">
              法人 <span className={pctTextClass(s.netAmount)}>{fmtFlowAmount(s.netAmount ?? 0)}</span>・成交比重 {s.turnoverShare?.toFixed(1)}%・{RRG_QUADRANT_LABEL[s.quadrant]}
              （{RRG_QUADRANT_PLAIN[s.quadrant]}）
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Plan({ title, rows, empty, onPick }: { title: string; rows: RrgPlanItem[]; empty: string; onPick: (name: string) => void }) {
  return (
    <div className={CARD}>
      <p className="text-sm font-bold">{title}</p>
      {rows.length === 0 && <p className="mt-1 text-xs text-(--text-muted)">{empty}</p>}
      <ul className="mt-1 space-y-1.5">
        {rows.map((s) => (
          <li key={s.name} className="text-sm">
            <NameButton name={s.name} onPick={onPick} />
            <p className="text-xs text-(--text-secondary)">{s.reason}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RrgBreakdown({ summary, onPick }: { summary: RrgSummary; onPick: (name: string) => void }) {
  const { funds, plan } = summary;
  return (
    <div className="mt-4 space-y-4">
      <section>
        <h3 className="text-base font-bold">現在誰強誰弱</h3>
        <p className="mt-0.5 text-xs text-(--text-muted)">相對強度 100＝跟大盤比的強弱等於這個類股近 {RRG_WINDOW} 週的平常水準，越高代表最近相對大盤走強（不等於累積漲幅贏大盤）；週變化＝跟前一週比。</p>
        <div className="mt-2 grid gap-2 lg:grid-cols-2">
          <Ranking title="強勢類股（相對大盤走強）" rows={summary.strong} empty="目前沒有相對大盤走強的類股" onPick={onPick} />
          <Ranking title="弱勢類股（相對大盤走弱）" rows={summary.weak} empty="目前沒有相對大盤走弱的類股" onPick={onPick} />
        </div>
      </section>
      <section>
        <h3 className="text-base font-bold">資金在哪裡</h3>
        <p className="mt-0.5 text-xs text-(--text-muted)">
          {funds.note}
          {funds.instiDate && ` 法人資料到 ${funds.instiDate}。`}
        </p>
        {funds.available && (
          <div className="mt-2 grid gap-2 lg:grid-cols-2">
            <Flow title="資金流入（法人買超）" rows={funds.inflow} onPick={onPick} />
            <Flow title="資金流出（法人賣超）" rows={funds.outflow} onPick={onPick} />
          </div>
        )}
      </section>
      <section>
        <h3 className="text-base font-bold">往哪裡布局（參考）</h3>
        <p className="mt-1 text-xs text-(--text-muted)">{RRG_PLAN_BACKTEST_NOTE}</p>
        <div className="mt-2 grid gap-2 lg:grid-cols-3">
          <Plan title="🟢 優先布局" rows={plan.priority} empty="目前沒有強度、動能、資金三者同向的類股" onPick={onPick} />
          <Plan title="🟡 觀察等待" rows={plan.watch} empty="目前沒有需要觀察的類股" onPick={onPick} />
          <Plan title="🔴 避開" rows={plan.avoid} empty="目前沒有走勢轉差又遭法人賣超的類股" onPick={onPick} />
        </div>
        <ul className="mt-2 list-disc pl-5 text-xs text-(--text-muted)">
          {[...plan.rules, ...summary.risks].map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
