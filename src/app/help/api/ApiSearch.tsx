"use client";

import { useMemo, useState } from "react";
import { PROMPT_KEY_PLACEHOLDER, buildEndpointPrompt } from "@/lib/agentApi/prompts";

/** 伺服器端整理好的一支 API（只放純資料，可以序列化傳給前端） */
export interface ApiSearchItem {
  group: string;
  method: string;
  path: string;
  title: string;
  need: string;
  query?: string;
  body?: string;
  example?: string;
  returns?: string;
  note?: string;
}

/**
 * /help/api 的 API 一覽：搜尋（路徑、標題、參數、回傳、說明都比對）＋分組跳轉。
 * 2026-12-30 使用者：「API全功能都要寫上去，不然我每次找功能都要問你一次，應該要在網站可以找到」。
 */
export default function ApiSearch({ items, groups }: { items: ApiSearchItem[]; groups: string[] }) {
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  async function copyPrompt(e: ApiSearchItem) {
    const text = buildEndpointPrompt(e, window.location.origin, PROMPT_KEY_PLACEHOLDER);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(e.method + e.path);
      setTimeout(() => setCopied((c) => (c === e.method + e.path ? null : c)), 2000);
    } catch {
      window.prompt("複製下面的提示詞", text);
    }
  }
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => {
    const ws = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!ws.length) return items;
    return items.filter((e) => {
      const hay = [e.method, e.path, e.title, e.need, e.query, e.body, e.example, e.returns, e.note, e.group].join(" ").toLowerCase();
      return ws.every((w) => hay.includes(w));
    });
  }, [items, q]);
  const visibleGroups = groups.filter((g) => shown.some((e) => e.group === g));
  return (
    <div>
      <div className="sticky top-14 z-10 -mx-4 mb-3 space-y-2 bg-(--surface-1) px-4 py-2">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜尋 API：例如 布告欄、雙榜、模擬倉、新聞、報價、daily-board"
          className="w-full rounded border border-(--gridline) bg-(--page-plane) px-3 py-2 text-sm"
          aria-label="搜尋 API"
        />
        <div className="flex flex-wrap gap-1.5 text-xs">
          {visibleGroups.map((g) => (
            <a key={g} href={`#api-${encodeURIComponent(g)}`} className="rounded border border-(--gridline) px-2 py-0.5 hover:bg-(--page-plane)">
              {g}（{shown.filter((e) => e.group === g).length}）
            </a>
          ))}
        </div>
        {words.length > 0 && <p className="text-xs text-(--text-muted)">找到 {shown.length} 個</p>}
        <p className="text-xs text-(--text-muted)">每支 API 都可以按「📋 複製提示詞」貼給 AI 代理或排程；提示詞裡的 {PROMPT_KEY_PLACEHOLDER} 換成「帳號設定 → 🔌 API 與 AI 串接」產生的金鑰。</p>
      </div>
      {visibleGroups.length === 0 && <p className="text-sm text-(--text-muted)">沒有符合的 API，換個關鍵字試試。</p>}
      {visibleGroups.map((g) => (
        <div key={g} id={`api-${encodeURIComponent(g)}`} className="mb-4 scroll-mt-40">
          <h3 className="mb-1 text-sm font-semibold">{g}</h3>
          <ul className="space-y-2">
            {shown
              .filter((e) => e.group === g)
              .map((e) => (
                <li key={e.method + e.path} className="min-w-0 rounded border border-(--gridline) p-2 text-xs wrap-anywhere">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-(--accent-soft) px-1.5 font-mono font-semibold">{e.method}</span>
                    <code className="min-w-0 break-all font-mono">{e.path}</code>
                    <span className="text-sm">{e.title}</span>
                    <span className="ml-auto text-(--text-muted)">權限：{e.need}</span>
                    <button
                      type="button"
                      onClick={() => copyPrompt(e)}
                      className="rounded border border-(--gridline) px-2 py-0.5 hover:bg-(--page-plane)"
                      title={`複製這支 API 的提示詞；裡面的 ${PROMPT_KEY_PLACEHOLDER} 換成你的金鑰`}
                    >
                      {copied === e.method + e.path ? "✅ 已複製" : "📋 複製提示詞"}
                    </button>
                  </div>
                  {e.query && <p className="mt-1"><span className="text-(--text-muted)">網址參數：</span>{e.query}</p>}
                  {e.body && <p className="mt-1"><span className="text-(--text-muted)">body：</span>{e.body}</p>}
                  {e.example && <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-(--page-plane) p-1.5">{e.example}</pre>}
                  {e.returns && <p className="mt-1"><span className="text-(--text-muted)">回傳：</span>{e.returns}</p>}
                  {e.note && <p className="mt-1 text-(--text-secondary)">💡 {e.note}</p>}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
