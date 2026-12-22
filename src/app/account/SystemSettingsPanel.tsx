"use client";

import { useEffect, useState } from "react";
import { cardCls, sendJson } from "@/components/auth/ui";
import { SYSTEM_SETTING_LABELS, type SystemSettings } from "@/lib/systemSettingsShared";

type Key = keyof typeof SYSTEM_SETTING_LABELS;
const KEYS: Key[] = ["apiKeysEnabled", "autoFixEnabled", "museNewsInAi"];

/** 帳號設定頁「🛠 系統開關」：只有系統管理員看得到（AccountClient 判斷），API 也只收系統管理員。 */
export default function SystemSettingsPanel() {
  const [s, setS] = useState<SystemSettings | null>(null);
  const [busy, setBusy] = useState<Key | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/settings", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error ?? `讀取失敗（${res.status}）`);
        setS(data.settings);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle(k: Key) {
    if (!s) return;
    const next = !s[k];
    if (!confirm(`確定要${next ? "打開" : "關閉"}「${SYSTEM_SETTING_LABELS[k].label}」？`)) return;
    setBusy(k);
    setError(null);
    try {
      const r = await sendJson<{ settings: SystemSettings }>("/api/admin/settings", { [k]: next });
      setS(r.settings);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={`${cardCls} space-y-3`}>
      <div>
        <h2 className="font-semibold">🛠 系統開關（僅系統管理員）</h2>
        <p className="mt-1 text-xs text-(--text-muted)">影響全站所有帳號；切換後最慢 30 秒全站生效。</p>
      </div>
      {!s && !error && <p className="text-xs text-(--text-muted)">讀取中…</p>}
      {s &&
        KEYS.map((k) => (
          <div key={k} className="flex items-start gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={s[k]}
              aria-label={SYSTEM_SETTING_LABELS[k].label}
              disabled={busy !== null}
              onClick={() => toggle(k)}
              className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${s[k] ? "bg-(--accent)" : "bg-(--gridline)"}`}
            >
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${s[k] ? "left-5" : "left-0.5"}`} />
            </button>
            <div className="min-w-0 text-sm">
              <p className="font-medium">
                {SYSTEM_SETTING_LABELS[k].label}
                <span className={`ml-2 text-xs ${s[k] ? "text-(--price-down)" : "text-(--text-muted)"}`}>{s[k] ? "已開啟" : "已關閉"}</span>
              </p>
              <p className="text-xs text-(--text-secondary)">{SYSTEM_SETTING_LABELS[k].detail}</p>
              {k === "autoFixEnabled" && <p className="text-xs text-(--text-muted)">（需先完成 docs/自動修改發布設定.md 的 GitHub 與 Vercel 設定，開關才會真的觸發修改）</p>}
            </div>
          </div>
        ))}
      {s?.updatedAt && <p className="text-xs text-(--text-muted)">最後變更：{s.updatedAt}（{s.updatedBy}）</p>}
      {error && <p className="text-sm text-(--price-up)">{error}</p>}
    </section>
  );
}
