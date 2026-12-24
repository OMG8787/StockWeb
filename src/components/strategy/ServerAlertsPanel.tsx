"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { btnGhost, btnPrimary, cardCls, inputCls } from "@/components/auth/ui";
import { api, type ParamDef } from "@/components/strategy/api";
import { SERVER_HITS_EVENT, SERVER_RULES_EVENT } from "@/components/strategy/AlertWatcher";
import { hitTone, type ServerHit } from "@/lib/strategy/alertFormat";

/**
 * 伺服器警示（/strategies/alerts 最上面那區）：規則存在帳號資料庫、由伺服器排程檢查，不用開著網頁；
 * 觸發紀錄也在資料庫，換裝置看得到。規則種類、參數範圍都由 API 回傳（唯一來源 serverAlertKinds.ts），這裡不另寫一份。
 */

interface KindInfo {
  kind: string;
  label: string;
  timing: string;
  when: string;
  params: Array<ParamDef & { required?: boolean }>;
}
type Status = "fired" | "met" | "not_met" | "no_data" | "waiting";
interface Rule {
  id: string;
  symbol: string;
  name: string;
  kind: string;
  params: Record<string, number | string>;
  enabled: boolean;
  rearm: boolean;
  note: string;
  summary: string;
  checks: Array<{ symbol: string; status: Status; detail: string; checkedAt: string | null; dataDate: string }>;
}
interface EvalSummary {
  at: string;
  source: "cron" | "manual";
  note?: string;
}
interface ListRes {
  rules: Rule[];
  lastEval: EvalSummary | null;
  kinds: KindInfo[];
  limits: { maxRules: number; maxFiresPerDay: number; noteMax: number; allHoldingsSymbol: string };
}
interface Draft {
  id?: string;
  symbol: string;
  kind: string;
  params: Record<string, string>;
  rearm: boolean;
  note: string;
}
interface HitFilter {
  symbol: string;
  from: string;
  to: string;
}

const STATUS: Record<Status, { text: string; cls: string }> = {
  fired: { text: "已觸發", cls: "border-(--accent) text-(--accent)" },
  met: { text: "條件成立，已通知過", cls: "border-(--accent) text-(--accent)" },
  not_met: { text: "未達條件", cls: "border-(--gridline) text-(--text-muted)" },
  no_data: { text: "沒有資料", cls: "border-(--gridline) text-(--text-secondary)" },
  waiting: { text: "等今天的資料", cls: "border-(--gridline) text-(--text-secondary)" },
};
const TONE_DOT = { buy: "var(--price-up)", sell: "var(--price-down)", info: "var(--accent)" } as const;
const API = "/api/strategy/alerts/server";
const HITS_SHOWN = 50;

const defaultsOf = (k: KindInfo | undefined): Record<string, string> =>
  Object.fromEntries((k?.params ?? []).map((p) => [p.key, p.type === "number" && p.required ? "" : String(p.default)]));

