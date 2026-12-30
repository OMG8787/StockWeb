import type { Metadata } from "next";
import MarkdownLite from "@/components/MarkdownLite";
import { API_GUIDE } from "@/lib/agentApi/apiGuide";
import { API_CHANGELOG, API_ENDPOINTS, API_GROUPS, AGENT_RULES, canSeeEndpoint } from "@/lib/agentApi/catalog";
import ApiSearch, { type ApiSearchItem } from "./ApiSearch";
import { pageSession } from "@/lib/auth/pageSession";
import { AGENT_PROMPTS, PROMPT_KEY_PLACEHOLDER, PROMPT_URL_PLACEHOLDER } from "@/lib/agentApi/prompts";
import { PERMISSION_LIST, routeAccess } from "@/lib/auth/permissions";

/** 「最近更新」區塊列幾筆 */
const RECENT_CHANGES = 10;

export const metadata: Metadata = { title: "API 使用說明", robots: { index: false } };

/** 手寫章節裡的 ``` 區塊用等寬字顯示，其餘交給 MarkdownLite */
function GuideBody({ text }: { text: string }) {
  const parts = text.split(/^```\s*$/m);
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <pre key={i} className="overflow-x-auto rounded bg-(--page-plane) p-2 text-xs">{p.replace(/^\n|\n$/g, "")}</pre>
        ) : (
          p.trim() && <MarkdownLite key={i} text={p.trim()} />
        ),
      )}
    </div>
  );
}

function needLabel(path: string, extra?: readonly number[]): string {
  const a = routeAccess(path.replace(/\{[^}]+\}/g, "x"));
  const codes = [...(a.kind === "user" ? a.need : []), ...(extra ?? [])];
  return codes.length ? codes.map((c) => PERMISSION_LIST.find((p) => p.code === c)?.label ?? c).join("＋") : "登入即可";
}

export default async function ApiHelpPage() {
  // 只列這個帳號能用的 API（2026-12-25 使用者：「有權限的人才能看到自己可以使用的功能」）
  const session = await pageSession();
  const endpoints = API_ENDPOINTS.filter((e) => !!session && canSeeEndpoint(session.perms, e));
  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-16">
      <div>
        <h1 className="text-xl font-semibold">🔌 API 使用說明（給 AI 代理、排程程式）</h1>
        <p className="mt-1 text-sm text-(--text-secondary)">
          產生金鑰與複製提示詞：右上角選單「⚙️ 帳號設定」→「🔌 API 與 AI 串接」。網站操作說明見 <a href="/help" className="text-(--accent) underline">📖 操作手冊</a>。
        </p>
        <p className="mt-1 text-xs text-(--text-muted)">⚠️ API 金鑰等於帳號權限，請當作密碼保管。</p>
      </div>

      <nav className="flex flex-wrap gap-2 text-xs">
        {API_GUIDE.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="rounded border border-(--gridline) px-2 py-1 hover:bg-(--page-plane)">{s.title}</a>
        ))}
        <a href="#prompts" className="rounded border border-(--gridline) px-2 py-1 hover:bg-(--page-plane)">7. 給 AI 代理的提示詞</a>
        <a href="#endpoints" className="rounded border border-(--gridline) px-2 py-1 hover:bg-(--page-plane)">8. API 一覽（可搜尋）</a>
        <a href="#changes" className="rounded border border-(--gridline) px-2 py-1 hover:bg-(--page-plane)">最近更新</a>
      </nav>

      <section id="changes" className="scroll-mt-20 rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
        <h2 className="mb-2 font-semibold">最近更新的 API</h2>
        <p className="mb-2 text-xs text-(--text-secondary)">新功能、格式改動都記在這裡（新到舊，最近 {RECENT_CHANGES} 筆）；完整紀錄：GET /api/agent/guide 的 changes。</p>
        <ul className="space-y-1.5 text-xs">
          {API_CHANGELOG.slice(0, RECENT_CHANGES).map((c) => (
            <li key={c.date + c.catalogVersion} className="rounded border border-(--gridline) p-2">
              <span className="font-semibold">{c.date}</span>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-5">
                {c.items.map((it) => <li key={it}>{it}</li>)}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      {API_GUIDE.map((s) => (
        <section key={s.id} id={s.id} className="scroll-mt-20 rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
          <h2 className="mb-2 font-semibold">{s.title}</h2>
          <GuideBody text={s.body} />
        </section>
      ))}

      <section id="prompts" className="scroll-mt-20 rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
        <h2 className="mb-2 font-semibold">7. 給 AI 代理的提示詞（可直接複製）</h2>
        <p className="mb-2 text-xs text-(--text-secondary)">
          在「帳號設定 → 🔌 API 與 AI 串接」複製的版本會自動填好網址和金鑰；這裡的 {PROMPT_URL_PLACEHOLDER}、{PROMPT_KEY_PLACEHOLDER} 請自己換掉。
        </p>
        <div className="space-y-2">
          {AGENT_PROMPTS.map((p) => (
            <details key={p.id} className="rounded border border-(--gridline) p-2">
              <summary className="cursor-pointer text-sm">{p.title}<span className="ml-1 text-xs text-(--text-muted)">— {p.when}</span></summary>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-(--page-plane) p-2 text-xs">{p.build(PROMPT_URL_PLACEHOLDER, PROMPT_KEY_PLACEHOLDER)}</pre>
            </details>
          ))}
        </div>
        <h3 className="mt-3 text-sm font-semibold">工作規則（GET /api/agent 的 rules）</h3>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
          {AGENT_RULES.map((r) => <li key={r}>{r}</li>)}
        </ul>
      </section>

      <section id="endpoints" className="scroll-mt-20 rounded-lg border border-(--gridline) bg-(--surface-1) p-4">
        <h2 className="mb-2 font-semibold">8. 你可以用的 API（{endpoints.length} 個）</h2>
        <p className="mb-3 text-xs text-(--text-secondary)">需要的權限跟網站一樣；用 GET /api/agent 可以看到你的金鑰每個 API 能不能用（allowed／why）。</p>
        <ApiSearch
          groups={[...API_GROUPS]}
          items={endpoints.map(
            (e): ApiSearchItem => ({
              group: e.group,
              method: e.method,
              path: e.path,
              title: e.title,
              need: needLabel(e.path, e.extraPerm),
              ...(e.query ? { query: e.query } : {}),
              ...(e.body ? { body: e.body } : {}),
              ...(e.example ? { example: e.example } : {}),
              ...(e.returns ? { returns: e.returns } : {}),
              ...(e.note ? { note: e.note } : {}),
            }),
          )}
        />
      </section>
    </div>
  );
}
