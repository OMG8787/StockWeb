/**
 * 產生 docs/API使用說明.md 與 docs/網站操作手冊.md（2026-12-22 使用者：「需要有操作手冊跟API使用，請參考 FonegleWeb」）。
 * 內容來源跟網站同一份：src/lib/help/manual.ts（/help）、src/lib/agentApi/{apiGuide,prompts,catalog}.ts（/help/api）。
 * 改了這些來源後重跑：npx tsx scripts/gen-docs.ts（不要直接改產生出來的 md）。
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { API_GUIDE } from "../src/lib/agentApi/apiGuide";
import { API_CHANGELOG, API_ENDPOINTS, API_GROUPS, AGENT_RULES, catalogVersion } from "../src/lib/agentApi/catalog";
import { AGENT_PROMPTS, PROMPT_KEY_PLACEHOLDER, PROMPT_URL_PLACEHOLDER } from "../src/lib/agentApi/prompts";
import { PERMISSION_LIST, routeAccess } from "../src/lib/auth/permissions";
import { MANUAL_GROUPS } from "../src/lib/help/manual";
import { visibleManual } from "../src/lib/help/manualAccess";

const MANUAL = visibleManual(undefined); // 全部章節、拿掉逐行權限標記

const SITE = "https://stock-web-rho.vercel.app";
const root = path.resolve(__dirname, "..");
const banner = (src: string) => `<!-- 這份文件由 scripts/gen-docs.ts 從 ${src} 自動產生，請改來源後重跑，不要直接改這裡 -->\n\n`;

function needLabel(p: string, extra?: readonly number[]): string {
  const a = routeAccess(p.replace(/\{[^}]+\}/g, "x"));
  const codes = [...(a.kind === "user" ? a.need : []), ...(extra ?? [])];
  return codes.length ? codes.map((c) => PERMISSION_LIST.find((x) => x.code === c)?.label ?? c).join("＋") : "登入即可";
}

const lines: string[] = [banner("src/lib/agentApi/"), "# 🔌 API 使用說明（給 AI 代理、排程程式）", ""];
lines.push(`網站上的版本：${SITE}/help/api；產生金鑰與複製提示詞：右上角選單「⚙️ 帳號設定」→「🔌 API 與 AI 串接」。`, "");
lines.push("> ⚠️ API 金鑰等於帳號權限，請當作密碼保管：不要貼到公開的地方。不用了就停用。", "");
for (const s of API_GUIDE) lines.push(`## ${s.title} {#${s.id}}`, "", s.body, "");
lines.push("## 7. 給 AI 代理的提示詞（可直接複製） {#prompts}", "");
lines.push(`在「🔌 API 與 AI 串接」複製的版本會自動填好網址和金鑰；這裡的 \`${PROMPT_URL_PLACEHOLDER}\`、\`${PROMPT_KEY_PLACEHOLDER}\` 請自己換掉。`, "");
for (const p of AGENT_PROMPTS) lines.push(`### ${p.title}`, "", `用途：${p.when}`, "", "```text", p.build(PROMPT_URL_PLACEHOLDER, PROMPT_KEY_PLACEHOLDER), "```", "");
lines.push("### 工作規則（GET /api/agent 的 rules）", "", ...AGENT_RULES.map((r, i) => `${i + 1}. ${r}`), "");
lines.push(`## 8. API 一覽（${API_ENDPOINTS.length} 個） {#endpoints}`, "", "需要的權限跟網站一樣；用 GET /api/agent 可以看到你的金鑰每個 API 能不能用（allowed／why）。", "");
for (const g of API_GROUPS) {
  lines.push(`### ${g}`, "");
  for (const e of API_ENDPOINTS.filter((x) => x.group === g)) {
    lines.push(`#### \`${e.method} ${e.path}\` — ${e.title}`, "", `- 權限：${needLabel(e.path, e.extraPerm)}`);
    if (e.query) lines.push(`- 網址參數：${e.query}`);
    if (e.body) lines.push(`- body：${e.body}`);
    if (e.example) lines.push("- 範例：", "", "  ```json", `  ${e.example}`, "  ```");
    if (e.returns) lines.push(`- 回傳：${e.returns}`);
    if (e.note) lines.push(`- 💡 ${e.note}`);
    lines.push("");
  }
}
lines.push("## 9. API 更新紀錄 {#changelog}", "", `目前 API 目錄版本號：\`${catalogVersion()}\`（GET /api/agent/guide 的 catalogVersion；不一樣代表 API 有更新）。`, "");
for (const c of API_CHANGELOG) lines.push(`### ${c.date}`, "", ...c.items.map((x) => `- ${x}`), "");
writeFileSync(path.join(root, "docs", "API使用說明.md"), lines.join("\n"), "utf8");

const m: string[] = [banner("src/lib/help/manual.ts"), "# 📖 網站操作手冊", ""];
m.push(`網站上的版本：${SITE}/help（也可以在右下角 💬 →「🎓 教學助手」直接問）。給 AI 代理串接的說明見 [API使用說明.md](API使用說明.md)。`, "");
for (const g of MANUAL_GROUPS) {
  m.push(`## ${g}`, "");
  for (const s of MANUAL.filter((x) => x.group === g)) {
    m.push(`### ${s.title} {#${s.id}}`, "", `> ${s.summary}`, "", s.body, "");
    if (s.links?.length) m.push(`相關頁面：${s.links.map((l) => `[${l.label}](${SITE}${l.href})`).join("、")}`, "");
  }
}
writeFileSync(path.join(root, "docs", "網站操作手冊.md"), m.join("\n"), "utf8");
console.log(`已產生 docs/API使用說明.md（${API_ENDPOINTS.length} 個 API）與 docs/網站操作手冊.md（${MANUAL.length} 章）`);