export default function ServerAlertsPanel() {
  const [data, setData] = useState<ListRes | null>(null);
  const [hits, setHits] = useState<ServerHit[] | null>(null);
  const [filter, setFilter] = useState<HitFilter>({ symbol: "", from: "", to: "" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadRules = useCallback(async () => {
    try {
      setData(await api<ListRes>(API));
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    }
  }, []);
  const loadHits = useCallback(async (f: HitFilter) => {
    const q = new URLSearchParams({ limit: String(HITS_SHOWN) });
    if (f.symbol.trim()) q.set("symbol", f.symbol.trim());
    if (f.from) q.set("from", f.from);
    if (f.to) q.set("to", f.to);
    try {
      setHits((await api<{ hits: ServerHit[] }>(`${API}/hits?${q}`)).hits);
    } catch (e) {
      setHits([]);
      setMsg({ ok: false, text: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadRules(), 0);
    return () => clearTimeout(t);
  }, [loadRules]);
  useEffect(() => {
    // 篩選欄位打字時等 400 毫秒再查，不要每個字都打一次 API
    const t = setTimeout(() => void loadHits(filter), 400);
    const onHits = () => {
      void loadHits(filter);
      void loadRules();
    };
    window.addEventListener(SERVER_HITS_EVENT, onHits);
    return () => {
      clearTimeout(t);
      window.removeEventListener(SERVER_HITS_EVENT, onHits);
    };
  }, [filter, loadHits, loadRules]);

  /** 改規則、評估都走這裡：完成後重新讀清單，並叫全站監看器立刻看有沒有新觸發 */
  async function act(fn: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      await loadRules();
      window.dispatchEvent(new Event(SERVER_RULES_EVENT));
      setMsg({ ok: true, text });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const kinds = data?.kinds ?? [];
  const kindOf = (k: string) => kinds.find((x) => x.kind === k);
  const newDraft = (): Draft => ({ symbol: "", kind: kinds[0]?.kind ?? "", params: defaultsOf(kinds[0]), rearm: false, note: "" });
  const editDraft = (r: Rule): Draft => ({
    id: r.id,
    symbol: r.symbol,
    kind: r.kind,
    params: Object.fromEntries(Object.entries(r.params).map(([k, v]) => [k, String(v)])),
    rearm: r.rearm,
    note: r.note,
  });

  async function saveDraft(d: Draft) {
    const ok = await act(async () => {
      const { rule } = await api<{ rule: Rule }>(API, { body: d, busyText: "儲存警示規則…" });
      return `已儲存：${rule.symbol === data?.limits.allHoldingsSymbol ? "所有持股" : `${rule.symbol} ${rule.name}`}。下一次檢查時段就會開始判斷，也可以按「立即評估一次」。`;
    });
    if (ok) setDraft(null);
  }
  const toggle = (r: Rule, enabled: boolean) =>
    act(async () => {
      await api(API, { body: { id: r.id, enabled } });
      return enabled ? "已啟用" : "已停用";
    });
  const remove = async (r: Rule) => {
    if (!window.confirm(`刪除「${r.summary}」？觸發紀錄會保留。`)) return;
    await act(async () => {
      await api(`${API}?id=${encodeURIComponent(r.id)}`, { method: "DELETE" });
      return "已刪除";
    });
  };
  const runNow = () =>
    act(async () => {
      const { result } = await api<{ result: { note: string } }>(`${API}/run`, { method: "POST", busyText: "用最新資料檢查所有規則…" });
      await loadHits(filter);
      return `已評估：${result.note}`;
    });

  const full = !!data && data.rules.length >= data.limits.maxRules;

  return (
    <section className={`${cardCls} space-y-4 !p-4 sm:!p-5`}>
      <div className="space-y-1">
        <h2 className="font-semibold">🛎️ 伺服器警示（不用開網頁也會檢查）</h2>
        <p className="text-xs text-(--text-muted)">
          價位、漲跌、均線、RSI、停損、ETF 折溢價在盤中每 5 分鐘檢查一次；法人連買、融資暴增在盤後資料公布後各檢查一次。觸發會寫進下面的紀錄（保留 30 天以上，換裝置也看得到）；開著網站時會跳通知，沒開的話下次打開會補通知。目前還沒有手機推播。
        </p>
      </div>
      {msg && (
        <p role="status" className={`text-sm break-words ${msg.ok ? "text-(--price-down)" : "text-(--price-up)"}`}>
          {msg.text}
        </p>
      )}

      {!data ? (
        <p className="text-sm text-(--text-muted)">載入中…</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btnPrimary} disabled={busy || full} onClick={() => {
                setMsg(null);
                setDraft(draft && !draft.id ? null : newDraft());
              }}>
              ＋ 新增警示
            </button>
            <button type="button" className={btnGhost} disabled={busy || !data.rules.some((r) => r.enabled)} onClick={runNow}>
              立即評估一次
            </button>
            <span className="text-xs text-(--text-muted)">
              {data.rules.length}／{data.limits.maxRules} 條
            </span>
          </div>

          {draft && !draft.id && <RuleForm draft={draft} kinds={kinds} limits={data.limits} busy={busy} onChange={setDraft} onSave={saveDraft} onCancel={() => setDraft(null)} />}

          {data.rules.length === 0 && !draft && <p className="text-sm text-(--text-muted)">還沒有伺服器警示。例如：2330 跌破 20 日均線、所有持股跌破成本 10%、0050 溢價超過 2%。</p>}
          <ul className="space-y-2">
            {data.rules.map((r) => (
              <li key={r.id} className="rounded-md border border-(--gridline) p-3 text-sm">
                <div className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={r.enabled} disabled={busy} aria-label={`啟用 ${r.summary}`} onChange={(e) => void toggle(r, e.target.checked)} />
                  <div className={`min-w-0 flex-1 space-y-1 ${r.enabled ? "" : "opacity-60"}`}>
                    <div className="font-medium break-words">{r.summary}</div>
                    <div className="text-xs text-(--text-muted)">
                      {kindOf(r.kind)?.when}
                      {r.rearm && `・條件解除後會再通知（一天最多 ${data.limits.maxFiresPerDay} 次）`}
                      {r.note && `・${r.note}`}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
                    <button type="button" className={`${btnGhost} text-xs`} disabled={busy} onClick={() => setDraft(draft?.id === r.id ? null : editDraft(r))}>
                      修改
                    </button>
                    <button type="button" className={`${btnGhost} text-xs`} disabled={busy} onClick={() => void remove(r)}>
                      刪除
                    </button>
                  </div>
                </div>
                <div className={`mt-1.5 space-y-1 sm:pl-5 ${r.enabled ? "" : "opacity-60"}`}>
                  {r.checks.length === 0 && <div className="text-xs text-(--text-muted)">還沒檢查過</div>}
                  {r.checks.map((c) => (
                    <div key={c.symbol} className="text-xs break-words text-(--text-secondary)">
                      <span className={`mr-1.5 inline-block rounded-full border px-2 py-0.5 ${STATUS[c.status].cls}`}>{STATUS[c.status].text}</span>
                      {r.symbol === data.limits.allHoldingsSymbol && <b>{c.symbol} </b>}
                      {c.detail}
                      {c.checkedAt && <span className="text-(--text-muted)">（{new Date(c.checkedAt).toLocaleString("zh-TW", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 檢查）</span>}
                    </div>
                  ))}
                </div>
                {draft?.id === r.id && (
                  <div className="mt-3">
                    <RuleForm draft={draft} kinds={kinds} limits={data.limits} busy={busy} onChange={setDraft} onSave={saveDraft} onCancel={() => setDraft(null)} />
                  </div>
                )}
              </li>
            ))}
          </ul>

          {data.lastEval && (
            <p className="text-xs break-words text-(--text-muted)">
              最近一次檢查 {data.lastEval.at}（{data.lastEval.source === "manual" ? "手動" : "自動"}）：{data.lastEval.note}
            </p>
          )}

          <div className="space-y-2 border-t border-(--gridline) pt-3">
            <h3 className="text-sm font-semibold">📋 觸發紀錄</h3>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <input value={filter.symbol} onChange={(e) => setFilter({ ...filter, symbol: e.target.value })} placeholder="代號（空白＝全部）" aria-label="篩選代號" className={`${inputCls} col-span-2 !py-1 sm:!w-40`} />
              <input type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} aria-label="從哪一天" className={`${inputCls} min-w-0 !py-1 sm:!w-auto`} />
              <input type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} aria-label="到哪一天" className={`${inputCls} min-w-0 !py-1 sm:!w-auto`} />
            </div>
            {hits === null ? (
              <p className="text-xs text-(--text-muted)">載入中…</p>
            ) : hits.length === 0 ? (
              <p className="text-xs text-(--text-muted)">{filter.symbol || filter.from || filter.to ? "這個條件沒有觸發紀錄。" : "還沒有觸發紀錄。"}</p>
            ) : (
              <ul className="max-h-80 space-y-1.5 overflow-y-auto text-sm">
                {hits.map((h) => (
                  <li key={h.id} className="flex gap-2 border-b border-(--gridline) pb-1.5 last:border-0">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: TONE_DOT[hitTone(h.kind)] }} />
                    <span className="min-w-0 break-words">
                      <Link href={`/stock/${h.symbol}?market=TW`} prefetch={false} className="hover:underline">
                        {h.message}
                      </Link>
                      <span className="block text-xs text-(--text-muted)">
                        {h.at}・規則「{h.rule}」
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {hits?.length === HITS_SHOWN && <p className="text-xs text-(--text-muted)">只列最近 {HITS_SHOWN} 筆，要看更早的請用代號或日期篩選。</p>}
          </div>
        </>
      )}
    </section>
  );
}

function RuleForm({
  draft,
  kinds,
  limits,
  busy,
  onChange,
  onSave,
  onCancel,
}: {
  draft: Draft;
  kinds: KindInfo[];
  limits: ListRes["limits"];
  busy: boolean;
  onChange: (d: Draft) => void;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}) {
  const k = kinds.find((x) => x.kind === draft.kind);
  const allHoldings = draft.symbol === limits.allHoldingsSymbol;
  const setParam = (key: string, v: string) => onChange({ ...draft, params: { ...draft.params, [key]: v } });
  return (
    <form
      className="space-y-3 rounded-md bg-(--surface-2) p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="block font-medium">什麼時候通知</span>
          <select
            value={draft.kind}
            className={inputCls}
            onChange={(e) => {
              const kind = e.target.value;
              onChange({ ...draft, kind, params: defaultsOf(kinds.find((x) => x.kind === kind)), symbol: allHoldings && kind !== "stop_loss" ? "" : draft.symbol });
            }}
          >
            {kinds.map((x) => (
              <option key={x.kind} value={x.kind}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <div className="space-y-1 text-sm">
          <label className="block space-y-1">
            <span className="block font-medium">股票代號</span>
            <input
              value={allHoldings ? "" : draft.symbol}
              disabled={allHoldings}
              required={!allHoldings}
              maxLength={6}
              placeholder={allHoldings ? "所有持股" : draft.kind === "etf_premium" ? "ETF 代號，例如 0050" : "例如 2330"}
              onChange={(e) => onChange({ ...draft, symbol: e.target.value.trim().toUpperCase() })}
              className={inputCls}
            />
          </label>
          {draft.kind === "stop_loss" && (
            <label className="flex items-start gap-1.5 text-xs">
              <input type="checkbox" className="mt-0.5" checked={allHoldings} onChange={(e) => onChange({ ...draft, symbol: e.target.checked ? limits.allHoldingsSymbol : "" })} />
              所有持股（關注清單裡有填成本的台股，之後新增的也算）
            </label>
          )}
        </div>
        {k?.params.map((p) => (
          <label key={p.key} className="space-y-1 text-sm">
            <span className="block font-medium">
              {p.label}
              {p.type === "number" && p.unit ? `（${p.unit}）` : ""}
            </span>
            {p.type === "select" ? (
              <select value={draft.params[p.key] ?? p.default} onChange={(e) => setParam(p.key, e.target.value)} className={inputCls}>
                {p.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input type="number" inputMode="decimal" required min={p.min} max={p.max} step="any" value={draft.params[p.key] ?? ""} onChange={(e) => setParam(p.key, e.target.value)} className={inputCls} />
            )}
          </label>
        ))}
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className="block font-medium">備註（可不填）</span>
          <input value={draft.note} maxLength={limits.noteMax} onChange={(e) => onChange({ ...draft, note: e.target.value })} className={inputCls} />
        </label>
      </div>
      <p className="text-xs text-(--text-muted)">{k?.when}；同一條規則一天只通知一次。</p>
      {k?.timing === "intraday" && (
        <label className="flex items-start gap-1.5 text-xs">
          <input type="checkbox" className="mt-0.5" checked={draft.rearm} onChange={(e) => onChange({ ...draft, rearm: e.target.checked })} />
          條件解除後再次成立也通知（一天最多 {limits.maxFiresPerDay} 次）
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={busy}>
          {draft.id ? "儲存修改" : "建立警示"}
        </button>
        <button type="button" className={btnGhost} disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}
