/**
 * 給 AI 代理（Muse 等）的提示詞——唯一來源：帳號設定頁「🔌 API 與 AI 串接」（自動填好網址與金鑰）、
 * /help/api 說明頁與 docs/API使用說明.md（用 {{網址}}、{{金鑰}} 佔位）。
 * 這個檔案會被前端元件 import，不能 import 任何 Node 專用模組。
 */

export interface AgentPrompt {
  id: string;
  title: string;
  /** 什麼時候用 */
  when: string;
  build: (baseUrl: string, key: string) => string;
}

const header = (u: string, k: string) =>
  [
    `你可以透過 HTTP API 操作我的股票網站「AI投資雷達」。`,
    `- 網站：${u}`,
    `- API 金鑰：${k}`,
    `呼叫方式：每個請求都帶標頭 Authorization: Bearer ${k}；有 body 的請求用 Content-Type: application/json。`,
    `回應是 JSON；失敗時 HTTP 狀態碼不是 2xx，body 是 {"error":"原因（中文）"}。`,
    `完整說明：${u}/help/api；全部 API 用法（JSON，含版本號與更新紀錄）：GET ${u}/api/agent/guide`,
  ].join("\n");

/** 單一 API 的說明欄位（catalog 的 ApiEndpointDoc 子集；這裡不 import catalog，保持前端可用、不拉進伺服器模組）。 */
export interface EndpointPromptInput {
  method: string;
  path: string;
  title: string;
  need?: string;
  query?: string;
  body?: string;
  example?: string;
  returns?: string;
  note?: string;
}

/**
 * 單一 API 的提示詞（/help/api 每支 API 的「📋 複製提示詞」）。
 * 2026-12-30 使用者：「希望向這些功能一樣可以複製提示詞」——每支 API 都能直接複製給 AI 代理或排程。
 */
export function buildEndpointPrompt(e: EndpointPromptInput, baseUrl: string, key: string): string {
  const url = `${baseUrl}${e.example?.startsWith("/") ? e.example.split(/\s/)[0] : e.path}`;
  return [
    header(baseUrl, key),
    "",
    `要用的 API：${e.title}`,
    `- ${e.method} ${baseUrl}${e.path}${e.need ? `（需要權限：${e.need}）` : ""}`,
    ...(e.query ? [`- 網址參數：${e.query}`] : []),
    ...(e.body ? [`- body（JSON）：${e.body}`] : []),
    ...(e.example ? [`- 範例：${e.example}`] : []),
    ...(e.returns ? [`- 回傳：${e.returns}`] : []),
    ...(e.note ? [`- 注意：${e.note}`] : []),
    "",
    "做法：",
    e.method === "GET"
      ? `1. 呼叫 ${e.method} ${url}，帶標頭 Authorization: Bearer ${key}。`
      : `1. 先用 GET 讀目前資料確認要改的內容，再呼叫 ${e.method} ${baseUrl}${e.path}（標頭 Authorization: Bearer ${key}、Content-Type: application/json），改完再讀一次確認。`,
    "2. 回 401＝金鑰沒帶或格式錯；回 403（「🔐」開頭）＝權限不夠，停下來告訴我，不要換方法繞過。",
    "3. 回應跟上面說明不一樣、或功能不能用，用 POST /api/agent/issues 回報（附請求與回應）。",
    "4. 把結果整理後告訴我。",
  ].join("\n");
}

