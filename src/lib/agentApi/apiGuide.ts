import { API_KEY_CACHE_SEC, API_RATE_PER_MIN, MAX_ACTIVE_KEYS_PER_USER } from "@/lib/auth/apiKeys";
import { NEWS_DIVERGE_PCT, NEWS_MAX_PER_POST, NEWS_STALE_HOURS } from "./newsCheck";

/**
 * API 使用說明的手寫章節（/help/api 頁與 docs/API使用說明.md 共用；API 一覽與提示詞另外從 catalog.ts、prompts.ts 產生）。
 * 格式同 manual.ts：每行一段、「- 」開頭是項目、**粗體**、空行分段；程式碼區塊用 ``` 包起來（頁面以等寬字顯示）。
 * 數字一律讀程式常數，不會跟實際行為不一致。
 */

export interface GuideSection {
  id: string;
  title: string;
  body: string;
}

export const API_GUIDE: GuideSection[] = [
  {
    id: "quickstart",
    title: "1. 三分鐘上手",
    body: [
      "網站上能做的事幾乎都能用 API 做：查行情、看推薦、操作模擬倉與策略、回測、問 AI、回報問題、寫入新聞。把 API 金鑰和提示詞交給 AI 代理（Muse、Claude、ChatGPT、n8n、自己寫的程式），它就能自動登入操作。",
      "",
      "**步驟**",
      "- ① 管理員到右上角選單「👥 帳號與權限」替 AI 代理建立帳號（例如帳號 muse），勾選「API 串接」＋要給它的功能（建議：行情瀏覽、AI 問答、今日建議、AI 模擬組合、評等看板、模擬倉與策略）。",
      "- ② 到右上角選單「⚙️ 帳號設定」最下面的「🔌 API 與 AI 串接」，「給哪個帳號」選 muse，範圍選「照帳號權限（可讀可寫）」，按「＋ 產生新金鑰」。",
      "- ③ 金鑰（swk_ 開頭）**只會顯示這一次**，馬上複製。忘了就停用再產生一把新的。",
      "- ④ 展開「📋 複製給 AI 代理的提示詞」，複製「通用」那段貼給 Muse（網址和金鑰已經填好）；要它操作模擬倉、排程查新聞，再貼對應的那段。",
      "",
      "**測試連線**（把金鑰換成你的）：",
      "```",
      "curl -H \"Authorization: Bearer swk_你的金鑰\" https://stock-web-rho.vercel.app/api/agent",
      "```",
      "回傳 me（帳號、權限）與 endpoints（每個 API 能不能用）就成功了。",
    ].join("\n"),
  },
  {
    id: "call",
    title: "2. 怎麼呼叫",
    body: [
      "- **網址**：https://stock-web-rho.vercel.app ＋ 下面〈API 一覽〉的路徑。",
      "- **金鑰**：每個請求帶標頭 Authorization: Bearer swk_…（或 X-Api-Key: swk_…）。不用登入、不用 cookie。",
      "- **方法**：照〈API 一覽〉寫的 GET／POST／PUT／PATCH／DELETE；有 body 的用 Content-Type: application/json。",
      "- **回應**：JSON。成功是 2xx；失敗時 body 是 {\"error\":\"原因（中文）\"}，常見狀態碼：400 參數錯、401 金鑰無效或已停用、403 權限不足（訊息以 🔐 開頭）、404 找不到、429 太頻繁、503 資料來源暫時連不上（等一下再試）。",
      `- **速度限制**：每個帳號每分鐘 ${API_RATE_PER_MIN} 次（所有金鑰合計）。證交所資料與 AI 問答都是免費額度，請循序、少量呼叫，AI 問答每題間隔至少 10 秒。`,
      "- **時間**：寫入用 ISO 8601 含時區（例如 2026-12-22T09:30:00+08:00）；日期 YYYY-MM-DD，台北時間。",
      "",
      "**Python 範例**",
      "```",
      "import requests",
      "BASE = \"https://stock-web-rho.vercel.app\"",
      "H = {\"Authorization\": \"Bearer swk_你的金鑰\"}",
      "",
      "def call(method, path, **kw):",
      "    r = requests.request(method, BASE + path, headers=H, timeout=90, **kw)",
      "    data = r.json()",
      "    if not r.ok:",
      "        raise RuntimeError(data.get(\"error\"))",
      "    return data",
      "",
      "me = call(\"GET\", \"/api/agent\")                       # 第一步：我是誰、能用什麼",
      "sims = call(\"GET\", \"/api/strategy/sims\")[\"items\"]       # 我的模擬倉",
      "call(\"POST\", f\"/api/strategy/sims/{sims[0]['id']}/trade\", json={\"side\": \"buy\", \"symbol\": \"2330\", \"shares\": 1000})",
      "```",
      "",
      "**JavaScript（Node 18 以上）範例**",
      "```",
      "const BASE = \"https://stock-web-rho.vercel.app\";",
      "const H = { Authorization: \"Bearer swk_你的金鑰\", \"Content-Type\": \"application/json\" };",
      "async function call(method, path, body) {",
      "  const res = await fetch(BASE + path, { method, headers: H, body: body ? JSON.stringify(body) : undefined });",
      "  const data = await res.json();",
      "  if (!res.ok) throw new Error(data.error);",
      "  return data;",
      "}",
      "await call(\"POST\", \"/api/agent/issues\", { category: \"資料錯誤\", title: \"…\", detail: \"…\" });",
      "```",
    ].join("\n"),
  },
  {
    id: "auth",
    title: "3. 權限與安全",
    body: [
      "一個 API 呼叫能不能做，要**三關都過**：",
      "- ① **帳號有「API 串接」權限**（或是管理員）：沒有的帳號不能產生金鑰，已有的金鑰也不能用。",
      "- ② **帳號的網站權限**：跟登入網站一樣（例如沒有「模擬倉與策略」就不能操作模擬倉）。權限＝帳號「當下」的權限，帳號被停用、權限被拿掉，金鑰跟著失效或縮小。",
      "- ③ **金鑰範圍**：「照帳號權限（可讀可寫）」或「只能讀取」（只能 GET）。",
      "",
      "**永遠不能用金鑰做的事**（拿到金鑰就能接管帳號的路，要本人登入網站）：管理頁（帳號、權限、強制登出）、改密碼、改名稱、登出、管理 API 金鑰。",
      "",
      "**系統開關**：系統管理員可以在「⚙️ 帳號設定 → 🛠 系統開關」整個暫停 AI 代理 API（所有金鑰回 403「系統管理員已暫停 AI 代理 API」，金鑰保留、打開後恢復），也可以開關「自動修改發布」。GET /api/agent 的 system 欄位會顯示目前狀態。",
      "",
      "**其他規則**",
      `- 每個帳號最多 ${MAX_ACTIVE_KEYS_PER_USER} 把使用中的金鑰；伺服器只存金鑰的雜湊與最後 4 碼。`,
      `- 停用金鑰最慢 ${API_KEY_CACHE_SEC} 秒內生效。`,
      "- 管理員重設密碼或刪除帳號時，該帳號的金鑰全部刪除（帳號可能外洩）。",
      "- 金鑰清單會記「最後使用時間」（10 分鐘內只記一次）。",
      "- 查自己能用什麼：GET /api/agent 的 endpoints，每個都有 allowed（能不能用）與 why（不能用的原因）。",
    ].join("\n"),
  },
  {
    id: "loop",
    title: "4. 回報問題與互相確認（Muse ↔ 開發者）",
    body: [
      "目標：Muse 一邊操作一邊回報問題，開發者（Claude）每次對話都會檢查並直接修正，修好後由 Muse 實際驗證，雙方互相確認，直到真的修好。",
      "",
      "**流程**",
      "- ① Muse 發現問題 → POST /api/agent/issues（分類、標題、說明、預期、實際、證據）。狀態＝待處理。",
      "- ② 開發者每次對話都會跑 scripts/check-feedback.py 看到它 → 查證（用當時的資料重現，不照單全收）→ 修程式並上線 → 標「已完成」並寫處理說明（改了什麼、commit）。查證後不需要改的標「不處理」並寫理由。",
      "- ③ Muse 定期 GET /api/agent/issues?view=review 看已處理的 → 實際到網站或 API 重新驗證 → 修好了 PATCH action=confirm（已確認）；沒修好 PATCH action=rework 並寫哪裡還不對（狀態回到待處理，開發者下次會再處理）。",
      "- ④ 開發者也可以指派任務給 Muse（例如「請驗證 2330 的成交量」）：Muse 用 GET /api/agent/issues?mine=assigned&view=open 看到，做完 PATCH action=done 並在 note 寫結果，開發者再確認。",
      "- 雙方都可以用 action=comment 補充說明，所有往來留言都記在同一筆（adminNote）。",
      "",
      "**狀態欄位**：status＝待處理／已完成／不處理；confirm＝未確認／已確認／需重改。管理員也能在「👥 帳號與權限」頁的「💬 使用者回饋」分頁看到所有回報（標示「🤖 AI 代理回報」）。",
      "",
      "**好的回報長這樣**：一筆一個問題；寫清楚在哪個頁面或 API、什麼時間（台北）、預期多少、實際多少、證據（官方網址、截圖網址、API 回應）。資訊跟時間息息相關：盤中與收盤後的數字可能不同，一定要寫時間。",
    ].join("\n"),
  },
  {
    id: "news",
    title: "5. 新聞寫入與資料比對",
    body: [
      `Muse 排程查新聞後 POST /api/agent/news 寫入（一次最多 ${NEWS_MAX_PER_POST} 筆，同網址自動略過）。系統寫入時會用**程式**（不是 AI）比對當下的資料，結果放在每筆的 check：`,
      "- **代號檢查**：symbols 裡的代號查不到報價 → flags 標「查無代號」。",
      `- **方向與股價是否一致**：利多但當天跌超過 ${NEWS_DIVERGE_PCT}%、或利空但漲超過 ${NEWS_DIVERGE_PCT}% → verdict＝背離（可能已反映、市場不認同，或消息有誤）。`,
      `- **舊聞**：發布超過 ${NEWS_STALE_HOURS} 小時 → 標「舊聞」（今天的股價反應不一定跟它有關）。發布時間比現在晚 → 標時區可能寫錯。`,
      "",
      "**社群貼文**（Meta 平台 Facebook／Instagram／Threads，以及 PTT、X、LINE 社群）：同一個 API，多填 channel=social、platform、author、engagement。沒有網址時用「平台＋作者＋標題」去重，同一則不會重複寫入。",
      "- **是否有佐證**：寫入時程式看同代號前後 72 小時內有沒有官方（重大訊息）或媒體新聞報導相近事件（關鍵詞重疊，不用 AI）→ corroboration＝已有佐證（附是哪則）或未經證實。",
      "",
      "查詢：GET /api/agent/news?symbol=2330、?flagged=1（只看有異常的）、?channel=social、?since=2026-12-01。回傳的 summary 有利多／利空／中性數量、背離數、社群貼文數、未經證實數。",
      "",
      "網站怎麼用：新聞牆（/news）會一起列出 Muse 寫入的新聞與社群貼文，標示「🤖 Muse 寫入」、平台、「⚠️ 社群／未經證實」或「✅ 已有佐證」（查無代號與超過 72 小時的不列）。AI 問答要等系統管理員打開「AI 參考 Muse 寫入的新聞與社群貼文」開關才會參考（要先跑跨模型評測）；新聞不會影響本站評等分數。",
    ].join("\n"),
  },
  {
    id: "sim",
    title: "6. 操作模擬倉與策略",
    body: [
      "網頁「模擬倉」選單的所有操作都有對應的 API（見〈API 一覽〉的「模擬倉與策略」）。常見流程：",
      "- **從範本建策略**：GET /api/strategy/templates 看範本（附歷史回測證據與風險）→ POST /api/strategy/templates {templateId}。",
      "- **建模擬倉**：POST /api/strategy/sims {name, strategyId, sources, initialCash, autoTrade, schedule}。sources 可以是自選清單、全市場、依策略選股、依指標排名、AI 建議名單、我的關注、智能清單，可複選。",
      "- **下單**：POST /api/strategy/sims/{id}/trade {side, symbol, shares}，用最新報價成交（含手續費、證交稅）。",
      "- **依策略執行一次**：POST /api/strategy/sims/{id}/run（同一交易日只執行一次；autoTrade 開啟時收盤後也會自動執行）。",
      "- **看績效**：GET /api/strategy/sims/{id}：交易紀錄、每日淨值、大盤收盤，可以算相對大盤與 0050 的報酬差。",
      "- **先回測再改策略**：POST /api/strategy/backtest {strategyId, symbols, years, initialCash}；只有日 K 類指標有歷史資料，用到籌碼／基本面／本站評等的條件會標資料不足。",
      "- **對照組**：建一個只買 0050 的模擬倉（sources＝[{source:\"list\",symbols:[\"0050\"]}]），跟策略倉放在一起比。",
    ].join("\n"),
  },
];
