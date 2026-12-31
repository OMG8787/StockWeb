"use client";

import { useEffect, useState } from "react";

interface Version {
  day: string;
  at: string;
  commit: string;
  title: string;
  body: string;
  source: "auto-fix" | "manual";
  issueIds: string;
  testResult: string;
  author: string;
}

/** 🆕 版本紀錄：每一版優化（手動或 Claude 自動修改）一筆，資料來自 GET /api/agent/logs?kind=versions。 */
export default function ChangelogClient() {
  const [items, setItems] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
    fetch(`/api/agent/logs?kind=versions&from=${from}&to=${to}&limit=200`, { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error ?? `讀取失敗（${res.status}）`);
        setItems(data.items);
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-16">
      <div>
        <h1 className="text-xl font-semibold">🆕 版本紀錄</h1>
        <p className="mt-1 text-sm text-(--text-secondary)">每次網站更新（手動或 Claude 自動修改）都會記一筆，只增不刪。操作說明見 <a href="/help" className="text-(--accent) underline">📖 操作手冊</a>。</p>
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}
      {!items && !error && <p className="text-sm text-(--text-muted)">讀取中…</p>}
      {items && items.length === 0 && <p className="text-sm text-(--text-muted)">還沒有版本紀錄（設定好 GitHub Actions 的 version-log 後，每次 push 會自動新增）。</p>}
      <ul className="space-y-2">
        {items?.map((v) => (
          <li key={v.commit} className="rounded-lg border border-(--gridline) bg-(--surface-1) p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-(--text-muted)">{v.commit.slice(0, 7)}</span>
              <span className="font-medium">{v.title}</span>
              <span className="rounded bg-(--accent-soft) px-1.5 text-xs">{v.source === "auto-fix" ? "🤖 自動修改" : "手動"}</span>
              <span className="ml-auto text-xs text-(--text-muted)">{new Date(v.at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })}</span>
            </div>
            {cleanBody(v.body) && <p className="mt-1 whitespace-pre-wrap text-xs text-(--text-secondary)">{cleanBody(v.body)}</p>}
            {(v.issueIds || v.testResult) && (
              <p className="mt-1 text-xs text-(--text-muted)">
                {v.issueIds && <>相關回報：{v.issueIds}　</>}
                {v.testResult && <>測試：{v.testResult}</>}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** commit 內文去掉 Co-Authored-By 署名行（2026-12-31：每筆都有兩行署名與 email，手機上卡片被拉長、看不到重點） */
function cleanBody(body: string | undefined): string {
  return (body ?? "").split("\n").filter((l) => !/^\s*Co-Authored-By:/i.test(l)).join("\n").trim();
}