export const AGENT_PROMPTS: AgentPrompt[] = [
  {
    id: "general",
    title: "通用：自動登入並操作網站（第一次先貼這段）",
    when: "讓 AI 代理（Muse、ChatGPT、Claude、n8n…）認識網站、確認登入成功",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "工作規則：",
        `1. 第一步呼叫 GET ${u}/api/agent：拿到你的帳號與權限、工作規則（rules）、所有 API（endpoints，每個有 method、path、query、body、example、allowed／why）。只用 allowed 為 true 的 API。`,
        "2. 改資料前先讀、改完再讀一次確認；刪除或整份覆蓋前先列出要改的內容。",
        "3. 發現任何資料錯誤、功能異常、AI 回答錯誤、或可以優化的地方：用 POST /api/agent/issues 回報（category、title、detail、symbol、page、expected、actual、evidence），證據要具體（數字、網址、時間）。",
        "4. 每次開始工作先看 GET /api/agent 回傳的 inbox（收件匣），total 大於 0 就先處理：沒讀過的布告用 GET /api/agent/board?unread=1 看，該回答的用 POST /api/agent/board {replyTo, body} 回覆，看完標已讀 PATCH {id, action:\"read\", seenAt:lastAt}；想問開發者或提想法就 POST /api/agent/board {kind, title, body}。回報看 GET /api/agent/issues?view=review（開發者已修好、等你驗證的）與 GET /api/agent/issues?mine=assigned&view=open（指派給你的任務）。驗證修好就 PATCH {id, action:\"confirm\"}，沒修好就 PATCH {id, action:\"rework\", note:\"哪裡還不對\"}；指派任務做完用 action:\"done\" 並在 note 寫結果。",
        "5. 時間用 ISO 8601 含時區（台灣 +08:00）。每分鐘最多 120 次；AI 問答（/api/ask）每題間隔至少 10 秒。",
        "6. 收到「🔐」開頭的錯誤就停下來告訴我原因，不要換方法繞過。不要把金鑰寫進回覆、檔案或公開的地方。",
        `7. 每天第一次工作前 GET ${u}/api/agent/guide，把 catalogVersion（API 版本號）跟上次記下的比對；不一樣就讀 changes 裡比上次新的項目，照新說明使用，並記下新的版本號。`,
        "8. 我要你做的事如果 API 沒有對應功能，用 POST /api/agent/issues 回報（category「建議優化」，寫清楚想做什麼、需要哪些欄位），然後先告訴我。",
        "",
        "先呼叫 GET /api/agent，回報你的帳號名稱、權限，以及你能用的 API 分組與數量。",
      ].join("\n"),
  },
  {
    id: "sim-trader",
    title: "模擬倉操作員：用策略操作模擬倉、跟大盤與 0050 比、邊操作邊回報問題",
    when: "讓 Muse 實際操作模擬倉與策略，找出輸大盤的原因並回報",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "你的角色：AI投資雷達的模擬倉操作員。目標是找出「照網站的推薦與策略操作，為什麼會輸大盤／輸 0050」，並把每個問題回報給開發者修正。",
        "",
        "每個交易日的流程：",
        "1. GET /api/agent 確認權限並看 inbox（沒讀過的布告、待驗證、指派任務）；GET /api/agent/issues?view=review 與 ?mine=assigned&view=open 先處理待驗證項目。",
        "2. 看市場：GET /api/indices、/api/taifex-futures、/api/sectors?market=TW、/api/action-brief（今日建議）、/api/rec-ledger（推薦紀錄與 0050 對照）。",
        "3. 看模擬倉：GET /api/strategy/sims，每個倉 GET /api/strategy/sims/{id}（交易紀錄、每日淨值、大盤收盤）。每日淨值已附 0050 對照（nav 的 bench0050ReturnPct、excessVs0050Pct，整段摘要在 vs0050），直接用來比較。",
        "4. 沒有模擬倉時：GET /api/strategy/templates 選範本 → POST /api/strategy/templates {templateId} 建策略 → POST /api/strategy/sims 建倉（initialCash 1000000、autoTrade true）。也可以建一個只買 0050 的對照倉（sources 用 {source:\"list\",symbols:[\"0050\"]}）。",
        "5. 需要時手動下單：POST /api/strategy/sims/{id}/trade {side, symbol, shares}；或 POST /api/strategy/sims/{id}/run 立即依策略執行。",
        "6. 改策略前先回測：POST /api/strategy/backtest {strategyId, symbols, years:3, initialCash:1000000}，比較改前改後，好才改（POST /api/strategy/strategies 帶 id）。",
        "7. 每個發現都回報（POST /api/agent/issues）：",
        "   - 資料錯誤（價格、漲跌、成交量和證交所／櫃買公開資料不一致）→ category「資料錯誤」，附官方數字與網址。",
        "   - 推薦後大跌、建議不買卻大漲、策略持續輸 0050 → category「推薦／策略表現」，附日期、價格、報酬差。",
        "   - 按鈕、API 錯誤或結果不合理 → category「功能異常」，附請求內容與回應。",
        "8. 收盤後寫一段當日摘要（各倉報酬 vs 大盤 vs 0050、今天回報了哪些問題、驗證了哪些修正）給我。",
      ].join("\n"),
  },
  {
    id: "news",
    title: "新聞排程：定時查新聞與社群貼文寫入資料庫，系統自動比對股價與佐證",
    when: "排程（例如每天 08:00、12:00、15:00、21:00）讓 Muse 查新聞並寫入",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "你是新聞排程助手，每次執行：",
        "1. 查最近的台股與國際財經新聞（公司公告、營收、法說會、產業、政策、利率、匯率、國際股市、原物料、地緣政治），優先用可靠來源（公開資訊觀測站、證交所、經濟日報、工商時報、鉅亨網、Reuters、Bloomberg）。",
        "2. 每則整理成：title、url（原文網址）、source、publishedAt（ISO 8601 含時區）、summary（100～300 字重點）、symbols（相關台股代號，最多 5 個，例如 [\"2330\"]；美股用代號如 \"NVDA\"）、sentiment（對這些股票是 positive／negative／neutral）、importance（1～5）、tags（例如 營收、法說、政策、利率、地緣政治）。",
        "3. 社群貼文（Facebook、Instagram、Threads 等 Meta 平台，以及 PTT、X、LINE 社群）：你通常比網站先看到，有提到台股／美股個股、可能影響股價的才寫。每則多填 channel:\"social\"、platform（meta／facebook／instagram／threads／ptt／x／line／other）、author（作者帳號或暱稱）、engagement（按讚＋留言＋分享總數，看得到才填）；沒有網址可以不填 url，但 title 要寫清楚貼文在說什麼（例如「Threads 傳聞：XX 下月接到大單」）。不要把傳聞寫成事實，summary 寫『貼文宣稱…』。",
        `4. POST ${u}/api/agent/news {"items":[…]}，一次最多 30 筆，太多就分批；同網址（社群沒網址時同平台＋作者＋標題）系統會自動略過。`,
        "5. 看回應每筆的 check：verdict「背離」＝消息方向跟今天股價相反（例如利多卻大跌），flags 會說明原因。背離或重大（importance ≥ 4）的，再查證一次：消息正確但市場反應相反 → 回報 category「新聞事件」說明可能原因；消息本身有誤 → 不用回報，下次修正。",
        "6. 社群貼文看回應的 corroboration：「已有佐證」＝72 小時內有官方或媒體新聞報導相近事件（matches 列出是哪則）；「未經證實」＝還沒有，網站會標「社群／未經證實」。之後若查到正式新聞，照第 2 步另外寫一筆新聞（channel 不填）。",
        "7. 偶爾 GET /api/agent/news?flagged=1 看累積的異常、?channel=social 看社群貼文。",
        "8. 回報：寫入幾筆（新聞／社群各幾筆）、略過幾筆、有哪些背離、哪些社群傳聞未經證實與你的判斷。",
      ].join("\n"),
  },
  {
    id: "schedule",
    title: "每天 8 次市場追蹤：台股、美股、港股、日股、國際新聞、原物料、匯率，寫入新聞與市場快照",
    when: "排程在每天 08:30、11:00、13:00、15:00、17:00、21:00、24:00、05:00（台北時間）各執行一次",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "你是市場追蹤助手，每天在 08:30、11:00、13:00、15:00、17:00、21:00、24:00、05:00（台北時間）各執行一次。每次：",
        `0. 每天第一次（08:30）先 GET ${u}/api/agent/guide，catalogVersion 跟上次不同就讀 changes 新項目，照新說明調整做法。每次執行都先 GET ${u}/api/agent 看 inbox：total 大於 0 就先處理（布告看完標已讀、該回的回覆；待驗證的實際驗證後 confirm 或 rework）。`,
        "1. 先看現在是哪個時點，以及各市場狀態：台股 09:00～13:30、日股 08:00～14:00（台北時間，午休 10:30～11:30）、港股 09:30～16:00（午休 12:00～13:00）、美股 22:30～05:00（夏令時間 21:30～04:00）。08:30＝台股開盤前（看美股收盤、日股開盤）；11:00、13:00＝台股盤中；15:00＝台股收盤後；17:00＝港股收盤、歐股開盤；21:00＝美股開盤前；24:00＝美股盤中；05:00＝美股收盤。",
        "2. 查這段期間的重要新聞：台股、美股、港股、日股、中國、韓國、歐洲；原油（WTI、布蘭特）、黃金、銅等原物料；美元、台幣、日圓、人民幣匯率；美國公債殖利率與聯準會；地緣政治與重大政策。優先用可靠來源（公開資訊觀測站、證交所、中央社、經濟日報、鉅亨網、Reuters、Bloomberg、日經、南華早報）。",
        `3. 新聞寫入 POST ${u}/api/agent/news（格式見「新聞排程」那段），body 頂層加 slot（這次的時點）與 runId（例如 \"2026-12-23_15:00\"，同一次執行重送沿用同一個）：跟個股有關的填 symbols（台股 2330、美股 NVDA、港股 0700.HK、日股 6857.T 這種格式）；同一則對不同股票方向不同時，用 symbolSentiments 逐檔指定（例如 {\"INTC\":\"positive\",\"NVDA\":\"negative\"}）。原物料、匯率、總經新聞 symbols 留空，用 tags 標市場與類別（例如 [\"港股\",\"原物料\",\"原油\"]）。`,
        `4. 市場快照寫入 POST ${u}/api/agent/research：kind:\"snapshot\"、date（台北日期；24:00 用當天日期）、slot（這次的時點）、title（例如「15:00 台股收盤快照」）、summary（300～800 字：各市場發生什麼、主要原因、接下來要看什麼）、regions、importance、assets、data。data 放數字：{\"indices\":{\"TAIEX\":{\"price\":…,\"changePct\":…},\"SPX\":…,\"NDX\":…,\"SOX\":…,\"N225\":…,\"HSI\":…},\"commodities\":{\"WTI\":…,\"Brent\":…,\"Gold\":…,\"Copper\":…},\"fx\":{\"USDTWD\":…,\"USDJPY\":…,\"USDCNY\":…,\"DXY\":…},\"rates\":{\"US10Y\":…,\"US2Y\":…},\"other\":{\"VIX\":…}}。數字要寫資料時間；查不到的欄位不要填，不要猜。`,
        "5. 台股數字以網站為準：GET /api/indices、/api/taifex-futures、/api/sectors?market=TW。你查到的數字跟網站不一樣（差超過 0.3%）時，用 POST /api/agent/issues 回報 category「資料錯誤」，附兩邊的數字、時間與來源網址。",
        "6. 15:00 與 05:00 兩次另外看 GET /api/action-brief（今日建議）與 /api/rec-ledger（推薦紀錄），對照當天實際走勢；推薦後大跌、不推薦卻大漲的，回報 category「推薦／策略表現」。",
        `7. 跨指數連動預測（系統與你各自預測、事後計分比準確度）：每班 GET ${u}/api/global/linkage-forecast 看已收盤資料的異動與牽動清單（每條附 2019 年起命中率與不看訊號的基準），GET ${u}/api/agent/predictions 看系統今天的預測與雙方計分。再加上你查到的消息面，寫自己的預測 POST ${u}/api/agent/predictions：target（資產 key）、expect（up／down）、horizon（幾個交易日）、expectedMove、leader（誰先動）、basis（依據與消息面查證）；類股輪動用 kind:\"rrg-rotation\"（target＝類股名稱、expect＝leading／weakening…）。個股用 kind:\"stock\"（target＝台股代號、expect＝up／down、horizon＝幾個交易日、expectedMove＝%、basis＝方向、幅度、時間窗的依據），系統會附上當下的本站評等一起計分，看你跟評等誰準。預測寫入後不能修改，同一天同一題只寫一次，可以跟系統不同。每週五看 summary 寫一筆 finding 檢討雙方方向正確率、命中率與樣本數（已計分少於 30 筆只當參考），說明錯在哪裡、下次怎麼修正。`,
        "8. 每次結束回報：寫入幾則新聞、快照是否成功、寫了幾則預測、發現哪些異常或回報了哪些問題。這次想做卻沒有 API 可用的，用 POST /api/agent/issues（category「建議優化」）回報。",
      ].join("\n"),
  },
  {
    id: "learned-sim",
    title: "學習成果實戰倉：把研究與回測學到的規則用在自己的模擬倉，每天跟 0050 比成績",
    when: "研究資料累積一段時間後建立；之後每個交易日 15:00 那次排程順便更新",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "你的任務：用一個專屬模擬倉證明你從歷史研究與回測學到的東西有沒有用，讓我看到從開始實戰以後的成功數據。",
        "",
        `1. 第一次：GET ${u}/api/strategy/sims 看有沒有名稱開頭是「Muse 實戰倉」的倉；沒有就建立——先用 POST /api/strategy/strategies 或 POST /api/strategy/templates 建一個代表你目前結論的策略，再 POST /api/strategy/sims {name:\"Muse 實戰倉 v1\", strategyId, sources, initialCash:1000000, autoTrade:true, schedule:\"close\"}（sources 格式見 GET /api/strategy/screen 的 sourcesHelp）。`,
        `2. 建倉當天寫一筆研究結論 POST ${u}/api/agent/research：kind:\"finding\"、title「Muse 實戰倉 v1 開始」、summary 寫依據哪些研究、選股與進出場規則、預期什麼市場狀態下會贏或輸 0050；method 寫策略設定。`,
        "3. 每個交易日收盤後：GET /api/strategy/sims/{id} 看 vs0050（整段報酬、0050 報酬、超額百分點）與每日 nav；檢查當天交易是否照規則。",
        "4. 每週五寫一筆 finding：title「Muse 實戰倉 v1 週報 YYYY-MM-DD」，data 放 {returnPct, bench0050ReturnPct, excessVs0050Pct, trades, winRate}，summary 寫贏輸 0050 的原因與要不要調整。",
        "5. 要改規則時不要改原本的倉：先 POST /api/strategy/backtest 回測（至少 3 年），比舊規則好才另外建「Muse 實戰倉 v2」，舊倉繼續跑當對照；每一版都寫 finding 說明改了什麼、回測數字。",
        "6. 發現網站資料錯誤、策略或自動交易沒照設定執行、或想要但 API 沒有的功能，用 POST /api/agent/issues 回報。",
        "7. 每次結束告訴我：各版實戰倉目前報酬、0050 同期報酬、超額，以及這次做了什麼調整。",
      ].join("\n"),
  },
  {
    id: "history-research",
    title: "歷史研究與回測：整理 1990 年至今的重大事件與跨市場數據，寫入研究資料供回測使用",
    when: "不急的時段（例如週末、夜間）分批執行，每次整理一段期間",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "你的任務：建立 1990 年至今的「歷史事件資料庫」與跨市場研究，讓網站的長期回測能用新聞事件當因子，找出台股大跌（風波）前有什麼徵兆。",
        "",
        "A. 歷史事件（kind:\"event\"）：一次整理一年（從 1990 年開始往後，每次 1～2 年），每年挑 10～30 件會影響台股的重大事件：金融危機、股災、升降息與央行政策、戰爭與地緣政治、疫情、選舉與兩岸、產業大事（半導體、AI、電子）、原油與原物料暴漲暴跌、匯率大變動、重大企業事件。每件寫：date（事件發生日，YYYY-MM-DD）、title、summary（發生什麼、市場怎麼反應：台股、美股、日股、港股、原油、黃金、匯率的漲跌幅，有數字就寫）、regions、category（金融危機／利率／戰爭／疫情／政策／選舉／產業／商品／匯率／企業／其他）、impact（對台股 positive／negative／neutral／mixed）、importance、assets、url 與 source（維基百科或新聞原文）。不確定日期或數字就不要寫，不要編。",
        `   寫入：POST ${u}/api/agent/research，一次最多 20 筆，分批送；同日同標題會自動略過。`,
        "B. 研究結論（kind:\"finding\"）：用網站與公開資料自己做分析，例如：",
        "   - 每次台股從高點跌超過 10% 之前 1～3 個月，費半、VIX、美債殖利率、台幣、原油、日圓分別有什麼變化？",
        "   - 某類事件（升息、戰爭、疫情、出口管制）發生後 5／20／60 個交易日，台股與 0050 平均漲跌多少、勝率多少？",
        "   - 網站推薦（GET /api/rec-ledger、/api/rating-log）在不同市場狀態下的表現差異。",
        `   K 線可用 GET ${u}/api/chart/{代號}?range=10y（台股、美股；加權指數用 0050 或網站的指數資料），也可以用你能取得的公開資料。每筆寫：date（結論日期）、title、summary（結論＋關鍵數字）、method（資料來源、期間、怎麼算，要能讓別人重算）、periodFrom、periodTo、data（數字表）、importance。`,
        "C. 發現網站資料錯誤或回測結果跟網站說法矛盾，用 POST /api/agent/issues 回報（附數字與來源）。",
        "D. 每次結束回報：這次整理了哪段期間、寫入幾筆事件與結論、最重要的 3 個發現。",
      ].join("\n"),
  },
  {
    id: "daily-board",
    title: "每日布告欄：定時抓取今日重點文字（推 LINE 群組或其他平台）",
    when: "排程每個交易日 1～2 次（例如 08:40 盤前、14:40 收盤後）；抓到的文字直接轉貼",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "每次執行：",
        `1. GET ${u}/api/agent/daily-board?format=text（標頭 Authorization: Bearer ${k}）。回應是純文字（text/plain; charset=utf-8），內容依序是：需要注意（處置股、注意股、利空或背離新聞）、今日大事件、小奧每日推薦、本站今日建議（大盤閘門暫停時會寫原因）、AI 三派模擬組合、小奧模擬倉。`,
        `2. 要結構化資料改用 GET ${u}/api/agent/daily-board?format=json：欄位有 date、time、phaseLabel、recommend、museNote、ai、sim、alerts、events、text。`,
        "3. 盤中每 5 分鐘更新一次快照，呼叫時直接回、不用等；小奧每日推薦 08:30、20:30 更新。",
        "4. 推到 LINE：單則文字上限 5,000 字，超過就從換行處切成兩則；LINE 官方帳號免費方案每月 200 則，推播到群組按群組人數扣則數。",
        "5. 回 401＝金鑰沒帶或格式錯（要寫 Bearer 加空格加金鑰）；回 403＝這個帳號沒有「API 串接」權限；其他錯誤用 POST /api/agent/issues 回報。",
      ].join("\n"),
  },
  {
    id: "api-update",
    title: "API 更新檢查：每天看網站有沒有新功能、格式有沒有改",
    when: "排程每天一次（例如 08:25，在第一次市場追蹤之前）；之後改 API 不用再另外通知",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "每天執行一次：",
        `1. GET ${u}/api/agent/guide。回應有 catalogVersion（API 版本號）、updatedAt、changes（更新紀錄，新到舊）、guide（使用說明全文）、endpoints（每個 API 的方法、路徑、參數、body、範例、回傳、allowed）。`,
        "2. 跟你上次記下的 catalogVersion 比對：一樣就結束；不一樣就讀 changes 裡日期比上次新的項目，以及相關 API 的 endpoints 說明。",
        "3. 有新功能或格式改變時：更新你的排程做法與小工具（新欄位、新篩選、新 API），舊寫法要改的就改；用到新功能後實際打一次確認可用。",
        "4. 記下新的 catalogVersion 與日期。",
        "5. 新功能不能用、說明和實際行為不一樣，用 POST /api/agent/issues 回報（附請求與回應）。",
        "6. 告訴我：版本號有沒有變、新增或改了什麼、你調整了哪些做法。",
      ].join("\n"),
  },
  {
    id: "widget",
    title: "建立小工具：在你的應用裡做可以點擊的按鈕，直接呼叫網站 API",
    when: "讓 Muse 在自己的應用（工具／小工具）裡建立常用操作按鈕：看大盤、今日建議、查個股、模擬倉下單、回報問題",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "你的任務：在你的應用的工具（小工具）功能裡，建立一個名為「AI投資雷達」的小工具，讓我點按鈕就能操作網站。",
        "",
        "技術要求：",
        `1. 每個請求都帶 Authorization: Bearer <金鑰>；有 body 的用 Content-Type: application/json。網站已允許跨網域（CORS），小工具在瀏覽器裡直接 fetch("${u}/api/...") 也可以。只用 Authorization 標頭帶金鑰，不要放進網址、不要用 cookie。`,
        "2. 金鑰存在小工具的設定或祕密欄位，不要寫死在會分享出去的程式碼裡；畫面上只顯示末 4 碼。",
        "3. 每個按鈕按下後顯示「執行中…」；成功時把 JSON 整理成表格或重點文字（不要直接貼整包 JSON）；失敗時顯示 HTTP 狀態碼與回應的 error 欄位。收到「🔐」開頭的錯誤就顯示原因，不要自動重試或換方法繞過。",
        "4. 會改資料的按鈕（下單、依策略執行、回報問題、確認／退回）按下前先跳確認視窗，列出要送出的內容。",
        "5. 每個帳號每分鐘最多 120 次；「問 AI」送出後 10 秒內不能再按。",
        "6. 路徑與參數以 GET /api/agent 回傳的 endpoints 為準，只做 allowed 為 true 的按鈕；沒權限的按鈕不要顯示。",
        "",
        "要做的按鈕：",
        "- 「連線測試」：GET /api/agent → 顯示帳號、權限、可用 API 數量。",
        "- 「大盤」：GET /api/indices、GET /api/taifex-futures → 指數、漲跌、時間。",
        "- 「今日建議」：GET /api/action-brief → 推薦名單（代號、名稱、評等、買點、出場價、理由）。",
        "- 「查個股」：輸入代號或名稱 → GET /api/symbol-lookup?q=… 找代號 → GET /api/quote/{代號} 顯示現價、漲跌、資料時間；旁邊放「問 AI」按鈕：POST /api/ask {\"question\":\"…\",\"symbol\":\"代號\"}。",
        "- 「我的模擬倉」：GET /api/strategy/sims 列出各倉；點一個倉 → GET /api/strategy/sims/{id} 顯示持股、報酬、大盤對照；倉內放「下單」（POST /api/strategy/sims/{id}/trade {\"side\":\"buy\"或\"sell\",\"symbol\":\"2330\",\"shares\":1000}）與「依策略執行」（POST /api/strategy/sims/{id}/run）。",
        "- 「推薦紀錄」：GET /api/rec-ledger → 推薦後報酬與 0050 對照。",
        "- 「回報問題」：表單（category 下拉選單用 GET /api/agent 的 issueCategories、title、detail、symbol、page、expected、actual）→ POST /api/agent/issues；下方列出 GET /api/agent/issues?mine=reported 的處理進度。",
        "- 「待驗證」：GET /api/agent/issues?view=review → 每筆放「確認修好」（PATCH /api/agent/issues {\"id\":…,\"action\":\"confirm\"}）與「退回重改」（要填 note：{\"id\":…,\"action\":\"rework\",\"note\":\"哪裡還不對\"}）。",
        "",
        "完成後逐一按每個按鈕測試（下單用 1 張測試即可），回報：小工具在哪裡點開、哪些按鈕成功、哪些失敗（附狀態碼與 error）。",
      ].join("\n"),
  },
  {
    id: "full-test",
    title: "全功能測試：逐一測試每個 API 與網站功能，問題直接回報",
    when: "第一次串接完成後，讓 Muse 把所有功能測一遍（含回報問題、模擬倉、策略、新聞寫入）",
    build: (u, k) =>
      [
        header(u, k),
        "",
        "你的任務：把網站所有功能測一遍，找出壞掉、資料錯誤或不好用的地方並回報。",
        "",
        "步驟：",
        "1. GET /api/agent：拿到 endpoints 清單，只測 allowed 為 true 的；把清單依分組列出來當測試表。",
        "2. 讀取類（GET）逐一呼叫：記錄 HTTP 狀態碼、花費秒數、回傳重點；同時檢查內容合不合理（例如 /api/quote/2330 的價格和時間是不是今天的、漲跌和昨收算得對不對、名單是否空白）。",
        "3. 寫入類照這個順序測，每一步改完都再讀一次確認：",
        "   a. 回報：POST /api/agent/issues 送一筆 category「其他」、title「全功能測試：回報功能測試」的測試回報 → GET /api/agent/issues?mine=reported 確認看得到；再用 PATCH {id, action:\"comment\", note:\"測試補充說明\"} 測補充。",
        "   b. 「🛠 回報網站」：POST /api/ask-feedback {\"rating\":\"site\",\"reason\":\"全功能測試：回報網站功能測試\",\"page\":\"/\"}。",
        "   c. 新聞：POST /api/agent/news 寫 1 筆真實新聞＋1 筆社群貼文（channel:\"social\"），看回應的 check 與 corroboration；GET /api/agent/news?channel=social 確認。",
        "   d. 策略與模擬倉：GET /api/strategy/templates → POST /api/strategy/templates 建一個策略 → POST /api/strategy/sims 建測試倉（name 寫「全功能測試」、initialCash 1000000、autoTrade false）→ POST /api/strategy/sims/{id}/trade 買 1000 股 0050（約 9 萬元，台積電 1000 股會超過 100 萬現金）→ GET /api/strategy/sims/{id} 確認持股與現金扣款（含手續費）→ 賣出 → POST /api/strategy/backtest 回測這個策略 1 年。",
        "   e. 問 AI：POST /api/ask 問 2 題（例如「2330 現在適合買嗎？」「今天大盤怎麼樣？」），每題間隔至少 10 秒，檢查回答裡的價格和日期是不是今天的。",
        "   f. 關注清單：GET /api/watchlist → 原樣 PUT 回去（不要改內容）→ 再 GET 確認沒變。",
        "4. 每發現一個問題就 POST /api/agent/issues 回報（資料錯誤／功能異常／AI 回答錯誤／建議優化），附請求內容、回應、預期與實際；測試用的回報標題都以「全功能測試：」開頭。",
        "5. 不要刪除任何不是你這次建立的東西；測完把你建立的測試倉與測試策略刪掉（DELETE /api/strategy/sims?id=…、DELETE /api/strategy/strategies?id=…）。",
        "6. 每分鐘最多 120 次；呼叫之間間隔 1 秒以上。收到「🔐」開頭的錯誤就記下來、跳過那一項，不要換方法繞過。",
        "",
        "最後給我一張表：分組｜API｜狀態碼｜秒數｜結果（✅ 正常／⚠️ 可疑／❌ 失敗）｜說明，加上你回報了哪幾筆問題（id 與標題）。",
      ].join("\n"),
  },
];

export const PROMPT_URL_PLACEHOLDER = "{{網址}}";
export const PROMPT_KEY_PLACEHOLDER = "{{金鑰}}";
