"use client";

import { useCallback, useEffect, useState } from "react";
import { btnGhost, btnPrimary, cardCls, inputCls, sendJson } from "@/components/auth/ui";
import type { AiOrderOverview, AiTestResult } from "@/lib/ai/aiOrderAdmin";
import AiKeysPanel from "./AiKeysPanel";
import type { AiOrderEntry } from "@/lib/ai/aiOrder";
import type { ProviderId } from "@/lib/ai/providerHealth";

const API = "/api/admin/ai-order";

/** 恢復時間（台北時間 HH:mm，跨日加「明天」）。 */
function resetLabel(ms: number): string {
  const fmt = (d: Date) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return fmt(new Date(ms));
}

/**
 * /admin「🤖 AI 排序」：照 FonegleWeb「🔢 AI 使用順序」。可上下調整、加入（家＋模型＋金鑰）、移除、🧪 測試每一項、
 * ↺ 回到自動排序；顯示「⏸ 金鑰N 額度用完，幾點恢復」。只有系統管理員（API 會再檢查）。
 */
export default function AiOrderPanel() {
  const [data, setData] = useState<AiOrderOverview | null>(null);
  const [draft, setDraft] = useState<AiOrderEntry[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tests, setTests] = useState<Record<number, AiTestResult[] | "running">>({});
  const [add, setAdd] = useState<{ provider: ProviderId; model: string; key: string }>({ provider: "gemini", model: "", key: "" });

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch(API, { cache: "no-store" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? `讀取失敗（${res.status}）`);
      setData(d as AiOrderOverview);
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const list: AiOrderEntry[] = draft ?? data?.entries.map(({ provider, model, key }) => ({ provider, ...(model ? { model } : {}), ...(key ? { key } : {}) })) ?? [];
  const dirty = draft !== null;
  const edit = (next: AiOrderEntry[]) => {
    setDraft(next);
    setTests({});
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = list.slice();
    [next[i], next[j]] = [next[j], next[i]];
    edit(next);
  };
  const act = async (body: unknown) => {
    setBusy(true);
    setError("");
    try {
      setData(await sendJson<AiOrderOverview>(API, body));
      setDraft(null);
      setTests({});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const test = async (i: number) => {
    setTests((t) => ({ ...t, [i]: "running" }));
    try {
      const r = await sendJson<{ results: AiTestResult[] }>(API, { action: "test", entry: list[i] });
      setTests((t) => ({ ...t, [i]: r.results }));
    } catch (e) {
      setTests((t) => ({ ...t, [i]: [{ key: 0, ok: false, ms: 0, error: (e as Error).message }] }));
    }
  };
  const labelOf = (p: ProviderId) => data?.providers.find((x) => x.id === p)?.label ?? p;
  const keyCountOf = (p: ProviderId) => data?.providers.find((x) => x.id === p)?.keyCount ?? 0;
  const savedEntry = (i: number) => (!dirty ? data?.entries[i] : undefined);

  return (
    <div className="space-y-4">
      {/* 新增／刪除金鑰後重抓順序（各家金鑰數會變） */}
      <AiKeysPanel onChanged={() => void load()} />
      <div className={cardCls}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">🔢 AI 使用順序</h2>
          <span className="rounded-full border border-(--gridline) px-2 py-0.5 text-xs">
            {dirty ? "未儲存的自訂順序" : data?.mode === "custom" ? "自訂" : "自動排序（預設）"}
          </span>
          {data?.updatedBy && !dirty && <span className="text-xs text-(--text-muted)">最後調整：{data.updatedBy} {data.updatedAt}</span>}
          <button type="button" className={`${btnGhost} ml-auto`} onClick={() => void load()} disabled={busy}>
            🔄 重新整理
          </button>
        </div>
        <p className="mt-2 text-xs text-(--text-secondary)">
          從第 1 項開始試，失敗（金鑰錯誤、找不到模型、額度用完、服務忙碌）就換下一項。沒指定金鑰＝全部金鑰依序。撞到「今日額度用完」的那一把，到重置時間前直接跳過（Gemini＝美西午夜，台灣下午 3 點／冬令 4 點；其他家＝台灣午夜）。
        </p>
        {error && <p className="mt-2 rounded-md border border-(--price-up) px-3 py-2 text-sm text-(--price-up)">⚠️ {error}</p>}
        {!data && !error && <p className="mt-2 text-sm text-(--text-muted)">載入中…</p>}

        <ol className="mt-3 space-y-2">
          {list.map((e, i) => {
            const t = tests[i];
            const saved = savedEntry(i);
            return (
              <li key={`${i}:${e.provider}:${e.model ?? ""}:${e.key ?? ""}`} className="rounded-md border border-(--gridline) px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-6 text-(--text-muted)">{i + 1}.</span>
                  <span className="font-semibold">{labelOf(e.provider)}</span>
                  <span className="text-(--text-secondary)">{e.model || "預設模型"}</span>
                  <span className="text-xs text-(--text-muted)">{e.key ? `只用金鑰${e.key}` : `全部金鑰依序（${keyCountOf(e.provider)} 把）`}</span>
                  {keyCountOf(e.provider) === 0 && <span className="text-xs text-(--price-up)">沒有金鑰，會略過</span>}
                  {saved?.keys
                    .filter((k) => k.exhaustedUntil)
                    .map((k) => (
                      <span key={k.key} className="rounded bg-(--accent-soft) px-1.5 py-0.5 text-xs">
                        ⏸ 金鑰{k.key} 額度用完，{resetLabel(k.exhaustedUntil!)} 恢復
                      </span>
                    ))}
                  <span className="ml-auto flex gap-1">
                    <button type="button" className={btnGhost} onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label="往上">
                      ⬆️
                    </button>
                    <button type="button" className={btnGhost} onClick={() => move(i, 1)} disabled={busy || i === list.length - 1} aria-label="往下">
                      ⬇️
                    </button>
                    <button type="button" className={btnGhost} onClick={() => void test(i)} disabled={busy || t === "running"}>
                      🧪 測試
                    </button>
                    <button type="button" className={btnGhost} onClick={() => edit(list.filter((_, k) => k !== i))} disabled={busy || list.length <= 1} aria-label="移除">
                      🗑️
                    </button>
                  </span>
                </div>
                {t === "running" && <p className="mt-1 text-xs text-(--text-muted)">測試中…（每把金鑰用 1 次免費額度）</p>}
                {Array.isArray(t) &&
                  t.map((r) => (
                    <p key={r.key} className={`mt-1 text-xs ${r.ok ? "text-(--price-down)" : "text-(--price-up)"}`}>
                      {r.ok ? "✅" : "❌"} 金鑰{r.key}：{r.ok ? `${r.model}，${(r.ms / 1000).toFixed(1)} 秒，回覆「${r.reply}」` : r.error}
                    </p>
                  ))}
              </li>
            );
          })}
        </ol>

        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-(--gridline) pt-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-(--text-muted)">服務</span>
            <select className={inputCls} value={add.provider} onChange={(ev) => setAdd({ provider: ev.target.value as ProviderId, model: "", key: "" })}>
              {data?.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}（{p.keyCount} 把金鑰）
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-(--text-muted)">模型（空白＝預設）</span>
            <input className={inputCls} list="ai-order-models" value={add.model} onChange={(ev) => setAdd({ ...add, model: ev.target.value })} placeholder="預設模型" />
            <datalist id="ai-order-models">
              {data?.providers.find((p) => p.id === add.provider)?.suggestedModels.map((m) => <option key={m} value={m} />)}
            </datalist>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-(--text-muted)">金鑰</span>
            <select className={inputCls} value={add.key} onChange={(ev) => setAdd({ ...add, key: ev.target.value })}>
              <option value="">全部金鑰依序</option>
              {Array.from({ length: keyCountOf(add.provider) }, (_, k) => (
                <option key={k} value={k + 1}>
                  只用金鑰{k + 1}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={btnGhost}
            disabled={busy}
            onClick={() => edit([...list, { provider: add.provider, ...(add.model.trim() ? { model: add.model.trim() } : {}), ...(add.key ? { key: Number(add.key) } : {}) }])}
          >
            ＋ 加入順序
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={busy || !dirty} onClick={() => void act({ action: "save", entries: list })}>
            💾 儲存自訂順序
          </button>
          {dirty && (
            <button type="button" className={btnGhost} disabled={busy} onClick={() => setDraft(null)}>
              取消修改
            </button>
          )}
          <button type="button" className={btnGhost} disabled={busy || (data?.mode === "auto" && !dirty)} onClick={() => void act({ action: "auto" })}>
            ↺ 回到自動排序
          </button>
        </div>
        {data && <p className="mt-2 text-xs text-(--text-muted)">{data.autoRule}</p>}
      </div>

      {data && (
        <div className={cardCls}>
          <h2 className="text-base font-semibold">📊 近 7 天實測表現（自動排序依據）</h2>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs text-(--text-muted)">
                  <th className="py-1">服務</th>
                  <th>金鑰</th>
                  <th>成功／失敗</th>
                  <th>平均延遲</th>
                  <th>回答後檢查通過</th>
                  <th>分數</th>
                </tr>
              </thead>
              <tbody>
                {data.providers.map((p) => {
                  const checks = p.stats.rulePass + p.stats.ruleFail;
                  return (
                    <tr key={p.id} className="border-t border-(--gridline)">
                      <td className="py-1">{p.label}</td>
                      <td>{p.keyCount}</td>
                      <td>
                        {p.stats.ok}／{p.stats.fail}
                      </td>
                      <td>{p.stats.avgMs === null ? "—" : `${(p.stats.avgMs / 1000).toFixed(1)} 秒`}</td>
                      <td>{checks === 0 ? "—" : `${Math.round((p.stats.rulePass / checks) * 100)}%（${checks} 次）`}</td>
                      <td>{p.stats.score === null ? "樣本不足" : p.stats.score.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
