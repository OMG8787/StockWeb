import { isApiKeyBlocked, type ApiKeyScope } from "@/lib/auth/apiKeys";
import { PERM, PERMISSION_LIST, hasPerm, routeAccess, type PermCode } from "@/lib/auth/permissions";
import { STOCK_SOURCES_HELP } from "@/lib/strategy/screenConfig";

/**
 * AI 代理（Muse 等）能呼叫的 API 目錄——唯一來源：/api/agent（讓 AI 自己查能用什麼）、/help/api 說明頁、
 * docs/API使用說明.md（scripts/gen-docs.ts 產生）都讀這一份。需要什麼權限不寫在這裡，
 * 一律用 permissions.ts 的 routeAccess() 算（跟 proxy 真正擋法同一套），只有 route 內部額外檢查的權限寫在 extraPerm。
 *
 * 新增或修改 API 時，同步改這裡（docs 會跟著重新產生）。
 */

export interface ApiEndpointDoc {
  group: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** 實際路徑；路徑參數用 {symbol}、{id} 表示 */
  path: string;
  title: string;
  /** 網址參數說明 */
  query?: string;
  /** JSON body 說明 */
  body?: string;
  /** 範例（curl 以外的簡短 JSON 或網址） */
  example?: string;
  /** 回傳重點 */
  returns?: string;
  /** route 內部額外要求的權限（proxy 以外） */
  extraPerm?: PermCode[];
  note?: string;
}

export const API_GROUPS = [
  "開始與身分",
  "布告欄與問題回報（雙方溝通）",
  "新聞與研究資料寫入",
  "模擬倉與策略（網頁「模擬倉」選單的所有操作）",
  "行情與個股",
  "推薦、建議與成績",
  "AI 問答與 AI 模擬組合",
  "我的關注與庫存",
  "紀錄與版本",
] as const;

const G = API_GROUPS;

export const API_ENDPOINTS: ApiEndpointDoc[] = [
  // ───────── 開始與身分 ─────────
  {
    group: G[0], method: "GET", path: "/api/agent", title: "我是誰＋我能用哪些 API（第一步先呼叫）",
    returns: "me（帳號、名稱、權限）、inbox（收件匣：board 沒讀過的布告、verify 等我驗證的回報、assigned 指派給我的任務、replies 等我回話的回報，各有 count 與 items；total＝0 代表沒有待辦）、scope（金鑰範圍）、catalogVersion（API 目錄版本號）、endpoints（每個 API 的說明與 allowed／why）、rules（工作規則）",
  },
  {
    group: G[0], method: "GET", path: "/api/agent/guide", title: "完整 API 用法＋版本號＋更新紀錄（每天先看一次，有新功能就會出現在這裡）",
    query: "since=YYYY-MM-DD（只回這天以後的更新紀錄）、allowedOnly=1（只列這把金鑰能用的 API）",
    example: "/api/agent/guide?since=2026-12-22",
    returns: "catalogVersion（API 目錄的版本號，任何 API 說明有改就會變）、updatedAt（最近一次更新日期）、changes（更新紀錄，新到舊：date、catalogVersion、items）、guide（使用說明各章節全文）、groups、endpoints（每個 API 的方法、路徑、參數、body、範例、回傳、allowed／why）、rules、issueCategories、issueActions",
    note: "把上次看到的 catalogVersion 記下來；下次不一樣就讀 changes 裡比上次新的項目，開始使用新功能或改用新格式。",
  },

  // ───────── 布告欄 ─────────
  {
    group: G[1], method: "GET", path: "/api/agent/board", title: "布告欄：開發端、管理員、AI 代理的公告、提問、提案、決定、進度",
    query: "unread=1（只看沒讀過的，含有新回覆的）、open=1（不含已結案）、kind=公告|提問|提案|決定|進度、since=<ISO 時間>、id、limit（預設 50，最多 200）",
    example: "/api/agent/board?unread=1",
    returns: "unreadCount、items[{id、kind、title、body、role（developer 開發端|agent AI 代理|admin 管理員）、name、atTaipei、pinned、closed、lastAt、unread、readBy、replies[{id、role、name、atTaipei、body}]}]（置頂在前，其餘依最後發言時間）",
  },
  {
    group: G[1], method: "POST", path: "/api/agent/board", title: "布告欄：發一則主題，或回覆一則",
    body: "發主題：{ kind: 公告|提問|提案|決定|進度, title（120 字內）, body（4000 字內） }；回覆：{ replyTo: 主題 id, body }",
    example: '{"kind":"提問","title":"模擬倉對照基準要用 0050 還是 0050 含息？","body":"目前 vs0050 用收盤價…"}',
    note: "具體的錯誤或要改的功能用 POST /api/agent/issues（會追蹤到修好）；想問的問題、想法、決定、進度用布告欄。回覆已結案的主題會自動重新打開。",
  },
  {
    group: G[1], method: "PATCH", path: "/api/agent/board", title: "布告欄：標已讀、結案、重新打開",
    body: "{ id, action: read|close|reopen, seenAt? }；全部標已讀用 { action: read-all }",
    example: '{"id":"BP1234…","action":"read","seenAt":"2026-12-24T07:00:00.000Z"}',
    note: "看完並處理完才標已讀。seenAt 帶讀取時拿到的 lastAt，讀完之後才進來的新回覆會維持未讀。只能結案自己發的主題；置頂由開發端或管理員設定。",
  },

  // ───────── 問題回報看板 ─────────
  {
    group: G[1], method: "POST", path: "/api/agent/issues", title: "回報問題（資料錯誤、功能異常、AI 回答錯誤、建議優化…）",
    body: "{ category, title, detail, symbol?, page?, expected?, actual?, evidence?, logCategory?: code|data-query|website|news|strategy|data|other（工作分類：程式碼優化／資料查詢優化／網站優化／新聞／策略與模擬倉／資料正確性／其他）, proposedBy?: user|agent|developer（誰提出的：使用者本人／AI 代理／開發端） }；category 見 GET /api/agent 的 issueCategories",
    example: '{"category":"資料錯誤","title":"2330 今日收盤價不對","detail":"個股頁顯示 1,050，證交所公告 1,045","symbol":"2330","page":"/stock/2330","expected":"1045","actual":"1050","evidence":"https://www.twse.com.tw/…"}',
    returns: "{ id、truncated?（太長被截斷的欄位，剩下的用 action=comment 補） }；開發者（Claude）每次對話都會檢查並修正，修好後狀態變「已完成」並附處理說明",
  },
  {
    group: G[1], method: "GET", path: "/api/agent/issues", title: "查看我回報的與指派給我的項目、處理進度",
    query: "view=open|review|confirmed|all（預設 all）、mine=reported|assigned、logCategory=code|data-query|website|news|strategy|data|other、proposedBy=user|agent|developer、since=<ISO 時間>（只回之後有新動作或新回報的）、limit（預設 50，最多 500）",
    returns: "items：status（待處理／已完成／不處理）、confirm（未確認／已確認／需重改）、resolveNote（開發者寫的處理說明）、adminNote（雙方往來留言）、thread（完整往來時間軸 [{at、role、by、action、note}]，退回重改後舊的處理說明也保留）、lastAt、lastRole（最後一次有動作的時間與是誰）",
  },
  {
    group: G[1], method: "PATCH", path: "/api/agent/issues", title: "確認修好、退回重改、完成指派任務、補充說明",
    body: "{ id, action: confirm|rework|done|comment, note? }；rework 與 comment 一定要寫 note；done 只限指派給你的任務",
    example: '{"id":"FB1234…","action":"rework","note":"個股頁已修，但首頁關注清單還是 1,050"}',
    note: "開發者修好的項目（status＝已完成）請實際到網站或 API 重新驗證：對了就 confirm，沒對就 rework 並寫清楚哪裡還不對。",
  },

  // ───────── 新聞 ─────────
  {
    group: G[2], method: "POST", path: "/api/agent/news", title: "寫入新聞或社群貼文（一次最多 30 筆，同網址／同一則貼文自動去重）",
    body: "{ items: [{ title, url, source, publishedAt, summary, symbols[]（台股 4～6 碼、美股 ticker、港股 4 碼.HK、日股 4 碼.T、韓股 6 碼.KS／.KQ、陸股 6 碼.SS／.SZ；港股 5 位寫法自動去前導零，symbolSentiments 的鍵同樣處理）, sentiment: positive|negative|neutral, importance: 1～5, tags[], channel?: news|social（預設 news）, platform?: meta|facebook|instagram|threads|ptt|x|line|other（social 必填）, author?, engagement?（互動數）, symbolSentiments?（逐檔方向，例如 {\"INTC\":\"positive\",\"NVDA\":\"negative\"}；沒填的代號用整則 sentiment） }], runId?（自訂批次代號，英數 _ . : -，40 字內；沒給系統產生）, slot?（排程時點：08:30|11:00|13:00|15:00|17:00|21:00|24:00|05:00） }",
    example: '{"items":[{"title":"台積電 11 月營收年增 35%","url":"https://…","source":"經濟日報","publishedAt":"2026-12-10T14:30:00+08:00","summary":"…","symbols":["2330"],"sentiment":"positive","importance":4,"tags":["營收"]}]}',
    returns: "batchId（這次寫入的批次代號）、slot、added（每筆附 batchId、slot、check：代號是否存在、當下股價、消息方向與股價是否背離、是否舊聞；社群貼文另附 corroboration：已有佐證／未經證實＋佐證的官方或媒體新聞）、duplicates",
    extraPerm: [PERM.API],
    note: "check 與 corroboration 都由程式比對（不是 AI 猜的）：利多但當天跌 3% 以上、利空但漲 3% 以上標「背離」；反向但不到 3% 或平盤標「無法比對」；同方向才是「一致」；check.symbols[].reason 與 flags 寫明比對的是哪一天的單日漲跌（例如「12/24 單日 -3.04%」）。消息在最近一次成交之後才發布（含週末、收盤後）→ 同一則的代號一律「無法比對、待下一個交易時段驗證」；週報／月報等彙整型消息（標題或 tags 含週報、本週、週漲、月報等）不用單日漲跌判，一律「無法比對」。方向以你填的為準，系統不會自動反轉，原物料消息請用 symbolSentiments 逐檔指定（原物料價格消息——油價、原油、銅價、鋼價、天然氣等——背離時 flags 改寫「原物料價格消息、受惠與受害方向可能相反」，check.symbols 該檔加 commodityMixed: true）；沒有逐檔指定、摘要卻明載某檔反向走勢（名稱或代號後同一子句寫漲／走強或跌／走弱）時該檔不判背離，改「無法比對」並加 summaryOpposite: true，flags 寫「標記方向不一致」——混合情緒消息請一律附 symbolSentiments；社群貼文看同代號 72 小時內有沒有官方或媒體新聞報導相近事件（關鍵詞重疊）。社群貼文沒有網址時，用「平台＋作者＋標題」去重。沒有報價的代號 flags 分兩種：「格式不支援」（寫法不對，例如韓股沒加 .KS、中文名稱）與「暫時抓不到報價」（寫法沒問題，來源這次沒給；代號不存在也會這樣）。利空消息屬獲利警告類（標題、摘要或 tags 含獲利警告、盈警、預虧、淨利大減等）且股價大漲達背離時，flags 加「獲利警告但股價大漲：可能利空已提前反映」，check.symbols 該檔加 pricedIn: true 與 timeline（近 30 日公告時間軸網址）。消息屬未經證實的宣稱（無證據、未證實、傳聞、網傳、勒索集團點名等）且背離時，flags 改寫「宣稱未證實、市場未買單」（不代表消息寫錯），check.symbols 該檔加 claimUnverified: true 與 timeline。處置／注意股公告（處置、分盤撮合、N 分鐘撮合、注意股）且背離時，flags 改寫「處置不必然下跌」（處置只限制撮合方式、不代表利空，同一則各檔反應可能不同），check.symbols 該檔加 disposalMixed: true。開盤前 08:30～09:00 證交所試撮價不算成交：這段時間報價一律是前一交易日收盤，盤前寫入的消息會判「待下一個交易時段驗證」。",
  },
  {
    group: G[2], method: "GET", path: "/api/agent/news", title: "查新聞與比對結果",
    extraPerm: [PERM.NEWS],
    query: "symbol=2330、since=YYYY-MM-DD（寫入日期，台北）、sentiment=positive|negative|neutral、channel=news|social、batch=批次代號、slot=08:30（排程時點）、flagged=1（只看有異常的）、limit（預設 50，最多 500）；timeline=天數（搭配 symbol，預設 30、最多 90）改回這檔的公告時間軸",
    returns: "items（含 channel、platform、author、engagement、check、corroboration）、summary（筆數、利多／利空／中性、背離數、異常數、社群貼文數、未經證實數）；timeline 模式回 { symbol, days, since, items: [{ date, title, kind: agent|official|media, source, url, sentiment?, verdict? }]（新到舊）, note }，台股含公開資訊觀測站重大訊息，港美股只有媒體新聞與寫入的新聞",
  },
  {
    group: G[2], method: "POST", path: "/api/agent/research", title: "寫入研究資料：市場快照（每天 8 個時點）、歷史事件、研究結論（一次最多 20 筆，只增不刪）",
    body: "{ items: [{ kind: snapshot|event|finding, date: YYYY-MM-DD, slot?（snapshot 必填：08:30|11:00|13:00|15:00|17:00|21:00|24:00|05:00）, title, summary（3000 字內）, regions?: [TW|US|HK|JP|CN|KR|EU|global], category?, impact?: positive|negative|neutral|mixed, importance: 1～5, assets?: [\"TAIEX\",\"WTI\",\"USDTWD\"…], data?: { 數字資料，8000 字內 }, url?, source?, method?（finding 必填）, periodFrom?, periodTo? }] }",
    example: '{"items":[{"kind":"snapshot","date":"2026-12-23","slot":"15:00","title":"台股收盤快照","summary":"加權重挫 3.61%…","regions":["TW","JP","HK"],"importance":4,"assets":["TAIEX","N225","HSI","WTI","USDTWD"],"data":{"indices":{"TAIEX":{"price":37271.13,"changePct":-3.61}},"commodities":{"WTI":{"price":70.1,"changePct":-1.2}},"fx":{"USDTWD":32.5}}}]}',
    returns: "added（id、kind、date、title）、duplicates（同一筆重送：snapshot＝同日同時點同帳號；其餘＝同日同標題）",
  },
  {
    group: G[2], method: "GET", path: "/api/agent/research", title: "查研究資料",
    extraPerm: [PERM.NEWS],
    query: "kind=snapshot|event|finding（必填）、from、to（YYYY-MM-DD；預設歷史事件全部、其餘最近 31 天）、region、slot、q（關鍵字）、limit（預設 100，最多 1000）",
    returns: "items（新到舊）",
  },
  {
    group: G[2], method: "POST", path: "/api/agent/predictions", title: "寫入自己的預測（每班快照同步寫；一次最多 40 筆，寫入後不能修改）",
    body: "{ predictions: [{ kind?: linkage（預設）|rrg-rotation|stock, target（linkage＝全球市場資產 key，如 taiex、sox、btc、us10y；rrg-rotation＝上市類股名稱，同 /api/market/sector-rrg 的 items[].name；stock＝台股代號，如 2330、00631L）, expect（linkage、stock：up|down；rrg-rotation：leading|weakening|lagging|improving）, horizon（linkage、stock：1～20 個交易日；rrg-rotation 固定 1 週）, expectedMove?（% 或殖利率百分點，正負號要跟 expect 一致）, leader?（誰先動的資產 key）, basis（依據，600 字內，必填）, confidence?（0～1）, id?（不給＝kind-target-expect-h天數） }] }。stock 寫入時系統自動附上當下的本站綜合評等快照（systemRating），評等涵蓋所有上市櫃股票（不限今日建議名單）；查不到評等時只退回那一筆（rejected 附原因，約 1 分鐘後可單獨重送），同批其他預測照常寫入",
    example: '{"predictions":[{"target":"taiex","expect":"down","horizon":1,"expectedMove":-0.8,"leader":"vix","basis":"VIX 單日大漲 25%，系統回測 2019 年起 VIX 大漲後台股隔天下跌 83%；另查到…","confidence":0.6}]}',
    returns: "ok、date（帳本日期＝台北今天）、saved[id]、rejected[{id、reason}]（今天已寫過同一個 id，或個股查不到本站評等）",
  },
  {
    group: G[2], method: "GET", path: "/api/agent/predictions", title: "查雙方預測與計分、準確度比較（同 /api/global/predictions）",
    query: "同 /api/global/predictions",
    returns: "同 /api/global/predictions",
  },

  // ───────── 模擬倉與策略 ─────────
  {
    group: G[3], method: "GET", path: "/api/strategy/sims", title: "我的模擬倉列表",
    returns: "items：每個模擬倉的現金、總值、報酬率、持股、策略、股票來源、自動交易、checkLog；另附即時估值 equityLive（現金＋Σ持股股數×最新非延遲報價）、returnPctLive（%，以起始資金為基準）、asOf（估值時間，台北 YYYY-MM-DD HH:mm:ss）、intraday（是否台股盤中）、costBasedSymbols（抓不到即時價、以成本估的持股代號）、bench0050Live{price、basePrice、baseDay、returnPct}（0050 自建倉參考價起的盤中報酬）、excessVs0050Live（returnPctLive − 0050，百分點）、priceMix{today（今天即時價檔數）、previous（報價日期不是今天、用最後成交價）、cost（以成本估）}、mixedDates（混用不同日期價格或成本）、dataStale（盤中且有持股不是今天即時價，數字可能落後）",
    note: "equity／returnPct 是最後一次執行寫回的值（盤中只在有檢查時更新）；收盤結算的每日淨值（明細 nav）只在 16:40 寫入，不受盤中估值影響。要看盤中即時數字請用 equityLive／returnPctLive。",
  },
  {
    group: G[3], method: "POST", path: "/api/strategy/sims", title: "建立／修改模擬倉（給 id＝修改）",
    body: "{ id?, name, strategyId, sources, sourceMode: union|intersect, initialCash（1 萬～10 億，建立時才用）, autoTrade: true|false, schedule: close|intraday }",
    example: '{"name":"Muse 測試倉","strategyId":"ST…","sources":[{"source":"list","symbols":["2330","2317","2454"]}],"initialCash":1000000,"autoTrade":true,"schedule":"close"}',
    note: `${STOCK_SOURCES_HELP} 選項清單也可 GET /api/strategy/screen（sourcesHelp）。格式不認得的來源會回 400 並指出第幾個。`,
  },
  { group: G[3], method: "DELETE", path: "/api/strategy/sims", title: "刪除模擬倉", query: "id=SM…" },
  {
    group: G[3], method: "GET", path: "/api/strategy/accounts", title: "合併比較：自己與已連結帳號的模擬倉績效、策略、回報",
    returns: "accounts[{account、name、self、canOperate（對方是否開放你代操作）、sims[{id、name、strategyName、equity、returnPct、from、to、bench0050Pct、excessVs0050Pct、maxDrawdownPct、sells、winRate、positions、lastRunNote}]、strategies[{id、name、summary、status、history}]、issues{open、latest}}]",
    note: "連結要本人在網頁帳號設定「連結帳號」申請、由對方同意（或管理員綁定），不能用 API 金鑰建立、同意或開放代操作。連結後，/api/strategy/sims（含明細）、/api/strategy/strategies、/api/strategy/indicators 的 GET 可加 ?account=對方帳號 讀對方的資料；對方開放代操作時，模擬倉的 POST（設定、run、trade）也可加 account，但不能新建或刪除模擬倉、不能改策略。不帶 account 一律是自己的。",
  },
  {
    group: G[3], method: "GET", path: "/api/strategy/accounts/judgement", title: "合併判斷：各帳號持股的差異、原因與本站評等結論",
    returns: "marketPause、items[{symbol、market、name、rating{label（還沒持有）、holding（已持有）、reason}、views[{account、held、reasons[]}]、conclusion}]（持有金額最大的 12 檔）、omitted（沒列出的檔數）",
    note: "要比對每檔股票在各策略的目前訊號，可能要半分鐘；結果快取 5 分鐘。",
  },
  {
    group: G[3], method: "GET", path: "/api/strategy/sims/{id}", title: "模擬倉明細：狀態＋交易紀錄＋每日淨值（含大盤與 0050 對照）",
    returns: "sim（同列表，含 equityLive／returnPctLive／asOf 等即時估值）、trades（有效交易，每筆有 runId、slot 寫入來源；2026-12-29 前的舊資料沒有）、voidedTrades（作廢的交易，含 void 原因，例如併發重複記帳；不進勝率、績效與交易統計）、nav（每天 day、equity、cash、indexClose 加權收盤、bench0050Close 0050 收盤、returnPct 建立至當天報酬率%（以起始資金 initialCash 為基準，與列表 returnPct 同一算法）、bench0050ReturnPct 0050 自建倉參考價起的報酬率%、excessVs0050Pct 超額百分點）、vs0050（整段摘要：from、to、returnPct、bench0050ReturnPct、excessVs0050Pct、bench0050BasePrice、bench0050BaseDay、bench0050BaseField（open|close））",
    note: "0050 建倉參考價：台北 13:30 前建立＝建立日開盤價；13:30 後建立＝建立日收盤價；建立日休市＝之前最近一個交易日收盤價。nav 最後一筆是最近一次收盤執行／結算時的淨值，列表 returnPct 是最後一次寫回（含盤中交易）的值，盤中可能略有時間差。GET /api/strategy/accounts 的 bench0050Pct、excessVs0050Pct 同一口徑。",
  },
  {
    group: G[3], method: "POST", path: "/api/strategy/sims/{id}/trade", title: "手動下單（以最新報價成交，含手續費與證交稅）",
    body: '{ side: "buy"|"sell", symbol, shares }', example: '{"side":"buy","symbol":"2330","shares":1000}',
    note: "跟自動檢查、run 共用同一把鎖：該模擬倉正在執行時最多等 30 秒，仍輪不到回 409。",
  },
  {
    group: G[3], method: "POST", path: "/api/strategy/sims/{id}/run", title: "立即依策略執行一次（收盤型同一交易日只執行一次；盤中型盤中隨時可執行）",
    returns: "{ simId, ran, note, trades, runId（這次執行編號，交易紀錄 runId 相同）, slot（manual）, coverage{scanned、total}（名單有當天日K的檔數／名單檔數）, stale（盤中：批次報價一半以上是延遲或逾時未更新＝買進價可能不是即時價）, lastQuoteAt（最後報價時間，台北 HH:MM:SS）, snapshot{id、lastQuoteAt、sources{mis、yahooTw、delayed、stale、missing}}（盤中這次用的報價快照：id 相同＝同一份資料；各來源檔數，checkLog 同一筆也有）, recentCheck?（2 分鐘內剛有別的檢查時的提醒） }；9 秒內沒做完先回 { simId, pending: true, runId, statusUrl, note }，執行在背景跑完，用 GET /api/strategy/sims/{id}/run?runId=… 查（done、result 或 checkLog 那一筆）；note 會寫掃描檔數、交易筆數、沒有日K的檔數與代號、名單來源失敗、改用備援名單或選出 0 檔的原因",
    note: "【併發與時程，2026-12-29】同一個模擬倉同一時間只會有一個執行（鎖）：手動 run、盤中自動檢查、收盤結算、手動下單互相排隊，後到的等前一個做完、重新讀取最新持股現金再判斷（不會重複買同一檔、檢查紀錄都保留）；手動 run 最多等 60 秒，仍輪不到回 409。盤中型時程：08:30～08:59 盤前檢查（依前一日收盤列今日觀察／預計買進，不成交，checkLog slot=0830；這段時間手動 run 也是盤前檢查）；09:00～13:25 每 30 分鐘連續檢查、有買點就成交（自動檢查第一次在 09:05：開盤集合競價結果要幾分鐘才反映到報價，09:00 就檢查會拿不到持股今天的價；手動 run 不受限）（有交易或異常才記 slot=cont，其餘併進當天 slot=summary 摘要：次數、首末時間）；10:00、11:30、13:00 重點時點一定完整掃描並記一筆（slot=1000／1130／1300）。手動 run 與自動檢查的關係：手動 run 不受時程限制、每次都記一筆 slot=manual；自動檢查（含重點時點）若前 2 分鐘內剛有任何檢查（含手動）做完，就不重新決策——重點時點記一筆「沿用 HH:MM 檢查結果」，連續檢查則等滿 10 分鐘；手動 run 前 2 分鐘內剛有檢查時照樣執行，回應帶 recentCheck 提醒。名單完全沒有可判斷資料（例如 20 檔都抓不到今天即時K）也記一筆 scanned=0 的 checkLog，note 寫明是資料問題、缺資料原因分「延遲報價」「抓取失敗（日K／即時報價）」「停牌／無成交」並附最後報價時間。盤中同一個伺服器 2.5 分鐘內的多倉執行共用同一份報價與今日日K快照。依成交量等指標排名的來源抓不到全市場報價時，先改用上一次成功的排名、再不行用成交量歷史的昨收量能排名，note 寫「名單來源備援：…（資料時間）」，不會整份變空。股票名單為空又沒有持股時（例如今日建議因大盤跌破 60 日線暫停），note 寫「股票名單為空」與原因；盤中檢查照樣記一筆 scanned=0 的 checkLog，收盤執行會標記今天已執行。每日淨值（nav）只在收盤執行或收盤結算時寫入，盤中檢查不寫，所以新模擬倉第一天收盤前 nav 是空的、vs0050 是 null。名單掃描覆蓋率（有當天日K的比例）不到 50% 時會先重抓缺的，仍不到就暫停新買進（賣出與停損停利照常），note 寫覆蓋率、跳過的檔數與代號、缺資料原因；持股沒有即時K時改用最後可用的今天報價（延遲或逾時未更新）檢查停損停利與賣出條件，note 寫「持股 X（延遲報價 HH:MM:SS @價格）沒有即時K，改用最後可用的今天報價檢查」；連今天的報價都沒有才寫「注意：持股…沒有檢查停損停利」。名單整輪都沒有今天即時K但有持股時，不再整輪跳過：買進暫停、持股照上面方式檢查。報價來源：證交所即時（MIS）抓不到時先改用 Yahoo 奇摩股市即時報價（不延遲，可成交），再不行才是延遲約 20 分鐘的備援（不成交）。",
  },
  {
    group: G[3], method: "GET", path: "/api/strategy/strategies", title: "我的策略列表（附自動跑的 3 年歷年回測）",
    returns: "items[{id、name、summary、note、config、history{status（verified 已回測｜untested 未驗證，排隊或計算中｜unsupported 條件沒有逐日歷史、測不了｜inconclusive 沒有觸發買進）、beatsBoth（樣本內、樣本外都贏 0050）、text、result{ranAt、start、end、symbols（檔數）、symbolList（股票代號清單）、skippedSymbols、years、initialCash、splitDay（樣本外起始日）、dataLastDay、benchStartDay、benchStartOpen、benchEndDay、benchEndClose、note（期間與口徑說明）、totalReturnPct、cagrPct、maxDrawdownPct、winRate、buys、sells、benchReturnPct、excessReturnPct、costPct、limitBlocked、segments[樣本內｜樣本外]、warning} 或 null}}]",
    note: "建立或修改策略後系統自動回測：固定 20 檔大型股、3 年、最近 1 年當樣本外，扣手續費與證交稅、漲跌停鎖死不成交。改了條件會重跑，通常幾分鐘內完成，再讀一次這支就有結果。status 不是 verified 的策略一律視為未驗證，不可拿來推薦。期間隨執行日滾動、結果最多沿用 60 天，比較策略變體請以同一個股票清單與同一個 end 為準。用 POST /api/strategy/backtest 帶 symbolList、years、initialCash、splitDay、endDay＝end 可重現（日K事後有分割調整或補資料時可能有小差異）。",
  },
  {
    group: G[3], method: "POST", path: "/api/strategy/strategies", title: "建立／修改策略（給 id＝修改）",
    body: "{ id?, name, note?, config: { mode: rules|score, buy:{ids,match}, sell:{ids,match}, weights?, buyScore?, sellScore?, stopLossPct, takeProfitPct, maxHoldDays, positionPct, maxPositions, screens? } }；ids＝參考指標的 id",
    note: "最快的做法：先用 POST /api/strategy/templates 從範本建立，再拿到的策略改參數。",
  },
  { group: G[3], method: "DELETE", path: "/api/strategy/strategies", title: "刪除策略（被模擬倉使用中的不能刪）", query: "id=ST…" },
  { group: G[3], method: "POST", path: "/api/strategy/strategies/preview", title: "用策略判斷一檔股票（測試一檔）", body: "{ strategyId, symbol }" },
  { group: G[3], method: "GET", path: "/api/strategy/templates", title: "策略範本清單（含歷史回測證據與風險）" },
  { group: G[3], method: "POST", path: "/api/strategy/templates", title: "從範本一鍵建立策略（連同需要的參考指標）", body: "{ templateId }" },
  { group: G[3], method: "GET", path: "/api/strategy/indicators", title: "我的參考指標" },
  {
    group: G[3], method: "POST", path: "/api/strategy/indicators", title: "建立／修改參考指標（給 id＝修改）",
    body: "{ id?, typeId, params, name?, note? }；typeId 與 params 見 GET /api/strategy/catalog",
    note: "選股常用的 typeId：major_holding_change（大戶持股較上週增減，params：dir=up|down、value=百分點）、pe_percentile（本益比在自己近 years 年裡的百分位，params：years=1～5、op=lt|gt、value=0～100）。這兩個都沒有接回測；取不到資料時 pass＝null（資料不足）。",
  },
  { group: G[3], method: "DELETE", path: "/api/strategy/indicators", title: "刪除參考指標", query: "id=…" },
  { group: G[3], method: "GET", path: "/api/strategy/catalog", title: "參考指標種類與參數（建立指標前先看）" },
  {
    group: G[3], method: "POST", path: "/api/strategy/backtest", title: "策略回測 1～3 年（隔日開盤成交，對照 0050）",
    body: "{ strategyId, symbols: string[], years: 1|2|3, initialCash, splitDay?: YYYY-MM-DD（樣本外起始日，含當天；給了就分樣本內／樣本外兩段統計）, endDay?: YYYY-MM-DD（回測結束日，不給＝最新） }",
    returns: "reliable（結果能不能當策略表現看）、warning（不能看的原因：用到沒有逐日歷史的指標、零交易、抓不到日K）、result（報酬、最大回撤、勝率、交易明細、對照 0050、unsupported；benchStartDay／benchStartOpen／benchEndDay／benchEndClose 0050 對照起訖價、excessReturnPct 對 0050 超額報酬、informationRatio 資訊比率、trackingErrorPct 追蹤誤差、stats.costPct 手續費＋證交稅佔初始資金%、limitBlocked{buys,sells,events[{day,symbol,side,limit}]} 漲跌停一價鎖死擋掉的單、segments[樣本內／樣本外：start,end,tradingDays,returnPct,benchReturnPct,excessReturnPct,maxDrawdownPct,trades,sells,winRate,fees]）；用到籌碼／基本面／本站評等／儀表分數的條件沒有歷史資料，一律當作不成立",
    note: "成交規則：隔日開盤價成交；開盤一價鎖在漲停（買）或跌停（賣）時當天成交不了，隔天重新判斷。結束日＝endDay（沒給就是最新）與 0050 最後一根日K取較早者（全台股時不給 endDay 也依 0050 截），起點＝結束日往前推 years 年，與策略自動歷年回測同一算法。ETF 依 50 元以下／以上的升降單位判斷漲跌停價；新上市前五日（無漲跌幅限制）未特別處理。",
  },
  { group: G[3], method: "POST", path: "/api/strategy/compare", title: "策略疊圖：多個策略在同一批股票的買賣點比較", body: '{ symbols: string[], strategyIds: string[]（可含 "ai"） }' },
  { group: G[3], method: "GET", path: "/api/strategy/screen", title: "股票來源／篩選的選項", returns: "metrics、positions、counts、aiModes、sourcesHelp（sources 每種格式的完整說明）" },
  {
    group: G[3], method: "POST", path: "/api/strategy/screen", title: "預覽股票來源會選出哪些股票", body: "{ sources, mode: union|intersect, strategyId? }",
    example: '{"sources":[{"source":"ai","mode":"action_picks","count":10},{"source":"metric","metric":"volume_today","position":"top","count":20}],"mode":"union"}',
    returns: "items（symbol、market、name、tags＝來自第幾個來源）、counts（每個來源選出幾檔，-1＝這個來源失敗）、labels、errors[{index,message}]（失敗的來源與原因，例如全市場報價表暫時抓不到）、emptyNotes[{index,message}]（沒失敗但選出 0 檔的來源與原因，例如今日建議因大盤跌破 60 日線暫停）",
    note: `${STOCK_SOURCES_HELP} 依指標排名或全市場來源：全市場即時報價只抓到不到 300 檔時會重抓一次，仍不足就記成來源失敗（errors），不會默默回 0 檔。`,
  },
  { group: G[3], method: "GET", path: "/api/strategy/smart-list", title: "我的智能清單（設定＋清單內容）" },
  { group: G[3], method: "POST", path: "/api/strategy/smart-list", title: "立即更新智能清單", body: '{ action: "run" }' },
  { group: G[3], method: "GET", path: "/api/strategy/alerts", title: "即時提醒設定" },
  { group: G[3], method: "POST", path: "/api/strategy/alerts", title: "儲存即時提醒設定（也含智能清單設定）", body: "GET 回傳的 config，改要改的欄位後整份送回" },
  { group: G[3], method: "POST", path: "/api/strategy/alerts/check", title: "依目前設定檢查一次所有提醒名單",
    returns: "marketPause（大盤跌破 60 日線、本站暫停新的建議買進時的說明，沒有是 null）、items[{symbol、name、price、allBuy、verdict（各策略訊號不一致時的一句綜合判斷，一致時是 null）、marketPause、error（抓不到資料的原因）、lines[{id、name、current（buy|sell|null＝觀察）、summary、unavailable（這次抓不到評等，不是觀察）、paused（買進但本站暫停中，網站不通知）、track{level（strong 歷史表現較好|weak 較差|unknown 沒有成績）、text}}]}]、lists、marketOpen（台股或美股現在是否在正式交易時段；台股認得證交所公告的休市日，假日是 false）、twMarket{status（open|pre-market|closed）、tradingDay（今天台股有沒有交易）、closedReason（休市原因，例如「台股休市（行憲紀念日）」，交易日沒有）、basedOn（休市時訊號用哪一天的收盤，交易日沒有）、nextTradingDay（下一個交易日 YYYY-MM-DD）}、emptyReason{code（no-symbols 名單為空|no-strategies 沒選策略|no-data 抓不到資料）、text}（只在 items 為空時出現；休市不會讓 items 變空，照最近一個交易日收盤計算）、at",
    note: "綜合判斷以本站評等（id＝ai）為準；沒選它時只採計回測兩段都贏買進持有的策略。要有 items：先用 POST /api/strategy/alerts 設定 config.symbols（手動代號，例如 [\"2330\",\"5388\"]）或開 trackWatchlist／trackSmartList，並在 config.strategyIds 選至少一個策略（含 ai）；只開 trackAiPicks 時，大盤跌破 60 日線期間 AI 建議名單是空的，會回 emptyReason=no-symbols。track 是各策略在這檔的歷史成績（strong／weak／unknown＋text），verdict 只在策略訊號不一致時出現。" },
  {
    group: G[3], method: "GET", path: "/api/strategy/alerts/notices", title: "通知紀錄：網站跳過的每一則通知（哪個帳號、來源、規則、時間、內容）",
    query: "from、to（YYYY-MM-DD，台北日期）、source=策略訊號|名單異動|伺服器警示|鬧鐘|測試、limit（預設 100、最多 500）",
    returns: "account、notices[{id、at、atUtc、account、source、rule、title、body、device}]（新到舊）",
    note: "只看得到自己帳號的。2026-12-25 起的通知才有紀錄；開著網站時由網頁跳出並記錄，沒開網站就沒有（伺服器警示的觸發另見 …/server/hits）。",
  },
  { group: G[3], method: "POST", path: "/api/strategy/alerts/notices", title: "記錄通知（網頁自動呼叫，代理不用用）", body: "{ notices: [{ title, body, source, rule }] }（最多 20 則）" },
  {
    group: G[3], method: "GET", path: "/api/strategy/alerts/server", title: "伺服器警示：我的規則、每條最近一次檢查結果、可用的規則種類",
    returns: "rules[{id、symbol、name、kind、params、enabled、rearm、note、summary（規則的一句話）、checks[{symbol、status、detail（例如「現價 1,045，還沒跌破 1,000」）、value、checkedAt、firedAt、dataDate}]}]、lastEval、lastHitAt、kinds[{kind、label、timing（intraday|insti|margin）、when、params[{key、label、type、default、min、max、unit、options}]}]、limits",
    note: "規則存在帳號裡，由伺服器檢查，不用開著網頁：盤中型 09:00～13:40 約每 5 分鐘一次；法人連買 16:00 起、融資暴增 21:30 起，等當天資料公布後檢查一次。目前沒有手機推播，觸發結果要讀 /api/strategy/alerts/server/hits。",
  },
  {
    group: G[3], method: "POST", path: "/api/strategy/alerts/server", title: "新增或修改一條伺服器警示規則",
    body: "{ id?（帶了＝修改，沒帶的欄位沿用原本的）, symbol（台股代號；停損規則可填 * 代表所有填了成本的持股）, kind, params, enabled?, rearm?（盤中型：條件解除後再成立會再通知，同一天最多 3 次）, note? }",
    example: '{"symbol":"2330","kind":"ma_cross_down","params":{"period":20}}',
    returns: "rule",
    note: "kind：price_above、price_below（price 元）、change_above、change_below（pct %）、ma_cross_up、ma_cross_down（period 日）、rsi_above、rsi_below（period、value）、insti_buy_streak（who、days）、margin_surge（days 最多 5、pct）、stop_loss（低於成本 pct %）、etf_premium（pct、dir：both|premium|discount）。每個帳號最多 30 條；參數超出範圍回 400 並說明。",
  },
  { group: G[3], method: "DELETE", path: "/api/strategy/alerts/server", title: "刪除一條伺服器警示規則", query: "id=SA…" },
  {
    group: G[3], method: "POST", path: "/api/strategy/alerts/server/run", title: "伺服器警示：立即檢查一次我所有啟用的規則",
    returns: "result{at、rules、evaluated、fired、hits[]、failed[{symbol、reason}]、note}",
    note: "用最新一筆資料判斷（休市時是上一個交易日；當天法人／融資還沒公布時用前一個交易日，hits 的 dataDate 是資料日）；同一條規則同一個資料日不會重複觸發。排程正在檢查時回 409，1 分鐘後再試。",
  },
  {
    group: G[3], method: "GET", path: "/api/strategy/alerts/server/hits", title: "伺服器警示的觸發紀錄（保留 35 天）",
    query: "from、to（YYYY-MM-DD，台北日期）、symbol、limit（預設 100、最多 500）；或 since=<ISO 時間> 只拿之後的新觸發",
    returns: "hits[{at、atUtc、day、ruleId、symbol、name、kind、value、threshold、dataDate、message、rule、source（cron|manual）}]；帶 since 時另有 hasRules、lastHitAt、nextPollSec（建議幾秒後再問）",
  },
  {
    group: G[3], method: "GET", path: "/api/strategy/alerts/server/runs", title: "伺服器警示的檢查紀錄（查為什麼沒觸發、哪檔資料抓不到）",
    query: "from、to（YYYY-MM-DD）、limit（預設 50、最多 300）",
    returns: "runs[{at、day、source、timing、rules、evaluated、fired、failed[{symbol、reason}]、note}]",
  },
  { group: G[3], method: "GET", path: "/api/strategy/orderbook", title: "即時五檔（台股，最多 20 檔）", query: "symbols=2330,2317" },

  // ───────── 行情與個股 ─────────
  {
    group: G[4],
    method: "GET",
    path: "/api/quote/{symbol}",
    title: "單檔即時報價",
    query: "market=TW|US（可省略，自動判斷）",
    example: "/api/quote/2330",
    returns: "price、change、changePercent、prevClose、tradeDate、tradeTime（上游最後成交時間）、updatedAt（伺服器抓取時間）；台股另有 stale（true＝延遲或過時）、staleReason、dataAgeSec（現在−tradeTime 秒數）、tradeDateIsToday；delayedSource＝\"yahoo\" 代表證交所抓不到、改用 Yahoo 延遲價（約晚 20 分鐘）；realtimeSource＝\"yahoo-tw\" 代表證交所抓不到、改用 Yahoo 奇摩股市即時報價（不延遲）；prevCloseDate＝prevClose 是哪一天的收盤（前一交易日，台北 YYYY-MM-DD）。延遲備援的昨收一律以官方日K前一交易日收盤為準、漲跌依它重算",
    note: "同一檔報價時間不倒退：證交所暫時抓不到時，若手上已有比 Yahoo 延遲價更新的即時價就繼續回它（盤中超過 150 秒沒更新成功會標 stale）。模擬組合與模擬倉成交只用 stale＝false 且非延遲的報價，跟這支同一個來源。",
  },
  {
    group: G[4], method: "GET", path: "/api/explain/{symbol}", title: "為什麼這樣判斷：一檔股票目前結論的完整依據",
    query: "market=TW|US（可省略，自動判斷）", example: "/api/explain/2330",
    returns: "conclusion（還沒持有的結論）、holding（已持有的結論）、reason、rule、supportCount、againstCount、facets[{name、verdict（支持|中性|不支持|無資料）、detail（觸發條件原文）、source、asOf}]、against[]（反方理由）、marketPause（大盤跌破 60 日線、暫停新推薦時的說明，沒有是 null）、levels{zone、pullbackAdd、exit、noChase}、exitRule、changeWhen（改判條件）、history[{days、n、upRate、avgExcess、enough、text}]（同一種結論過去的表現）、similar（相近條件的過去案例）、note、computedAt",
    note: "跟今日建議、AI 問答用同一個評等。只有正在持有的模擬部位想看「買進當下」的依據時，改讀 GET /api/sim-portfolio 的 holdings[].basis。enough＝false 代表樣本太少，不能當依據。",
  },
  { group: G[4], method: "GET", path: "/api/quotes", title: "批次報價", query: "items=TW:2330,TW:2317,US:AAPL" },
  { group: G[4], method: "GET", path: "/api/chart/{symbol}", title: "K 線（日 K 等）", query: "range=today|5d|10d|1m|3m|6m|1y|2y|5y|10y（預設 3m）、market、warmup=1（多抓暖機資料算指標）" },
  { group: G[4], method: "GET", path: "/api/symbol-lookup", title: "用名稱或代號查股票", query: "q=台積電" },
  {
    group: G[4], method: "GET", path: "/api/search", title: "股票篩選（價格、成交量、產業、ETF…）",
    query: "q、market、sectors、minPrice、maxPrice、minVolume、maxVolume、minTurnover、volumeTrends、etf、sortBy、sortDir、limit、offset、withChips",
    returns: "items、total、offset、snapshot；quotesDegraded＝true 時代表全市場報價表這次只抓到一部分，結果不完整（items 是空的也不代表沒有符合的股票），稍後再查",
  },
  {
    group: G[4], method: "GET", path: "/api/valuation/{symbol}", title: "本益比／殖利率河流圖：現在的估值在自己近 5 年的哪個位置（台股個股）",
    example: "/api/valuation/2330",
    returns: "symbol、name、source（finmind|exchange）、asOf、historyDays、historyStart、conclusion（一句結論）、notes[]、per 與 yield 各為 {kind、lines[6 條 {multiple、label}，價格由低到高]、points[最多 60 個月 {date、close、base（隱含 EPS 或每股股利）、bands[6 個價格]}]、current{value、percentile、level（便宜|偏便宜|中間|偏貴|昂貴）}|null、skippedMonths（虧損或沒配息而不畫的月份）}",
    note: "百分位是跟這檔股票自己的過去比，不是買賣建議；高速成長或景氣循環股容易長期偏離。美股、ETF 回 400，查無代號 404，興櫃或資料暫時取不到 503。",
  },
  {
    group: G[4], method: "GET", path: "/api/etf-premium", title: "ETF 即時估計淨值與折溢價（溢價 2% 以上警示）",
    query: "symbols=0050,00878（最多 100 檔；不帶＝全部，依折溢價絕對值由大到小）", example: "/api/etf-premium?symbols=0050,00878",
    returns: "warnPct（2）、discountPct（-2）、count、items[{symbol、name、price、nav（估計淨值）、premiumPct（正＝溢價、負＝折價）、asOf、level（premium|discount|normal）、message}]、note",
    note: "海外、債券、期貨型 ETF 的估計淨值可能落後，折溢價僅供參考。資料取不到回 503。",
  },
  {
    group: G[4], method: "GET", path: "/api/indices", title: "大盤與主要指數；加 scope=global 另附各國指數",
    query: "scope=global（選填）", example: "/api/indices?scope=global",
    returns: "indices；scope=global 時另有 global（各國指數，欄位同 /api/global/markets 的 items）、missing、note",
  },
  {
    group: G[4], method: "GET", path: "/api/global/markets", title: "全球市場：各國股市、加密貨幣、原物料、匯率、殖利率、VIX",
    returns: "items[{key、name、symbol、group（equity|crypto|metal|energy|agri|industrial|bond|fx|vol）、groupName、price、unit、currency、change（較前一收盤，%；isRate＝true 時是百分點）、tradeTime、tradeDay（那筆成交屬於哪個交易日；期貨夜盤歸下一個交易日）、status（交易中|已收盤）、changes{w1、m1、m3、m6、y1}、twImpact{tone（利多|利空|有利有弊|影響不大）、text}、twCorrelation（近一年跟加權指數的相關係數）、twCorrelationText、spark、contract{symbol（合約代號，例 BZG27.NYM）、month（交割月 YYYY-MM）、label（例「2027 年 2 月合約」）、expires（到期日）}（只有期貨有；price、change、w1、m1、spark 都用這張合約）}]、missing、note、generatedAt",
    note: "約延遲 15 分鐘。利多利空是固定的一般關係對照，不是預測；變動小於平常波動一半時是「影響不大」。",
  },
  {
    group: G[4], method: "GET", path: "/api/global/series", title: "全球市場走勢疊圖資料（區間起點以來的漲跌幅）",
    query: "keys=逗號分隔的 key，1～6 個（必填，見 /api/global/markets）、range=1m|3m|6m|1y（預設 3m）", example: "/api/global/series?keys=btc,gold,taiex&range=6m",
    returns: "range、dates[]、series[{key、name、isRate、values[]}]、missing",
  },
  {
    group: G[4], method: "GET", path: "/api/global/macro", title: "總體經濟：通膨、央行利率、公債殖利率、就業、經濟成長、PMI",
    returns: "items[{key、name、group（inflation|rate|bond|job|growth）、value、unit、date（資料所屬期間）、prev、change、meaning（一般解讀）、frequency、source、history[]、note?}]、missing、reasons（抓不到的原因）、unavailable（沒有免費來源的項目）、generatedAt",
  },
  {
    group: G[4], method: "GET", path: "/api/global/calendar", title: "總經行事曆：美國重要數據公布與四大央行利率決議（台北時間）",
    returns: "today、items[{date、time（null＝時間不固定）、title、kind（數據公布|利率決議）、importance（1～3）、status（未公布|已公布|等待更新）、waitNote{delayed（公布超過 24 小時仍未更新＝true）、text（原因：來源抓不到或仍是上一期）}（只在等待更新時有）、values[{name、actual、prev、surprise}]}]、missing、unavailable",
    note: "涵蓋過去 14 天到未來 35 天。沒有免費的市場預期值，surprise 是跟前一期比較。",
  },
  {
    group: G[4], method: "GET", path: "/api/global/linkage", title: "跨資產連動判斷：近 1 週誰動了、常見的連鎖反應有沒有出現",
    returns: "window、items[{id、title、trigger、steps[{name、change、expected、result（符合|相反|變動不大）、why}]、verdict、confirmed、good[]、bad[]}]、quiet（變動不大而不判斷的市場）、macro[]、generatedAt",
    note: "confirmed＝true 才代表每一步都成立；固定規則計算，不用 AI。",
  },
  {
    group: G[4], method: "GET", path: "/api/global/macro-sector", title: "數據變化 → 台股產業推估（本站回測規則＋最新數據）",
    returns: "meta{pairs（檢定組合數）、verified、reference}、drivers[{id、name、unit、change（近 20 個交易日或最新一期的變化）、asOf、state（up 大漲|down 大跌|null 平常）、low、high（門檻）、basis、source{kind（fred|yahoo）、code（序列代號）}、latest{date、value}（最新一筆原始數值）、recent[[日期,數值]]（最近的原始觀測值，日資料 21 筆、週 5 筆、月 13 筆）}]、outlooks[{sector、name、tone（偏強|偏弱|訊號分歧，相對大盤）、signals[{driver、dir、level（verified|reference）、expected（2019 年後平均相對大盤異常超額％，未來 20 個交易日）、train、test、text}]}]、rules[全部規則＋active]、note、generatedAt",
    note: "程式計算、不用 AI；reference＝兩段期間方向一致但統計不夠強，只能當參考。方法見 docs/backtest/2026-12-macro-sector.md。",
  },
  {
    group: G[4], method: "GET", path: "/api/global/linkage-forecast", title: "跨指數連動預測：關係庫、今日異動牽動清單（附回測命中率）、模擬某資產異動",
    query: "asset（資產 key：taiex、spx、ixic、sox、n225、ks11、hsi、sse、dax、btc、gold、silver、platinum、brent、natgas、copper、corn、wheat、soybean、us10y、us30y、dxy、usdtwd、usdjpy、vix）、dir（up|down）、type（bigMove 單日大漲跌|maBreak 突破／跌破 20 日均線；不帶＝兩種都列）、move（實際漲跌幅，%；殖利率為百分點，例如 -2.3；帶了就由正負號決定方向、依是否達異動門檻分級）——帶 asset 才有 simulate",
    returns: "meta{generated、train、testStart、combos、sameSourcePairs、candidates、verified}、assets[{key、name}]、anomalies[{key、name、date、trigger{type、dir、move、z}、triggerName、text、impacts[]、live?（true＝用即時報價判斷、尚未收盤，只供參考、不寫預測）}]、anomalyNote（沒有達門檻異動時寫「今日無達門檻異動」；有資產資料落後時列出）、lagging[{key、name、lastDate、expectedDate}]、moves[{key、name、date、move（最近已收盤單日變動）、liveDate、liveMove、threshold（單日大漲跌門檻，% 或百分點）}]、dataDates{key: 最後收盤日}、missingAssets、dataError、simulate{asset、name、dir、type、move、grade{z、threshold、types[]（空＝未達門檻）、text}（帶 move 才有）、impacts[]}、pairs[{leader、target、sync（同日相關）、lead[領先 1～3 日相關]、bestLead、sameSource、verifiedRules}]、note、generatedAt；impacts[] 項目＝{target、targetName、expect（up|down）、horizon（交易日）、verified、hitRate／baseRate／sampleSize（2019 年起樣本外命中率、不看訊號的基準、事件數）、trainHitRate、expectedMove、avgMove、maxError、type、text}",
    note: "程式計算、不用 AI；2010～2018 找規則、2019 起樣本外驗證（多重比較控制、同源配對排除），verified＝false 的規則不會產生預測。關係庫只有「方向＋異動類型」的規則，move 只決定有沒有達到門檻，預期幅度是歷史同類事件平均、不按本次幅度縮放。天然氣用連續近月，換月那兩天的漲跌不計。美債 2 年期沒有列入（沒有 2010 起的免費殖利率來源）。系統每日 08:00 依 anomalies（不含 live）寫 system linkage 預測。方法見 docs/backtest/2026-12-cross-asset-linkage.md。",
  },
  {
    group: G[4], method: "GET", path: "/api/global/predictions", title: "預測帳本：系統與 Muse 雙方的預測、事後計分、準確度比較",
    query: "from、to（YYYY-MM-DD，預設最近 14 天）、source（system|muse）、kind（linkage|rrg-rotation）、summaryDays（比較摘要看最近幾天，預設 90）",
    returns: "predictions[{id、source、kind、date（帳本日期）、createdAt、target、targetName、expect、horizon、baseDate（起點日）、expectedMove、leader、basis、hitRate、baseRate、sampleSize、confidence、systemRating（stock 才有：寫入當下的本站評等 {code、label、holdingLabel、supportCount、againstCount、confidence、price}）、score（未計分＝null；{endDate（終點交易日；期貨夜盤歸下一個交易日、不會落在週末）、actual、basePrice、baseCloseDate（起點實際收盤日）、endPrice（actual＝endPrice/basePrice−1，殖利率為百分點差）、directionCorrect、hit、error、scoredAt、systemCorrect（stock：同時間評等方向對不對，建議買進＝看漲、先不要買＝不看漲）}）}]、summary{days、bySource[{source、kind（all|linkage|rrg-rotation|stock）、total、scored、directionAccuracy（%）、hitRate（%）、meanError、smallSample（已計分 < 30）}]、headToHead{count、scored、systemCorrect、museCorrect、smallSample}、stockVsRating{scored、museCorrect（小奧個股預測方向答對）、systemCorrect（同時間本站評等答對）、smallSample}}、note、generatedAt",
    note: "預測寫入後不能修改；系統預測每個交易日台北 08:00～08:25 產生，同時計分到期的預測（雙方同一套計分）。",
  },
  {
    group: G[4], method: "GET", path: "/api/market/fund-flow", title: "資金流向結論：方向、理由、風險、部位做法",
    returns: "stance（保守|中性|偏積極）、headline、directions[{kind（現金|類股|避險）、text}]、reasons[]、risks[]、position、note、generatedAt",
    note: "跟今日建議用同一個大盤條件：加權指數跌破 60 日均線、暫停新推薦時一定是保守。",
  },
  { group: G[4], method: "GET", path: "/api/taifex-futures", title: "台指期近月（day＝日盤、night＝夜盤；quote＝夜盤，舊欄位）" },
  { group: G[4], method: "GET", path: "/api/sectors", title: "產業類股名稱清單（漲跌幅、市值、家數請用 /api/market/sector-heatmap）", query: "market=TW|US" },
  {
    group: G[4], method: "GET", path: "/api/market/sector-heatmap", title: "類股熱力圖：每個類股的市值加權漲跌、市值、漲跌家數與成分股",
    query: "exchange=TWSE|TPEX|all（預設 all）", example: "/api/market/sector-heatmap?exchange=TWSE",
    returns: "exchange、sizeBy（marketCap|turnover）、live（是否盤中即時）、tradeDate、stockCount、quoteCoverage（報價覆蓋率%）、note（覆蓋率不到 50% 時才有：報價表暫時抓不到、數字不完整）、sectors[{name、changePercent（昨日市值加權）、size、count、up、down、stocks[前 40 檔]、others?}]、generatedAt",
  },
  {
    group: G[4], method: "GET", path: "/api/market/sector-rrg", title: "類股輪動 RRG：上市／上櫃各類股相對大盤指數的強弱四象限",
    query: "exchange=TWSE（上市對加權指數，預設）|TPEX（上櫃對櫃買指數）", example: "/api/market/sector-rrg?exchange=TPEX",
    returns: "asOf、loadedWeeks、neededWeeks、partial（週資料還沒抓齊）、items[{name、quadrant（leading 領先|weakening 轉弱|lagging 落後|improving 改善）、close、weekChangePercent、tail[最近 6 週 {date、ratio、momentum}]}]、method、generatedAt、exchange（TWSE|TPEX）、benchmark（基準指數名稱）、reason（資料不完整時的原因，齊全時沒有）、summary{headline（一句話判讀）、conclusions[{key（strongest|rising|fading|weakest）、title、reason、items[]}]、strong[]、weak[]、funds{available、days、instiDate、tradeDate、inflow[]、outflow[]、note}、plan{priority[]、watch[]、avoid[]（各項附 reason）、rules[]}、outlook{toLeading[]、toWeakening[]（依最近一週尾跡推估下週可能進入）}、risks[]}；summary 內類股項目為 {name、quadrant、ratio、momentum、ratioChange、momentumChange、heading（右上|右下|左上|左下）、weekChangePercent、flow（inflow|outflow|flat|unknown）、netAmount（近 5 日三大法人買賣超估算金額，元）、turnoverShare（成交值占比%）}",
    note: "引用結論直接用 summary（程式依固定規則算，不要自己重算）。上市 32 個、上櫃 21 個類股（週收盤）；ratio＞100＝相對大盤走強，momentum＞100＝相對強度正在變強。",
  },
  {
    group: G[4], method: "GET", path: "/api/market/institutional-rank", title: "三大法人買賣超排行（單日／近 5 日，附連買連賣天數）",
    query: "investor=foreign|trust|dealer|total、side=buy|sell、days=1|5、exchange=TWSE|TPEX|all（預設 total、buy、1、all）", example: "/api/market/institutional-rank?investor=foreign&side=buy&days=1",
    returns: "items[{rank、symbol、name、exchange、netShares、netLots（張）、estValue（股數×現價估算的金額）、price、changePercent、streakDays（連買或連賣天數）、streakCapped（已達查詢上限）}]、note",
    note: "法人資料約 15:00～16:00 公布，盤中看到的是前一交易日。",
  },
  {
    group: G[4], method: "GET", path: "/api/market/investment-trust", title: "投信動向：投信連買／連賣、近 5／20 日累計買賣超、占量比與占股本比",
    query: "symbol=台股代號（給了只回這一檔）、limit=1～50（名單筆數，預設 30）", example: "/api/market/investment-trust?limit=20",
    returns: "dataDate、historyDays（最多 20 個交易日）、partial、lists{buy5、sell5、streakBuy、streakSell、turnToBuy}[{symbol、name、streakDays（正＝連買、負＝連賣）、streakCapped、net1Lots／net5Lots／net20Lots（張）、est5Value／est20Value（股數×現價估算金額）、volRatio5Pct／volRatio20Pct（占近期均量%）、shareRatio20Pct（占已發行股數%，取不到股數不帶）、turnToBuy（由賣轉買）}]、listLabels、note、computedAt；symbol 模式回 stat（近 20 日投信沒進出＝null）",
    note: "投信合計、不分哪一家（每天哪一家投信在買只有券商分點資料，不提供）。回測 2022～2026 投信訊號沒有穩定贏過 0050，僅供參考。法人資料約 15:00～16:00 公布。",
  },
  {
    group: G[4], method: "GET", path: "/api/market/trust-holdings", title: "投信基金月前十大持股：各投信持有哪些台股、與上月比較、反查某檔被哪幾家投信持有",
    query: "month=YYYYMM（預設最新）；company=投信代碼（例如 A0005 元大投信）或 symbol=台股代號；都不給回各投信概況", example: "/api/market/trust-holdings?symbol=2330",
    returns: "概況：month、months（可查月份）、companies[{id、name、fundCount、topHoldings[{code、name、amount}]}]；company：holdings[{code、name、market、amount（元，月底市值）、fundCount、maxPct、change（新增／加碼／減碼／持平／剔除）、prevAmount、amountChange}]、prevMonth；symbol：holders[{companyId、companyName、amount、prevAmount、change、funds[{fund、rank、pct}]}]；皆附 complete、note",
    note: "來源投信投顧公會（國內股票型基金、國內股票 ETF、國內主動式股票 ETF），次月第 10 個營業日左右公布。只公布每檔基金前十大，不是完整持股；金額增減含股價漲跌。冷快取第一次查詢可能要數十秒。",
  },
  {
    group: G[4], method: "GET", path: "/api/events/calendar", title: "事件行事曆：除權息、法說會、月營收與財報期限、處置／注意股",
    query: "days=1～31（預設 14，超出回 400）", example: "/api/events/calendar?days=14",
    returns: "today、from、to、items[{type（exDividend|conference|monthlyRevenue|financialReport|disposalStart|disposalEnd）、date、symbol、name、board、text}]、disposals[{symbol、name、board、announcedDate、startDate、endDate、reason、round、measures、measuresText}]、attention[{symbol、name、board、date、reason、count}]、partial（有來源沒抓到）",
    note: "月營收（每月 10 日）與財報期限只順延週末，不含國定假日。",
  },
  {
    group: G[4], method: "GET", path: "/api/events/stock/{symbol}", title: "個股事件與風險：處置／注意、除權息、法說會、當沖比、借券賣出",
    example: "/api/events/stock/2330",
    returns: "symbol、today、disposal?（含 label）、attention?、exDividend?（含 daysUntil）、conference?、monthlyRevenueDeadline、financialReportDeadline?、dayTrade?{date、dayTradeShares、ratioPct、level（hot|high|normal）、levelLabel、suspension}、sbl?{date、prevBalance、sold、returned、balance、change、changePct、surge}、warnings[{level（danger|warn|info）、code、text}]",
    note: "只限台股（美股回 400）。當沖比 ≥60%＝過熱（證交所注意股門檻）、≥40%＝偏高；分母是一般交易成交量，數字略偏高。借券賣出餘額只跟前一交易日比較。",
  },
  {
    group: G[4], method: "GET", path: "/api/events/flags", title: "多檔處置／注意股標籤（清單頁用）",
    query: "symbols=2330,2317（最多 100 檔）",
    returns: "today、flags{代號:{symbol、disposal?{startDate、endDate、measuresText、round、upcoming}、attention?{date、reason}}}（沒有事件的代號不會出現）",
  },
  { group: G[4], method: "GET", path: "/api/momentum", title: "技術訊號共振股（候選，不是推薦）", query: "market=TW|US" },
  {
    group: G[4], method: "GET", path: "/api/agent/data-check", title: "多方比對：同一檔各來源的現價／漲跌／昨收／成交量與判斷（資料正確性、即時性）",
    query: "symbol=2330（最多 3 檔：symbol=2330,2317,6488）；或 discrepancies=YYYY-MM-DD 讀那天的差異紀錄",
    example: "/api/agent/data-check?symbol=2330",
    extraPerm: [PERM.MARKET],
    returns: "verdicts（每個欄位：各來源值、採用值、status＝agree 一致／mismatch 不一致／single 只有一個來源／date-gap 交易日不同／time-gap 時間不同步、原因）、summary、freshness（各來源資料時間距離現在幾秒：ageSec＝upstreamLagSec 上游落後＋cacheAgeSec 快取年齡）。採信順序：官方即時＞官方盤後日行情＞Yahoo；不一致會寫進當天差異紀錄",
  },
  { group: G[4], method: "GET", path: "/api/chips-ratios/{symbol}", title: "個股籌碼比率（法人、融資券…）", query: "market" },
  {
    group: G[4], method: "GET", path: "/api/chips-ratios", title: "多檔籌碼比例（大戶持股、外資持股、融資／融券使用率＋前一期）",
    query: "symbols=2330,2317（只收台股代號，單次有上限）；majorPrev=web（短清單時補上一週大戶持股）",
    example: "/api/chips-ratios?symbols=2330,2317",
  },
  {
    group: G[4], method: "GET", path: "/api/indicators/market", title: "市場儀表板：恐懼指數、散戶指數、主力動向、融資使用率、券資比、大盤指數（台股）",
    example: "/api/indicators/market",
    returns: "market、generatedAt、mascot（mood：panic|worried|calm|happy|excited、line 一句話）、gauges[]：每個儀表 key（fear|retail|mainForce|marginUse|shortUse|index）、label、score（0～100，null＝資料暫缺）、level（極低|偏低|中性|偏高|極高；<20／<40／≤60／<80／其餘）、raw（主要原始數字 value、unit、text）、change（較上一期）、summary（程式寫好的一句解說）、asOf（台北日期或時間）、frequency（即時|每日|每週）、source、components[]（合成指標的組成：label、score、text）",
    note: "分數意義：fear 0＝極度恐懼、100＝極度貪婪（加權相對 125 日均線、20 日波動〔反向〕、上市漲跌家數、前 120 檔站上 20 日均線比例、Put/Call 5 日均成交量比〔反向〕、融資 5 日變化；各組成近 1 年百分位或固定刻度，暫缺的組成不參與平均；指數與寬度背離時 summary 會寫）；retail＝小台／微台散戶多空比（−三大法人淨未平倉÷總未平倉），50＝中性、越高散戶越偏多，是反向指標；mainForce＝三大法人現貨買賣超（單日、5 日）＋外資台指期淨未平倉單日變化，越高越偏買（推估，不是券商分點）；marginUse＝全市場融資餘額÷融資限額；shortUse（大盤）＝券資比；index＝加權指數，score 依當日漲跌幅（±5% 到頂）。盤後資料（法人、期貨、融資券、P/C）約 15:00～22:00 公布，盤中看到的是前一交易日。5 分鐘快取。",
  },
  {
    group: G[4], method: "GET", path: "/api/indicators/stock/{symbol}", title: "個股儀表：散戶指數、主力動向、融資／融券使用率、比較指數、推薦度",
    query: "market=TW|US（可省略，自動判斷）",
    example: "/api/indicators/stock/2330",
    returns: "symbol、name、market、generatedAt、mascot、gauges[]（格式同 /api/indicators/market；key：retail|mainForce|marginUse|shortUse|relStrength|recommend）",
    note: "retail＝散戶（集保 50 張以下）持股比例、週變化、融資增減；mainForce＝近 5／20 日三大法人買賣超占成交量、千張大戶持股週變化、400 張以上籌碼集中度週變化、融資增減（反向）；marginUse／shortUse＝融資／融券餘額÷限額（同 /api/chips-ratios）；relStrength 比較指數＝近 20、60 日報酬減加權（美股減 S&P 500）同期報酬，50＝跟大盤一樣，summary 附相對 0050；recommend 推薦度＝本站綜合評等換算（建議買進依把握程度 高 90／中 78／低 66，先不要買 5～40），summary 寫評等名稱與現成的歷史勝率。美股只有 relStrength、recommend。集保週資料的「週變化」要本站累積到上一週才有，之前寫「累積中」。查不到報價回 503。10 分鐘快取。",
  },
  { group: G[4], method: "GET", path: "/api/news-feed", title: "網站新聞牆（系統自動抓的新聞）", query: "offset、limit（最多 50）" },

  // ───────── 推薦、建議與成績 ─────────
  {
    group: G[5],
    method: "GET",
    path: "/api/action-brief",
    title: "今日建議／明日操作（本站推薦名單與理由）",
    returns: "actionBrief{title、mode、picks、listPicks、text、usedAi、generatedAt（AI 解說撰寫時間，沒有 AI 時同 listAt）、listAt（名單計算時間）、listDate（名單是哪一天算的，台北日期）、listAgeSec（名單距今秒數）、marketPause（大盤跌破 60 日線暫停新推薦的說明，沒有是 null）、listCapNote、notChaseSymbol}",
    note: "名單過期時先回上一版（最多等 15 秒背景重算，看 listAt／listDate 判斷新舊），25 秒內一定回應；完全沒有名單、要從頭算時回 503 { error（中文原因）、reason:\"computing\"、retryAfterSec }，約 1 分鐘後再試。",
  },
  { group: G[5], method: "GET", path: "/api/action-brief/limit", title: "我的 AI 建議名單檔數" },
  { group: G[5], method: "POST", path: "/api/action-brief/limit", title: "設定 AI 建議名單檔數", body: "{ limit: 5|10|15|20 }" },
  { group: G[5], method: "GET", path: "/api/action-list-log", title: "AI 建議名單進出紀錄" },
  { group: G[5], method: "GET", path: "/api/rec-ledger", title: "推薦紀錄（推薦價、買點、停損、每日收盤路徑＋0050 對照）" },
  { group: G[5], method: "GET", path: "/api/daily-brief", title: "每日快報" },
  { group: G[5], method: "GET", path: "/api/brief-archive", title: "歷史快報", query: "from、to（YYYY-MM-DD）" },
  { group: G[5], method: "GET", path: "/api/rating-log", title: "評等紀錄（每天的本站評等與之後 1／5／20 日報酬）", query: "from、to、symbols" },
  {
    group: G[5], method: "GET", path: "/api/learning", title: "學習紀錄（推薦失敗檢討）",
    returns: "summary（評等紀錄 1／5／20 日成績彙總）、sample{from、to、records、note}（目前樣本的起訖日與筆數；12/28 換資料庫後舊紀錄合併前樣本較小，note 說明）；?records=1&from=&to= 回逐筆紀錄",
  },
  {
    group: G[5], method: "GET", path: "/api/agent/action-snapshots", title: "今日建議逐日存檔與 1／5／20 日計分（含大盤暫停的反事實、不追標的）",
    query: "view（list 預設｜score）、from、to（YYYY-MM-DD）",
    example: "/api/agent/action-snapshots、/api/agent/action-snapshots?view=score、/api/agent/action-snapshots?view=score&from=2026-12-28&to=2027-01-03",
    returns:
      "view=list：count、items[{day、takenAt（存檔時間，台北）、listAt（名單分析時間）、picks[{symbol、name、label、confidence}]（實際列出的建議買進）、pause（大盤閘門暫停原因，沒有是 null）、wouldPick（暫停時原本會列的前 5 檔＝反事實）、uncapped（暫停前完整排名，最多 20 檔）、notChase{symbol、name}、indexSummary、ai{generatedAt、model、fellBackToLite}（撰寫解說的模型；結論由程式規則算）、degradedReasons}]；view=score：days、items[{day、group（picks｜wouldPick｜notChase）、symbol、name、basePrice、baseDate、results{1|5|20:{endDate、endPrice、returnPct、benchPct（0050 同期）、excessPct、maxDrawdownPct}|null（未到期或資料不足）}}]、stats[{group、horizon、n、winRatePct、avgReturnPct、avgExcessPct、worstDrawdownPct、avoidedPct（notChase：之後跑輸 0050 的比例）}]、weeks[{week（週一日期）、days（這週有存檔的交易日）、stats（同上）}]（每週檢視，新到舊）",
    note: "交易日 09:30～13:30 存一份使用者當下看到的今日建議（名單與 AI 解說都要是當天 09:00 後的，不夠新就等下一輪；11:00 仍不夠新照存並在 missing 寫明缺什麼），之後同一天不再改寫（事前記錄、到期計分、不事後改口）。每份附 listDate（名單日期）、ai（撰寫模型與時間）、notChase 或 notChaseReason、prices（存檔當下價）。基準＝存檔當天官方收盤（baseBasis=close；收盤出來前 basePrice 先放存檔當下價、baseBasis=snapshot，不算報酬），1／5／20 個交易日後的官方收盤計分，程式計算、不經 AI。2026-12-31 起開始累積。",
  },
  {
    group: G[5], method: "GET", path: "/api/agent/rec-portfolio", title: "AI模擬優化倉：AI 每次推薦買一張、照出場規則賣，檢查推薦對不對",
    example: "/api/agent/rec-portfolio",
    returns:
      "start（開始記的日期）、weightRule（建議占總資產比例的規則）、positions[{entryId、symbol、name、paused（大盤暫停中照買）、buyDay、buyTime、buyPrice、shares（1000）、last、lastDay（最新收盤）、pnl（元）、pct、heldDays、stop（出場價）、label、confidence、plan、reason、rank、weightPct（建議占總資產 %，暫停中照買＝0）、weightNote}]、trades[{id（entryId:buy｜entryId:sell）、side（buy｜sell）、day、time、symbol、name、paused、price、shares、amount、fee、reason、pnl（賣出：扣買賣費用的已實現損益，元）、pct、benchPct（同期 0050）、heldDays、won、beatBench、weightPct、weightNote（買進當下的建議比例）}]（新到舊）、stats{all、normal、paused}{buys、sells、open、realized、unrealized、openCost、winRate、avgPct、benchAvgPct、beatBenchRate}、updatedAt、note",
    note: "資料來自推薦紀錄（與推薦回顧「照建議操作」同一支 followOutcome，結果一致），程式計算、不經 AI。每筆新買賣與交易日收盤後的自我檢查都貼在總布告欄（作者「AI模擬優化倉」、每天一個主題「AI模擬優化倉 M/D 買賣紀錄」）；請在該主題回覆你判斷不同的推薦與理由。2026-12-31 起開始累積。",
  },
  {
    group: G[5], method: "GET", path: "/api/agent/dual-board", title: "小奧加權評分 × 本站評等雙榜：前 30、分歧、進度、權重版本（每日程式計算，省 token）",
    query: "date（YYYY-MM-DD，預設最近一個交易日）、top（1～30，預設 30）、view（board 預設｜score＝1／5／20 日計分）",
    example: "/api/agent/dual-board、/api/agent/dual-board?view=score",
    returns:
      "view=board：date（資料日＝收盤交易日）、progress{done、total、pending、complete}、createdAt、updatedAt、completedAt、museStrategy{id、name、version（權重版本雜湊，權重或參數一改就變）、buyScore、weights[{name、weight、backtestable（false＝缺逐日歷史、不可回測）}]}、systemVersion、museBoard[]／systemBoard[]（rank、symbol、name、close、turnover、from（進池來源）、muse{score、buy、passed[{name、weight}]、missing（缺資料條件，不計分、不是 0 分）、missingWeight}、system{code、label、buy、support、against、net（支持−不支持）、confidence、status{kind（buy｜anti_flip_pending＝今天已達買進門檻、等連續 2 日確認｜flip_out_pending＝公布仍買進、今天已不達門檻待確認｜veto＝技術面一票否決｜chips_against＝法人賣超｜below_threshold＝支持／不支持數未達門檻）、text、progress（待確認進度，例如 1/2）}}、museError／systemError）、divergence{museOnly（小奧買、本站不買，真分歧）、systemOnly（本站買、小奧不買，真分歧）、pendingConfirm（看起來不同但系統只是在等連續 2 日確認，不算分歧）：同上並附 muse.hits[{name、weight、pass（true／false／null＝缺資料）、detail}]、system.facets、system.reason}、dataGaps{museMissing、museIncomplete、systemMissing、notBacktestable}、pool{total、bySource（來源→檔數，同一檔可能算在多個來源）、missing（還沒納入的來源「名稱（原因）」，空陣列＝全部納入）、refillTries（已補抓次數）}、notes（股票池備註：哪個來源逾時、補抓結果、篩選 0 檔）、note。view=score：days、firstDate、lastDate、horizons、minSamples、scores[{board（muse｜system）、subset（top＝前30｜buy＝其中達買進門檻／建議買進）、version（all 或各版本）、days、smallSample、horizons[{horizon、n、winRate、avgReturn、avgExcess（vs 0050，百分點）、beatRate、avgMaxDrawdown、worstDrawdown、skipped}]}]、versions[{board、version、firstDate、lastDate、days}]、note",
    note: "股票池＝全市場成交值前 60 檔∪今日建議∪小奧模擬倉候選（每倉最多 20 檔）∪小奧九倉目前持股（總共最多 100 檔）；各倉候選並行抓，逾時或失敗的來源記在 pool.missing，之後的排程再補抓（最多 3 次，補進的股票照樣算分），補不到的在 pool.missing、/scoreboard/dual 與每日布告欄標出，不會無聲只剩成交值前 60（BP81a6）。雙方只在這份池上、同一天收盤資料打分。小奧分數由策略引擎依小奧策略（ST46af0f9d756a4c）當天 16:50 的快照計算——改策略權重隔天自動生效、版本雜湊跟著變，舊版本成績保留。交易日 16:50 起每 5 分鐘算 20 檔，約 1 小時算完；計算中的榜單只含已算完的股票（看 progress）。沒有紀錄回 404。",
    extraPerm: [PERM.SCOREBOARD, PERM.API],
  },
  {
    group: G[5], method: "GET", path: "/api/agent/daily-board", title: "每日布告欄清單：持倉比例、持股、AI推薦（雙榜前 10）、買賣建議、九倉買賣、預測重點、風險提醒（可直接貼群組的純文字）",
    query: "format（json 預設｜text＝text/plain 純文字）",
    example: "/api/agent/daily-board?format=text",
    returns:
      "date、time（台北）、phase（pre-open｜intraday｜closed｜holiday）、phaseLabel、alerts[{symbol、name、kind（處置｜注意｜利空新聞｜消息背離）、text、where（出現在哪些清單）}]（需要注意：清單上的股票）、alertsNote（處置／注意股資料抓不到或不完整時的說明）、events[{title、source、at、importance、sentiment（利多／利空／中性）、symbols、verdict（股價比對結果）、url}]（今日大事件：今天寫入、重要性≥4 的新聞，最多 10 則）、ai[{profile、label（積極派／保守派／AI提議）、note（沒起跑等說明）、dayReturnPct、trades[{side、symbol、name、shares、price}]（今天成交）、pending、holdings[{symbol、name、shares、avgCost、price、pnlPct}]}]、recommend{title、listAt、pause（大盤閘門暫停原因）、note（名單尚未產生）、picks[{symbol、name、rating、confidence、zone{low、high}、addAt、price、exit}]、market（程式算的大盤摘要）、wouldPick[{symbol、name}]（大盤暫停時原本會列的前 5 檔，同 action-snapshots 的反事實）、notChase（先不要買／不建議追那一句：程式選定的標的、支持數與沒跟上的面向，AI 句子只在撰寫當下是同一檔時接上）、notChaseSymbol、watch（AI 寫的留意一句，引用新聞附日期與來源，日期對不上站內新聞會標「待查證」）、aiAt（AI 解說撰寫時間）、model（撰寫模型）、fellBackToLite}、sim{note、totalEquity（九倉總淨值）、cash、cashPct、stockPct、trades、holdings（多個模擬倉合併、不列倉名；weightPct＝佔總淨值%；priceAt＝現價的報價時間（台北 HH:MM:SS）；priceDelayed＝現價是延遲報價（即時來源都抓不到）；atCost＝連延遲報價都沒有，以成本估）}、dual{date、complete、top[{symbol、name、museScore、museBuy、system（本站評等）、systemStatus（本站不是買進時的原因簡述）}]（雙榜前 10）、museOnly、systemOnly、pendingConfirm（「名稱(代號)」字串）、pool{total、bySource、missing}（股票池組成與未納入來源）}（還沒有雙榜紀錄時為 null）、predictions{note（讀不到時的說明）、latestDate、latest[]（最新一批預測）、scored[]（近 7 天到期計分）：{source（系統｜小奧）、kind、target、claim、date、correct、actual、endDate}、accuracy[{source、scored、directionAccuracy、smallSample}]（近 30 天方向正確率）、stockVsRating{scored、museCorrect、systemCorrect、smallSample}}、snapshotTime（盤中排程快照超過 2 分鐘時模擬倉段現抓、time＝現在，其他段沿用的快照時間 HH:MM）、text（同 format=text）",
    note: "排程每 5 分鐘（盤前到收盤後）先算好存快照，呼叫時直接回快照、不必等（盤中快照超過 15 分鐘、其他時段超過 12 小時才現算）；time＝快照時間，小奧最新名單段落一律即時。需要注意＝清單上的股票（AI 三派持股／委託／今日買賣、今日建議、小奧模擬倉）中的處置股、注意股，以及今天寫入的新聞裡標利空或股價背離的；今日大事件＝今天 POST /api/agent/news 寫入、importance≥4 的新聞（寫新聞時把重要性標準確，大事件段落才會準）。只讀既有資料：不觸發今日建議重算、不呼叫 AI、不寫入任何模擬組合或模擬倉；今天的名單還沒算出來時寫「名單尚未產生」。AI 模擬組合的損益% 已扣假設賣出成本，模擬倉的損益% 是現價對均價（跟各自網頁一致）。format=text 段落順序固定：■ 持倉比例 → ■ 持股名稱、均價 → --- → ■ AI推薦（雙榜前 10＋分歧重點）→ --- → ■ 買賣建議整理（今日建議＋AI 模擬組合三派）→ ■ 今日九倉買賣 → ■ 預測重點（預測帳本最新一批、近 7 天計分、近 30 天方向正確率）→ ■ 風險提醒（需要注意＋今日大事件）→ ■ 小奧最新名單 → 免責聲明（BP81a6）。需要「API 串接」權限，服務金鑰也可以。",
    extraPerm: [PERM.API],
  },
  {
    group: G[5], method: "POST", path: "/api/agent/daily-board/note", title: "寫入每日布告欄的「小奧最新名單」段落（覆寫最新一份；GET 同路徑讀目前這份）",
    body: "{ text（必填，4000 字內，純文字、可換行）, slot?（班次標記，20 字內，例如 \"08:30\"、\"20:30\"） }",
    example: '{ "slot": "08:30", "text": "雙榜前五：…\n建議操作：…" }',
    returns: "{ ok, note{ text、slot、updatedAt（ISO）、by（寫入帳號） } }；GET 回 { note }（沒寫過＝null）",
    note: "寫入後 GET /api/agent/daily-board?format=text 會在系統清單最後、免責聲明前接一段「■ 小奧最新名單（slot 班，更新 M/D HH:MM）」＋text；format=json 多 museNote 欄位；/admin 布告欄頂端同步顯示。只保留最新一份，舊的直接覆蓋；同一台伺服器立刻生效，其他台最晚 60 秒。LINE 端只抓 daily-board 一支即可（FBab8f87）。",
    extraPerm: [PERM.API],
  },
  { group: G[5], method: "GET", path: "/api/watchlist/advice", title: "關注股的操作建議（買／賣／續抱／不買）", query: "items=TW:2330:1,US:AAPL:0（第三段 1＝有持股）" },

  // ───────── AI 問答與 AI 模擬組合 ─────────
  {
    group: G[6], method: "POST", path: "/api/ask", title: "問本站 AI（跟網站右下角同一個）",
    body: "{ question（500 字內）, symbol?, history?: [{role,content}] }",
    note: "用的是免費額度：請循序呼叫、每題間隔至少 10 秒，不要大量轟炸。AI 只會用這個帳號有權限的資料回答（例如沒有「全球市場」權限就不會附總經資料，並說明需要開通）。",
  },
  {
    group: G[6], method: "POST", path: "/api/help-ask", title: "問操作手冊（教學助手：網站怎麼用）",
    body: "{ question, history?: [{role,content}] }",
    returns: "answer、usedAi、model?、sections（引用的手冊章節）",
    note: "登入即可；用的是免費額度。",
  },
  {
    group: G[6], method: "POST", path: "/api/ask-feedback", title: "對某則 AI 回答按讚／倒讚／回報，或「🛠 回報網站」",
    body: "{ rating: up|down|report, question, answer, reason?, symbol?, model? }；「🛠 回報網站」（跟 AI 面板上方同一個）用 { rating: \"site\", reason: \"回報內容\", page?: \"/stock/2330\" }",
    note: "AI 代理回報問題請優先用 POST /api/agent/issues：有分類與預期／實際／證據欄位、可用 GET 追蹤處理進度、會觸發自動修改。",
  },
  { group: G[6], method: "GET", path: "/api/sim-portfolio", title: "AI 模擬組合（虛擬 100 萬照本站評等自動買賣；積極派／保守派／Muse 提案三條路線）", query: "profile=aggressive|conservative|muse（預設 aggressive＝積極派）、trades=N（只回最近 N 筆交易；帶了就不附 holdings[].basis）",
    returns: "perf、cash、holdings[{symbol、name、shares、avgCost、price、pnlPct、stopPrice、label、reason（買進日、價格、當時評等與理由的一句話）、basis{buys[{at、price、shares、kind、label、reason、facets（各面向支持／中性／不支持）、supportCount、againstCount、zone、exit、riskNote、marketNote}]、latest{at、label、action、why}、stillValid、stillValidNote、sources（各面向資料來源）}}]、trades（每筆有 ratingLabel、reason、slot，含賣出）、nav、reviews；profile、profileLabel、profileSummary；premarket（今天 08:30 盤前名單，不成交：buys[{symbol、name、shares、price、amount、why}]、sells、candidates[{symbol、name、why}]、holdings[{symbol、name、shares、stopPrice、why}]、note；今天還沒產生就沒有）、tick（今天的連續檢查摘要：count、trades、last（最後一格 HHM0）、lastAt、note、holiday）、rules.slots（時點說明）；保守派另有 ruleNotes（規則說明）與 lastDecision{at、slot、notes、candidates[{symbol、name、why}]、holdings[{symbol、name、why}]}（最近一次重點時點每檔買或不買的原因）",
    note: "時點（三條路線相同）：08:30 盤前名單（參考前一日收盤，不成交）；09:00～13:25 每 30 分鐘連續檢查，停損、停利紀律（保守派另有獲利保護線、掛前一日低點買進）等價格觸發的出場與新買進用即時價立即撮合，trades[].slot＝那一格的 HHM0（例如 0910）；09:30、11:00、12:30 重點時點另外依評等轉弱減碼／出場、加碼並留決策紀錄；14:35 結算。basis 是下單當下存的紀錄，不是事後補寫；早期交易沒有面向快照時 facets＝null。保守派（profile=conservative）候選讀未縮量的 AI 建議清單前 20 檔，不寫 AI 檢討、不附 basis、沒有 /archive 封存。" },
  { group: G[6], method: "GET", path: "/api/sim-portfolio/archive", title: "AI 模擬組合完整紀錄", query: "kind=trades|decisions|daily、month=YYYY-MM" },
  { group: G[6], method: "GET", path: "/api/sim-portfolio/proposal", title: "Muse 提案影子組合：可調參數表、目前提案、回測、採用條件",
    returns: "tunable[{key、label、min、max、int、default、current（現行保守派）、proposal}]、proposal{id、at、by、params、reason、baseParams、backtest{periods[{label、proposalPct、currentPct、proposalMddPct、currentMddPct}]、beatsCurrent、note}}、proposalDiff[{key、label、from、to}]、adopt{backtest、live、proposalReturnPct、consReturnPct、ok、why}、shadow、proposalHistory、adoptions、currentParams、howTo" },
  { group: G[6], method: "POST", path: "/api/sim-portfolio/proposal", title: "Muse 提案：送出保守派參數調整，開影子組合並行跑",
    body: "{params:{參數:數字}, reason:\"為什麼要改、依據\"}；params 只寫要改的（相對現行保守派），key 與範圍見 GET 的 tunable",
    example: "{\"params\":{\"atrMultiple\":2.5,\"expiryDays\":30},\"reason\":\"近一個月停損太早被洗出場…\"}",
    returns: "ok、proposal、note",
    note: "需要「API 串接」權限。一天只能送一份；送出後影子組合從 100 萬重新開始（下一個盤中時點起），舊提案移進 proposalHistory。回測由開發端跑、寫進 proposal.backtest；回測與同期實盤都贏過現行保守派時由管理員決定是否採用（API 金鑰不能採用）。" },
  { group: G[6], method: "GET", path: "/api/sim-portfolio/compare", title: "路線比較：積極派、保守派、Muse 提案、Muse 自己的策略模擬倉",
    returns: "lanes[{profile、label、started、startDay、nav、totalReturnPct、vsEtfPct、maxDrawdownPct、winRatePct、holdings、sinceShadowPct（影子組合起跑以來同期報酬）}]、shadowStartDay、adopt、museOwn{account、name、sims[{name、strategyName、equity、returnPct、excessVs0050Pct、maxDrawdownPct…}]}" },

  // ───────── 我的關注與庫存 ─────────
  { group: G[7], method: "GET", path: "/api/watchlist", title: "我的關注清單與庫存" },
  {
    group: G[7], method: "PUT", path: "/api/watchlist", title: "整份換新關注清單與庫存（先 GET，改完整份送回）",
    body: "{ items: [{ symbol, market: TW|US, name, shares?, costBasis?, buyDate?, sales? }] }",
    note: "這是整份覆蓋：漏掉的股票會被移除，一定要先 GET 再改。",
  },
  // ───────── 紀錄與版本（只能讀，沒有任何刪除紀錄的 API） ─────────
  {
    group: G[8], method: "GET", path: "/api/agent/logs", title: "查詢紀錄（版本更新、回饋、歷史數據摘要、資料差異、資料庫用量）",
    query: "kind=versions|feedback|history|discrepancy|usage（必填）、from、to（YYYY-MM-DD，預設最近 7 天）、limit（預設 100，最多 1000）",
    example: "/api/agent/logs?kind=versions&limit=20",
    returns: "items（新到舊）、source（redis／archive／db）；feedback 一般帳號只看自己的，管理員看全部；usage 只有管理員",
    note: "每一版更新都有版本紀錄（commit、說明、來源 auto-fix／手動、測試結果）；紀錄只增不刪。",
  },
  {
    group: G[8], method: "GET", path: "/api/agent/system", title: "系統開關狀態（API 是否開放、自動修改發布是否開啟）",
    returns: "{ apiKeysEnabled, autoFixEnabled, updatedAt }；要改開關只有系統管理員能在帳號設定頁操作",
  },
];

/**
 * API 更新紀錄（新到舊）——GET /api/agent/guide 的 changes、docs/API使用說明.md 都讀這一份。
 * **改了 API_ENDPOINTS（新增 API、改參數或說明）就要在最前面補一筆**，catalogVersion 填 catalogVersion() 的新值；
 * 測試（agentApiGuide.test.ts）會擋：第一筆的 catalogVersion 必須等於目前目錄的版本號。
 * AI 代理比對版本號就知道有新功能，不用人工通知。
 */
export interface ApiChange {
  date: string;
  catalogVersion: string;
  items: string[];
}

export const API_CHANGELOG: ApiChange[] = [
  {
    date: "2026-12-31",
    catalogVersion: "d2653c815d00",
    items: [
      "GET /api/agent/action-snapshots（FBcb7e68 退回）：存檔改存使用者當下看到的今日建議（09:30～13:30；名單與 AI 解說都要是當天 09:00 後的，不夠新等下一輪，11:00 仍不夠新照存並在 missing 寫明缺什麼）；每份新增 listDate、missing、notChaseReason、prices（存檔當下價）；計分 basePrice 收盤前先放存檔當下價（baseBasis=snapshot，不算報酬），收盤後改官方收盤（baseBasis=close）。12/31 那份是修正前版本（盤前名單）。",
      "POST /api/agent/news（FB1360e8）：原物料價格消息背離時 flags 改寫「原物料價格消息、受惠與受害方向可能相反」、該檔加 commodityMixed: true；沒有 symbolSentiments、摘要卻明載某檔反向走勢的不判背離（無法比對、summaryOpposite: true、flags「標記方向不一致」）。",
      "GET /api/agent/rec-portfolio：持有中的現價改用即時報價（跟網站頁面一致），抓不到才用最新收盤；之前當天新買、收盤前 pnl 是 null。",
    ],
  },
  {
    date: "2026-12-31",
    catalogVersion: "ba14765ce9cc",
    items: [
      "模擬倉（FB8ae9fd、FB18150143、FB2f01b670 退回）：成交量歷史與「上一次成功的排名」改存資料庫，GitHub 排程上的自動檢查也讀得到（之前只有手動 run 讀得到，自動檢查的成交量 5 日平均名單整份變空）；成交量歷史讀不到時也改用上一次成功的排名；自動連續檢查第一次改在 09:05（09:00 開盤集合競價結果還沒反映到報價，持股沒有今天的價而沒檢查停損）。",
      "新增 GET /api/agent/rec-portfolio（AI模擬優化倉）：AI 建議名單每次新推薦以推薦價買 1 張、照出場規則（跌破出場價／評等轉先不要買／持有滿 20 交易日）賣出，大盤暫停時原本會推薦的照買並標 paused、成績分開；每筆含建議占總資產比例。新買賣與每個交易日收盤自我檢查同步貼在總布告欄（作者「AI模擬優化倉」），請小奧在當天主題回覆檢查意見。",
    ],
  },
  {
    date: "2026-12-31",
    catalogVersion: "02e982db6020",
    items: [
      "報價：開盤前 08:30～09:00 證交所試撮（模擬撮合、尚未成交）不再當成交價——上市櫃單檔與全市場報價這段時間一律是前一交易日官方收盤（跟 08:30 以前一致），盤前寫入的新聞比對會判「待下一個交易時段驗證」（FB55435：08:31 台林 +7.13%、全景 −9.98% 都是試撮價）。",
      "POST /api/agent/news：處置／注意股公告股價反向達背離時，flags 改寫「處置不必然下跌」，check.symbols 該檔加 disposalMixed: true（FB55435）。",
      "GET /api/agent/daily-board：新增 ■ 預測重點段（在 ■ 今日九倉買賣 與 ■ 風險提醒 之間）：預測帳本最新一批（系統與小奧，寫入後不可改）、近 7 天到期計分、近 30 天雙方方向正確率、個股預測對照本站評等；json 新增 predictions（BP81a6）。",
      "GET /api/agent/daily-board：■ 買賣建議整理補齊大盤摘要、暫停時原本符合的前 5 檔、先不要買／不建議追與理由、留意、AI 解說撰寫時間與模型（結論由程式規則算）；json recommend 新增 market、wouldPick、notChase、notChaseSymbol、watch、aiAt、model、fellBackToLite（BP81a6）。",
      "GET /api/agent/dual-board：股票池加入小奧九倉目前持股；今日建議與各倉候選改並行抓，逾時的來源之後排程再補抓（最多 3 次）；pool 新增 missing（未納入來源與原因）、refillTries，daily-board 的 dual.pool 與 /scoreboard/dual 同步顯示（BP81a6、FB7e4c93）。",
      "今日建議：【近期重大消息】每則由程式標台北日期與來源（超過 3 天標舊聞），AI 的「留意」引用時要照抄；寫出的日期不在站內新聞日期或今天裡，程式就地標「日期與站內新聞不符，待查證」（FBcb7e68 需求 5）。",
      "GET /api/agent/action-snapshots?view=score：新增 weeks（依存檔日所在週分組的統計，新到舊），每週檢視直接看這裡（FBcb7e68 需求 6）。",
    ],
  },
  {
    date: "2026-12-30",
    catalogVersion: "b1093cd747bd",
    items: [
      "GET /api/agent/daily-board：format=text 改成固定段落順序（持倉比例 → 持股名稱、均價 → --- → AI推薦 → --- → 買賣建議整理 → 今日九倉買賣 → 風險提醒 → 小奧最新名單）；json 新增 sim.totalEquity／cash／cashPct／stockPct、holdings[].weightPct、dual（雙榜前 10 與分歧）；AI 模擬組合空手時寫出規則原因（BP81a6）。舊標題「■ 小奧的模擬倉」「■ 需要注意」「■ 今日大事件」改併入新段落，用標題切段的程式要跟著改。",
      "報價：證交所即時報價中斷時先改用 Yahoo 奇摩股市即時報價（不延遲、可成交），再不行才用延遲備援（FB18150143、FBc66dde 退回）。",
      "POST /api/strategy/sims/{id}/run：9 秒內沒做完回 pending＋runId，GET 同路徑 ?runId= 查結果；回應與 checkLog 新增 snapshot（快照編號、最後報價時間、各來源檔數）；持股沒有即時K改用最後可用的今天報價檢查停損，名單整輪 0 檔但有持股時不再整輪跳過（FB8ae9fd、FBc6bf1c、FB18150143）。",
      "新增 GET /api/agent/action-snapshots：今日建議每天存檔一次（不改寫），view=score 看 picks／暫停反事實 wouldPick／不追 notChase 三組的 1／5／20 日報酬、超額 vs 0050、最大回撤（FBcb7e68）；GET /api/learning 新增 sample（樣本起訖與換資料庫說明）。",
      "GET /api/agent/dual-board：system 新增 status（結論原因分類與說明），divergence 新增 pendingConfirm——系統已達門檻只是在等連續 2 日確認的（例如 2379）不再算進 museOnly 分歧（FB7e4c93）。雙榜計分只算兩邊各自的前 30 名，分歧清單本來就不計分，待確認不會被算成系統看空。",
      "GET /api/quote/{symbol}：新增 prevCloseDate；延遲備援的昨收改以官方日K前一交易日為準（FBba4bc6：Yahoo 日K缺一天時曾拿前前日收盤）。模擬倉列表／明細即時估值新增 priceMix、mixedDates、dataStale（FBba4bc6）。",
      "GET /api/agent/daily-board：盤中快照超過 2 分鐘時模擬倉段（現價、今日買賣）現抓、time 為現在並附 snapshotTime；只有延遲價時顯示價格並標 priceDelayed，atCost 只在連延遲價都沒有時出現（FBc66dde）。",
    ],
  },
  {
    date: "2026-12-30",
    catalogVersion: "709188134548",
    items: [
      "盤中報價（FB8ae9fd、FBc66dde、FB18150143）：盤中自動檢查與每日布告欄的報價改為跟 /api/quote 同一份即時價（排程向正式站轉抓、過期報價同步等重抓），不再拿到落後約 20 分鐘的延遲價；GET /api/agent/daily-board 的 sim.holdings 新增 priceAt（報價時間），text 持股標題附「現價 HH:MM」，以成本估時寫明原因。",
    ],
  },
  {
    date: "2026-12-30",
    catalogVersion: "c5342aee9c26",
    items: [
      "POST /api/agent/news：未經證實的宣稱（標題、摘要或 tags 含無證據、未證實、傳聞、網傳、勒索集團點名等）股價反向達背離時，flags 寫「宣稱未證實、市場未買單」，跟一般背離分開；check.symbols 該檔附 claimUnverified: true 與 timeline（公司若發重訊證實或否認，台股會出現在時間軸的 official）。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "7eb32c2e4ce3",
    items: [
      "POST /api/agent/news：利空的獲利警告類消息（獲利警告、盈警、預虧、淨利大減等）股價卻大漲達背離時，flags 加「獲利警告但股價大漲：可能利空已提前反映」，check.symbols 該檔附 pricedIn: true 與 timeline 網址。",
      "GET /api/agent/news?symbol=0631.HK&timeline=30：某檔近 N 日（預設 30、最多 90）公告時間軸，合併寫入的新聞、台股重大訊息與媒體新聞，新到舊。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "35643c6c46da",
    items: [
      "GET /api/agent/daily-board 擴充成「需要注意＋今日大事件＋原有清單」：alerts（清單上的處置股、注意股、今天利空或股價背離的新聞，附出現在哪些清單）、events（今天寫入、importance≥4 的新聞）；format=text 這兩段排在最前面。改成排程每 5 分鐘預先算好快照、呼叫直接回，定時來抓不用等。大事件取自 POST /api/agent/news，請把 importance 標準確。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "8b5787d9f5a9",
    items: [
      "新增 POST /api/agent/daily-board/note（FBab8f87）：小奧寫入「小奧最新名單」段落 { text, slot? }，GET /api/agent/daily-board 的 format=text 會接在系統清單後面（標示班次與更新時間）、json 多 museNote 欄位；LINE 端只抓 daily-board 一支即可。",
      "排程工作（AI 模擬組合三派、盤中型與收盤型模擬倉、學習、警示、雙榜、策略自動歷年回測）改由 GitHub Actions 執行（省 Vercel 免費 CPU），時點與規則不變；API 不變。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "87ea4e261a90",
    items: [
      "省 Vercel 免費 CPU 額度（30 天用量 98%）：AI 模擬組合三派與盤中型模擬倉的盤中連續檢查由每 10 分鐘改為每 30 分鐘（09:00、09:30…13:00 各一格；重點時點不變，tick／checkLog 的 slot 代號因此只會是整點或半點）；雙榜股票池由最多 320 檔縮為 100 檔（成交值前 60＋今日建議＋每個小奧模擬倉最多 20 檔）。API 路徑與欄位不變。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "bb727899d336",
    items: [
      "新增 GET /api/agent/daily-board（每日布告欄清單）：AI 模擬組合三派（積極派、保守派、AI提議）、今日建議、小奧模擬倉（合併、不列倉名）到當下為止的買賣、持股、均價、現價、損益%；format=text 回可直接貼 LINE 群組的純文字，給例行排程抓取。/admin 布告欄最上面有同一份文字可複製。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "0dbb2e30b34e",
    items: [
      "新增 GET /api/agent/dual-board（小奧加權評分 × 本站評等雙榜，BP281b278b89db459f 第一、二階段）：每個交易日 16:50 起在同一份股票池（成交值前 200∪今日建議∪小奧模擬倉候選）上，用策略引擎算小奧策略 ST46af0f9d756a4c 的分數、用本站綜合評等算系統分數，一次回傳雙榜前 30、分歧清單（附兩邊理由與逐項命中）、計算進度、權重版本；缺資料的條件列 missing、不計分。?view=score 看雙榜前 30 的 1／5／20 交易日勝率、平均報酬、超額 vs 0050、最大回撤，依權重版本分開、舊版本保留。網頁：/scoreboard/dual（雙榜比較）。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "4360514199ec",
    items: [
      "AI 模擬組合（GET /api/sim-portfolio，積極派／保守派／Muse 提案）改盤中隨時交易：08:30 盤前名單（回應新增 premarket，不成交）、09:00～13:25 每 10 分鐘連續檢查（停損、停利紀律等價格觸發的出場與新買進即時撮合；回應新增 tick 摘要；trades[].slot 會出現 0900、0910… 這類格子代號）、09:30／11:00／12:30 重點時點另外依評等轉弱減碼／出場與加碼。評等轉弱的賣出只在重點時點判斷；同一檔同方向未成交一天只記一筆。保守派的停利紀律改成每次檢查（原本一天一次）、每日規則（期限、急跌、急漲）在當天第一次執行時跑（通常是 09:00 那次）。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "7c20d2506309",
    items: [
      "模擬倉併發（FBceffd94）：同一個模擬倉同一時間只會有一個執行（手動 run、盤中自動檢查、收盤結算、手動下單共用一把鎖），後到的等前一個做完、重讀最新持股現金再判斷；run 等超過 60 秒、trade 等超過 30 秒回 409。每筆交易新增 runId、slot（寫入來源）；run 回應新增 runId、slot、coverage、stale、lastQuoteAt、recentCheck。12/29 13:00 價值倉、評分倉各 3 筆重複買進會標記作廢（明細 voidedTrades，不進勝率與統計，持股現金不變）。",
      "盤中型模擬倉時程改為：08:30～08:59 盤前檢查（列今日觀察／預計買進，不成交，checkLog slot=0830）、09:00～13:25 每 10 分鐘連續檢查有買點就成交（有交易或異常記 slot=cont，其餘併進每日 slot=summary 摘要）、10:00／11:30／13:00 重點時點一定記一筆；自動檢查前 2 分鐘內剛有檢查（含手動）就沿用、不重複決策。詳見 POST /api/strategy/sims/{id}/run 的說明。",
      "模擬倉資料（FB18150143、FB2f01b670）：20 檔都抓不到今天即時K也會記一筆 scanned=0 的 checkLog，缺資料原因分延遲報價／抓取失敗／停牌無成交並附報價時間；盤中多倉共用同一份報價快照；依成交量等指標排名抓不到全市場報價時改用上一次成功的排名或昨收量能排名（note 標明備援與資料時間），不再整份名單變空。",
      "模擬倉即時估值（FB3721c721）：GET /api/strategy/sims 與明細的 sim 新增 equityLive、returnPctLive、asOf、intraday、costBasedSymbols、bench0050Live、excessVs0050Live；equity／returnPct 與收盤 nav 口徑不變。",
    ],
  },
  {
    date: "2026-12-29",
    catalogVersion: "bd099660ffd3",
    items: [
      "新聞（POST /api/agent/news）：港股代號寫 5 位數（01347.HK、00700.HK）會自動去前導零成 4 位（1347.HK、0700.HK）再比對報價，symbolSentiments 的鍵同步；沒有報價時 flags 分「格式不支援」與「暫時抓不到報價」兩種。韓股請寫 005930.KS。",
      "連動預測（GET /api/global/linkage-forecast）：修正資料日期落後（日 K 收盤缺漏改用小時線補、不再沿用舊快取）；新增 anomalyNote（沒有異動時寫「今日無達門檻異動」、列出落後資產）、lagging、moves（各資產變動與門檻）、即時報價判斷的 live 異動；simulate 可帶 move=實際漲跌幅依門檻分級。資產由 18 個擴充為 25 個（加白銀、鉑金、天然氣、玉米、小麥、黃豆、美債 30 年），關係庫重跑後已驗證規則仍是 206 條，其中 182 條沿用、24 條舊規則因組合變多（多重比較控制更嚴）不再通過、新增 24 條都與新資產有關。GET /api/global/markets 新增美國 30 年期殖利率與 tradeDay。",
    ],
  },
  {
    date: "2026-12-28",
    catalogVersion: "fe3cb6c6f464",
    items: [
      "新增 Muse 提案影子組合：POST /api/sim-portfolio/proposal {params, reason} 送出保守派參數調整（可調的 key 與範圍見 GET /api/sim-portfolio/proposal 的 tunable；一天一份），系統另開 100 萬的影子組合照你的參數並行跑（GET /api/sim-portfolio?profile=muse）。開發端回測後結果寫在 proposal.backtest；回測與同期實盤都贏過現行保守派時，由管理員決定是否採用，採用後保守派改用你的參數。",
      "新增 GET /api/sim-portfolio/compare：積極派、保守派、Muse 提案、你自己的策略模擬倉並排比較；sinceShadowPct＝影子組合起跑以來同一段期間的報酬。",
    ],
  },  {
    date: "2026-12-28",
    catalogVersion: "f1a40fdccc6e",
    items: ["GET /api/market/sector-rrg 說明用詞更正：ratio＞100 是「相對大盤走強」（跟大盤比的強弱高於這個類股近 10 週的平常水準），不等於累積漲幅贏大盤；summary 文字同步改用「相對大盤走強／走弱」。"],
  },
  {
    date: "2026-12-28",
    catalogVersion: "e3a28f239586",
    items: [
      "POST /api/strategy/alerts/check：說明補上要有 items 的設定方式（config.symbols 手動代號或 trackWatchlist／trackSmartList，且 strategyIds 至少選一個）；大盤跌破 60 日線期間只追 AI 建議名單會回 no-symbols。",
      "伺服器警示建立規則（POST /api/strategy/alerts/server）：股票清單一時沒載完時改用報價查名稱，上市櫃股票不會再誤報「股票清單裡找不到」。",
      "2026-12-28 起本站資料庫改用 Turso；帳號 AustinMuse 的舊資料暫時讀不到，Upstash 額度重置後由開發端合併。",
    ],
  },
  {
    date: "2026-12-28",
    catalogVersion: "d28259e57ffe",
    items: [
      "GET /api/action-brief：名單過期時先回上一版（最多等 15 秒背景重算），25 秒內一定回應；完全沒有名單要從頭算時回 503 { error（中文原因）、reason:\"computing\"、retryAfterSec }。回應新增 listDate（名單是哪一天算的）、listAgeSec、marketPause。每檔現價最多等 5 秒，抓不到就不附。",
    ],
  },
  {
    date: "2026-12-28",
    catalogVersion: "5d169a49a2ca",
    items: [
      "GET /api/quote/{symbol}：同一檔報價時間不再倒退——證交所暫時抓不到、退到 Yahoo 延遲價時，若手上已有更新的即時價就繼續回即時價。台股報價新增 stale（延遲或盤中超過 150 秒沒更新成功＝true）、staleReason、dataAgeSec（現在−tradeTime 秒數）、tradeDateIsToday。模擬組合／模擬倉成交只用 stale＝false 且非延遲的報價。",
    ],
  },
  {
    date: "2026-12-28",
    catalogVersion: "db9fbf522235",
    items: [
      "模擬倉（盤中檢查與收盤執行）：名單掃描覆蓋率不到 50% 時先重抓缺日K的股票，仍不到就暫停新買進（賣出與停損停利照常）；checkLog.note 寫跳過的檔數、代號與缺資料原因，持股缺資料另外警示。",
    ],
  },

  {
    date: "2026-12-28",
    catalogVersion: "ac21f921b2e9",
    items: [
      "POST /api/agent/predictions：個股預測查不到本站評等時改成只退回那一筆（rejected 附原因），同批其他預測照常寫入，不再整批 400；本站評等涵蓋所有上市櫃股票，不限今日建議名單。",
      "大盤閘門文字（marketPause、listCapNote、模擬倉 note）：盤中改用跟 GET /api/indices 同一來源的即時加權指數，並標「（盤中 HH:MM）」；收盤定案後用日K收盤、不標時間。今日建議名單本身有快取，名單裡的文字是產生當下的時間。",
    ],
  },
  {
    date: "2026-12-28",
    catalogVersion: "dd015bd9b1b2",
    items: [
      "AI 模擬組合分兩派：GET /api/sim-portfolio 預設＝積極派（原本的組合，規則與歷史不變）；?profile=conservative＝保守派（新帳戶 100 萬，12/28 起跑）：10 檔×淨值10%、候選＝AI 建議清單前 20（不套大盤跌破 60 日線暫停）、買價掛前一日低點、停損＝買價−2×ATR、評等轉弱不賣、20 交易日期限＋每週延長、獲利保護線、停損後冷卻 20 日、加權<20 日線不買、急跌買 00632R／急漲買 00631L。保守派回應多 ruleNotes（規則說明）與 lastDecision（最近一次每檔買或不買的原因）。規則來源與回測：docs/backtest/2026-12-sim-rules-diff.md。",
    ],
  },
  {
    date: "2026-12-28",
    catalogVersion: "3803fcd3ffe9",
    items: [
      "預測計分修正（小奧 FB7f120a42d9274286）：期貨的夜盤（交易所當地 18:00 後）歸下一個交易日，計分不再把交易中的價格當成週末收盤；score 新增 basePrice、baseCloseDate、endPrice 可直接複算 actual。12/26 布蘭特那筆已刪除舊計分、明天 08:00 以 12/28 收盤重算。",
      "預測帳本新增個股預測：POST /api/agent/predictions 的 kind 可用 stock（target＝台股代號、expect＝up|down、horizon＝1～20 個交易日、expectedMove＝%）。寫入時系統自動附上當下的本站綜合評等快照 systemRating；到期用已收盤日K計分，score 另附 systemCorrect（同時間評等方向對不對：建議買進＝看漲、先不要買＝不看漲）；GET /api/global/predictions 的 summary 新增 stockVsRating（小奧 vs 本站評等的方向答對數），可用 kind=stock 篩選。",
    ],
  },
  {
    date: "2026-12-27",
    catalogVersion: "91b442cc60ab",
    items: [
      "新增 GET /api/market/investment-trust（投信動向）：每檔投信連買／連賣天數、近 5／20 日累計買賣超（張、估算金額）、占近期均量比、占已發行股數比，名單 buy5／sell5／streakBuy／streakSell／turnToBuy；?symbol= 查單一檔。投信合計、不分哪一家。",
      "新增 GET /api/market/trust-holdings（投信基金月前十大持股，來源投信投顧公會）：各投信概況、?company= 單一投信持股與上月比較（新增／加碼／減碼／剔除）、?symbol= 反查被哪幾家投信列在基金前十大。",
      "兩支都屬新權限「投信動向」（代碼 51），管理員可單獨開關；回測 2022～2026 投信訊號沒有穩定贏過 0050，僅供參考、未接進本站評等。",
    ],
  },
  {
    date: "2026-12-27",
    catalogVersion: "476181a3df70",
    items: [
      "模擬倉明細 GET /api/strategy/sims/{id} 與 /api/strategy/accounts 的 0050 對照改口徑：報酬率一律以起始資金 initialCash 為基準（原以首日收盤淨值為基準、首日恆為 0），與列表 returnPct 同一算法；0050 以建倉參考價為基準（13:30 前建立＝當日開盤，之後＝當日收盤，休市＝前一交易日收盤），vs0050 新增 bench0050BasePrice、bench0050BaseDay、bench0050BaseField。",
      "策略歷年回測 history.result 新增 symbolList、skippedSymbols、years、initialCash、splitDay、dataLastDay、benchStartDay／benchStartOpen、benchEndDay／benchEndClose、note；0050 日K比個股慢一天時，回測一併截到 0050 那天（舊結果會重跑）。POST /api/strategy/backtest 新增 endDay 與相同的結束日算法，result 附 0050 起訖價，可用清單重現 history。",
      "新聞 check（POST /api/agent/news）：消息發布日晚於報價的交易日（例如週六的週報）也判「無法比對、待下一個交易時段驗證」，同一則新聞同一交易日的代號一律套同一判斷；週報／月報等彙整型消息不用單日漲跌判背離；reason 與 flags 註明比對日期（例如「12/24 單日 -3.04%」）。",
    ],
  },
  {
    date: "2026-12-26",
    catalogVersion: "6053b04418a0",
    items: [
      "系統每日連動預測的產生與計分時段改為每個交易日台北 08:00～08:25（原寫 06:30～07:55，那段沒有排程觸發）。GET /api/global/linkage-forecast 加 dataError（行情取不到時的原因）、missingAssets、dataDates（各資產判斷用的最後收盤日）。sector-rrg 的 summary.plan.watch 也收「轉弱／落後但法人在買」的類股，法人流入的排前面；conclusions 的「正在轉強」只列這週動能仍在上升的改善象限類股。",
    ],
  },
  {
    date: "2026-12-26",
    catalogVersion: "a8d29e5d8843",
    items: [
      "新增 GET /api/global/linkage-forecast：跨指數連動預測。18 檔資產兩兩的關係庫（同日與領先 1～3 日相關、同源標示）、以已收盤資料判斷的今日異動（單日大漲跌、突破／跌破 20 日均線）與牽動清單，每條附 2019 年起樣本外命中率、不看訊號的基準與事件數；帶 asset、dir、type 可模擬某資產異動會牽動誰。未驗證的規則標 verified=false、不產生預測。",
      "新增預測帳本：GET /api/global/predictions、GET /api/agent/predictions 查系統與 Muse 雙方的預測、事後計分與準確度比較（方向正確率、命中率、樣本少標示、同題對照）；POST /api/agent/predictions 寫自己的預測（kind=linkage 或 rrg-rotation），寫入後不能修改，同一天同一 id 再寫回 rejected。系統每天台北 06:30～07:55 產生連動與類股輪動預測並計分到期的預測，雙方同一套計分。",
    ],
  },
  {
    date: "2026-12-26",
    catalogVersion: "474d5818e1b6",
    items: [
      "GET /api/market/sector-rrg 新增 summary：白話結論（最強／轉強／轉弱／最弱各前 3）、強弱排行、資金流向（近 5 日法人估算金額＋成交比重）、布局分類（優先／觀察／避開，附理由與風險）、下週可能進入領先／轉弱的類股。原有欄位不變。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "9e8e1fd2b5b3",
    items: [
      "GET /api/market/sector-rrg 加上櫃類股：exchange=TPEX（基準＝櫃買指數，資料來自櫃買中心），不帶參數仍是上市。回傳新增 exchange、benchmark、reason（資料不完整時的原因），原有欄位不變。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "ddb16513c37f",
    items: [
      "參考指標新增兩種選股條件（POST /api/strategy/indicators 的 typeId）：major_holding_change（大戶持股較上週增加／減少幾個百分點）、pe_percentile（本益比在這檔自己近 1～5 年的百分位）。只適用台股、沒有接回測、資料不足不當成成立。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "e1400c84dd82",
    items: [
      "POST /api/ask：AI 只用提問帳號有權限的資料回答（沒有「全球市場」就不附總經與產業推估、沒有「重大新聞與研究」就不附新聞、沒有「今日建議」就不附今日建議名單、沒有「基本行情」就不附個股資料），並照實說明需要開通。API 金鑰的權限一律跟著帳號當下的權限。",
      "GET /api/watchlist/advice（本站評等）改為需要「基本行情」權限；智能清單權限也能讀寫 GET／POST /api/strategy/alerts 的設定（底下的檢查、伺服器警示仍只限「即時提醒」）。",
      "API 目錄補上 GET /api/chips-ratios（多檔籌碼比例）、POST /api/help-ask（問操作手冊）。不存在的 API 路徑回 404。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "e20b034cc72b",
    items: [
      "權限拆分：原本的「行情瀏覽」拆成 基本行情、每日焦點、市場熱度、全球市場、事件行事曆、重大新聞與研究；「今日建議」拆出 推薦總覽、推薦回顧；「模擬倉與策略」拆成 模擬倉、策略庫、策略回測、智能清單、即時提醒。既有帳號自動擁有拆分後的全部（功能不變），管理員之後可以逐項取消。",
      "GET /api/agent 的 endpoints 只列這個帳號有權限的 API（權限不夠的不再列出來標 why）；why 只剩「這把金鑰只能讀取」「API 金鑰不能呼叫」。GET /api/agent/news、/api/agent/research 需要「重大新聞與研究」權限。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "7e354094e2a0",
    items: [
      "GET /api/global/macro-sector 的 drivers[] 新增原始數據：source{kind（fred|yahoo）、code（FRED 序列代號，如 CPIAUCSL、UNRATE、ICSA、DGS10）}、latest{date、value}（最新一筆原始數值）、recent[[日期,數值]]（最近的原始觀測值：日資料 21 筆、週 5 筆、月 13 筆）。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "52ac06dac7d3",
    items: [
      "新增 GET /api/global/macro-sector：數據變化 → 台股產業推估。用 2010～2018 找規則、2019 起驗證 15 個數據 × 22 個產業；回傳各數據目前的變化與大漲／大跌門檻、目前觸發的規則與各產業偏強／偏弱、全部規則（level＝verified 嚴格驗證通過、reference 兩段期間方向一致但統計不夠強）。網頁在 /global?tab=outlook。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "fc98781f9bf0",
    items: [
      "GET /api/global/markets：期貨項目新增 contract{symbol、month、label、expires}。布蘭特、WTI、天然氣改用還沒到期的近月合約（跟新聞報的結算價同一張，例如 12/25 布蘭特是 BZG27＝2027 年 2 月合約、12/24 結算 90.80），price、change、w1、m1、spark 都用同一張合約；換月當天漲跌用新合約自己的前一日收盤。期貨休市日不再顯示 0%，改顯示最近一個交易日的漲跌。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "03cc4e8cb87f",
    items: [
      "GET /api/global/calendar：status＝等待更新時附 waitNote{delayed、text}（公布超過 24 小時仍未更新＝delayed true，text 寫原因）。網站已設定 FRED 金鑰，PCE、零售銷售、初領失業金會在來源更新後自動填入 actual／prev，跟 /api/global/macro、linkage 同一來源。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "20d150e5c058",
    items: [
      "POST /api/strategy/alerts/check：marketOpen 認得證交所公告的台股休市日（國定假日是 false）；新增 twMarket（status、tradingDay、closedReason、basedOn、nextTradingDay）；items 為空時附 emptyReason{code、text}（名單為空／沒選策略／抓不到資料）。休市日照最近一個交易日收盤計算 track／verdict，不會因休市變空。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "a576e093cf15",
    items: [
      "GET /api/strategy/accounts 的 equity、returnPct 改用即時報價計算，跟單一模擬倉頁一致。",
      "代操作不能替對方新建模擬倉（POST /api/strategy/sims?account= 沒帶 id 會回 403）。",
      "策略歷年回測的說明文字寫明固定 20 檔大型股與起訖日期。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "f8797b6b7436",
    items: [
      "新增帳號連結：GET /api/strategy/accounts（自己與已連結帳號的模擬倉績效、贏 0050、最大回撤、勝率、策略、回報）、GET /api/strategy/accounts/judgement（各帳號持股差異、原因與本站評等結論）。網頁在 /sim/accounts。",
      "/api/strategy/sims（含明細）、/api/strategy/strategies、/api/strategy/indicators 的 GET 可加 ?account=對方帳號；要先在網頁帳號設定連結。對方開放代操作時，模擬倉 POST 也可加 account；刪除與改策略一律不行。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "a84c11b912c7",
    items: [
      "新增 GET /api/explain/{symbol}：為什麼這樣判斷——各面向的觸發條件原文、資料來源與日期、反方理由、同一種結論過去的表現、出場與改判條件、大盤暫停說明。網頁在個股頁「為什麼這樣判斷」。",
      "GET /api/strategy/strategies 每個策略新增 history：建立或修改後自動跑 3 年歷年回測（固定 20 檔大型股、最近 1 年樣本外、含交易成本與漲跌停鎖死），附總報酬、年化、最大回撤、勝率、對 0050 的差距；status 不是 verified 就是未驗證。",
      "POST /api/strategy/alerts/check 的 lines[].track：自訂策略改用歷年回測的結果；未驗證的策略不再算進 verdict 的「另有幾個策略同方向」。",
      "GET /api/global/markets 修正：Yahoo 日 K 缺最新一天時，1 週～1 年的變化改從最近成交日往回算；期貨的 1 週、1 個月改用同一張合約，不再把換月價差算成漲跌；股市指數附成分股計價幣別。","GET /api/global/macro 的 CPI 年增率改用未經季節調整的指數（跟官方公布的一致），新增 prevDate（前值是哪一期）。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "ba69305b76c3",
    items: [
      "新增「全球市場」：GET /api/global/markets（各國股市、加密貨幣、原物料、匯率、殖利率、VIX，附各期間變化與對台股的影響）、GET /api/global/series（最多 6 個市場的走勢疊圖）、GET /api/global/macro（總體經濟）、GET /api/global/calendar（總經行事曆，台北時間）、GET /api/global/linkage（跨資產連動判斷）。網頁在 /global，首頁有精簡版。",
      "新增 GET /api/market/fund-flow：資金流向結論（方向、理由、風險、部位做法），跟今日建議用同一個大盤條件。",
      "GET /api/indices 可加 scope=global 另附各國指數。",
      "GET /api/indicators/market 的每個儀表新增 impact：目前對什麼偏多或偏空、理由。",
    ],
  },
  {
    date: "2026-12-25",
    catalogVersion: "72eedba09b55",
    items: [
      "GET /api/sim-portfolio 的 holdings 新增 reason（一句話買進理由）與 basis（當時評等、各面向、價位、最近檢視、訊號是否仍成立、資料來源）；basis 只有不帶 trades 時才附。",
      "API 金鑰可以同時有多把：在帳號設定頁新增不會讓舊的失效，排程與小工具請各用一把。完整內容只在產生時顯示一次，忘記就再開一把。",
      "新聞 check：消息方向與股價相反但不到 3%、或平盤，改判「無法比對」（以前誤判「一致」）；check.symbols 每檔新增 reason 寫明理由。方向以你填的為準，系統不會自動反轉，原物料消息請用 symbolSentiments 逐檔指定。",
      "新增 GET /api/strategy/alerts/notices：網站跳過的每一則通知（帳號、來源、規則、時間、內容）。",
      "POST /api/strategy/alerts/check 新增 marketPause（本站暫停新的建議買進時的說明）與 lines[].paused、lines[].unavailable；暫停期間網站不再通知 AI 策略的買進。",
      "模擬倉執行說明：建議名單為空時一律附大盤與 60 日線數值；沒有日K的股票會列出代號。",
    ],
  },
  {
    date: "2026-12-24",
    catalogVersion: "20e7e4ea5203",
    items: [
      "新增「布告欄」：GET／POST／PATCH /api/agent/board，跟開發端、管理員互相公告、提問、提案、記錄決定與進度；可以回覆、標已讀，看得到誰讀過。title、body 太長會回 400，不會默默截斷。",
      "GET /api/agent 新增 inbox（收件匣）：沒讀過的布告、等你驗證的回報、指派給你的任務、等你回話的回報。每次開始工作先看這裡，total＝0 就沒有待辦。",
      "GET /api/agent/issues 每筆新增 thread（完整往來時間軸）、lastAt、lastRole，並可用 since 只拿有新動作的；開發端現在可以直接在回報裡留言問你。內容太長被截斷時，回應的 truncated 會列出是哪些欄位（title 120、detail 1000、expected／actual 500、evidence 800、note 1000 字）。",
      "伺服器警示的 etf_premium 只接受 ETF（00 開頭的代號），其他代號回 400。",
    ],
  },
  {
    date: "2026-12-24",
    catalogVersion: "db1f1e57f28a",
    items: [
      "新增「伺服器警示」：GET／POST／DELETE /api/strategy/alerts/server（12 種規則：價格、漲跌幅、均線、RSI、法人連買、融資暴增、停損、ETF 折溢價）、POST …/server/run（立即檢查）、GET …/server/hits（觸發紀錄）、GET …/server/runs（檢查紀錄）。伺服器自動檢查，不用開著網頁；目前沒有手機推播。",
      "新增 GET /api/valuation/{symbol}（本益比／殖利率河流圖與近 5 年百分位）、GET /api/etf-premium（ETF 估計淨值與折溢價，溢價 2% 以上警示）。",
      "POST /api/strategy/alerts/check 的 items 新增 verdict（訊號不一致時的一句綜合判斷）、lines[].track（這個策略的歷史成績）。",
      "GET /api/search 新增 quotesDegraded：全市場報價表只抓到一部分時為 true，空清單不代表沒有符合的股票。",
    ],
  },
  {
    date: "2026-12-24",
    catalogVersion: "f809ca48b17e",
    items: [
      "GET /api/market/sector-heatmap 新增 note：全市場報價覆蓋率不到 50% 時說明數字不完整（以前報價表暫時抓不到時只回空 sectors）；報價表殘缺時會等一下重抓一次。",
    ],
  },
  {
    date: "2026-12-24",
    catalogVersion: "ac08a7e5eed3",
    items: [
      "新增「市場熱度」：GET /api/market/sector-heatmap（類股熱力圖，大小＝市值、紅漲綠跌、含成分股）、GET /api/market/sector-rrg（類股輪動 RRG 四象限）、GET /api/market/institutional-rank（三大法人買賣超雙榜，單日／近 5 日、連買連賣天數）。網頁在 /market。",
      "新增「事件行事曆」：GET /api/events/calendar（除權息、法說會、財報與月營收期限、處置／注意股）、GET /api/events/stock/{symbol}（個股事件與風險，含當沖比、借券賣出）、GET /api/events/flags（多檔處置／注意標籤）。網頁在 /calendar；建議清單與模擬組合裡的處置／注意股加紅／橘警示標籤。",
      "POST /api/strategy/backtest 新增 splitDay（樣本外起始日）；result 新增 excessReturnPct、informationRatio、trackingErrorPct、stats.costPct、limitBlocked（漲跌停鎖死擋單）、segments（樣本內／樣本外分段）。",
      "參考指標新增 market_gauge（市場儀表：fear／retail／mainForce／marginUse／shortUse）與 stock_gauge（個股儀表：retail／mainForce／marginUse／shortUse／relStrength／recommend），條件 lt／gt 0～100；沒有逐日歷史，回測列在 unsupported。",
      "POST /api/strategy/screen 新增 emptyNotes（選出 0 檔的來源與原因）；全市場報價表抓不到時記成來源失敗（errors），不再默默回 0 檔。模擬倉名單為空時執行說明寫明原因並記檢查紀錄。",
      "GET /api/sectors 說明改為「類股名稱清單」；各類股漲跌幅、市值、漲跌家數改用 /api/market/sector-heatmap。",
    ],
  },
  {
    date: "2026-12-24",
    catalogVersion: "e9a5aa6dad59",
    items: [
      "新增 GET /api/indicators/market：市場儀表板（恐懼指數、散戶指數〔小台／微台散戶多空比〕、主力動向〔三大法人現貨＋外資台指期〕、全市場融資使用率、券資比、大盤指數），每個儀表都有 0～100 分數、五級、一句解說與組成明細。",
      "新增 GET /api/indicators/stock/{symbol}：個股儀表（散戶指數、主力動向、融資／融券使用率、比較指數〔相對加權／S&P 500，附相對 0050〕、推薦度〔本站評等換算〕）。",
      "GET /api/chips-ratios/{symbol} 的 majorHolders 多 retailPercent（50 張以下散戶持股比例）與 concentrationPercent（400 張以上持股比例），上一週有累積到時附 prevRetailPercent、prevConcentrationPercent。",
    ],
  },
  {
    date: "2026-12-24",
    catalogVersion: "71607208782c",
    items: [
      "網站改名為「AI投資雷達」（原「股情雷達」），網址與 API 不變；小工具名稱請一併改成「AI投資雷達」。",
      "GET /api/taifex-futures 新增 day（日盤 08:45~13:45）與 night（夜盤）兩個欄位，各有 status（trading／closed／halted）、asOf；原本的 quote 仍是夜盤。",
      "美股／港股／日股報價與日 K：資料源某天的日 K 整根缺漏時（例如 12/22 美股），改用當天小時線補回，漲跌幅不再拿前兩個交易日的收盤當基準；新聞 check 的 changePercent 跟著修正。",
    ],
  },
  {
    date: "2026-12-23",
    catalogVersion: "1a4c0a6d0681",
    items: [
      "POST /api/agent/issues 可帶 logCategory（code／data-query／website／news／strategy／data／other）與 proposedBy（user／agent／developer），GET 會回傳並可用這兩個參數篩選；開發端指派的任務 proposedBy＝developer。",
      "新聞 check：消息在該股最近一次成交之後才發布（例如收盤後的消息）改判「無法比對」並寫「待下一個交易時段驗證」，不再拿公布前的收盤價判背離。",
      "POST /api/strategy/backtest 回傳 reliable 與 warning：策略用到沒有逐日歷史的指標（本站評等、籌碼、基本面）或零交易時明講，0% 不再像「沒賺沒賠」。",
    ],
  },
  {
    date: "2026-12-23",
    catalogVersion: "a1c7f4ab0901",
    items: [
      "POST /api/agent/news 每筆可帶 symbolSentiments 逐檔指定利多／利空（同一則新聞對不同股票方向不同時用），check 依逐檔方向判斷背離；check.symbols 每檔附 sentiment。",
      "修正：港股（0700.HK）、日股（6857.T）報價漲跌幅一律 0%；收盤後第一次查報價可能回前一個交易日的價格（上櫃 5274 案例）。",
    ],
  },
  {
    date: "2026-12-23",
    catalogVersion: "ca72096f0e82",
    items: [
      "新增 GET /api/agent/guide：一次拿到全部 API 用法、版本號與更新紀錄；GET /api/agent 也附 catalogVersion。",
      "新增 POST／GET /api/agent/research：市場快照（每天 8 個時點）、歷史事件（1990 年起）、研究結論，只增不刪；網站頁面 /research。",
      "POST /api/agent/news 可帶 runId（自訂批次）與 slot（排程時點），回傳 batchId；GET /api/agent/news 可用 batch、slot 篩選。",
      "GET /api/strategy/sims/{id}：nav 每天附 0050 收盤與報酬率、超額百分點，另有 vs0050 整段摘要。",
      "股票來源 sources 補完整格式說明（GET /api/strategy/screen 的 sourcesHelp）；格式不認得的來源回 400 並指出第幾個。",
      "API 支援跨網域呼叫（CORS），小工具可在瀏覽器直接用金鑰呼叫。",
      "POST /api/ask-feedback 補 rating=site（回報網站）寫法；AI 代理回報問題優先用 /api/agent/issues。",
    ],
  },
  {
    date: "2026-12-22",
    catalogVersion: "",
    items: ["AI 代理 API 上線：API 金鑰、問題回報看板、新聞寫入、模擬倉與策略操作、紀錄查詢。"],
  },
];

/** 32 位 FNV-1a（純 JS，前後端都能用；不需要 node:crypto）。 */
function fnv1a(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** API 目錄版本號：API_ENDPOINTS 任何一個字改了就會變（12 碼十六進位）。 */
export function catalogVersion(): string {
  const text = JSON.stringify(API_ENDPOINTS);
  return (fnv1a(text, 0x811c9dc5).toString(16).padStart(8, "0") + fnv1a(text, 0x01234567).toString(16).padStart(8, "0")).slice(0, 12);
}

/** 更新紀錄：since（YYYY-MM-DD）以後的，新到舊。 */
export function changesSince(since?: string): ApiChange[] {
  return since ? API_CHANGELOG.filter((c) => c.date >= since) : API_CHANGELOG;
}

export const AGENT_RULES = [
  "每天第一次工作前 GET /api/agent/guide，跟上次記下的 catalogVersion 比對；不一樣就讀 changes 的新項目，照新說明使用。",
  "第一步呼叫 GET /api/agent，只用 allowed＝true 的 API。",
  "改資料前先讀、改完再讀一次確認；刪除或整份覆蓋（PUT /api/watchlist）前先確認內容。",
  "發現資料錯誤、功能異常、AI 回答錯誤：用 POST /api/agent/issues 回報，附上預期、實際、證據（網址或數字）。",
  "每次開始工作先看 GET /api/agent 回傳的 inbox：total 大於 0 就先處理——board（GET /api/agent/board?unread=1 看完、該回的回覆後標已讀）、verify、assigned、replies。",
  "想問開發端、提出想法、記錄決定或進度：用 POST /api/agent/board；具體的錯誤用 POST /api/agent/issues。",
  "定期 GET /api/agent/issues?view=review 看開發者修好的項目，實際重新驗證後 confirm 或 rework。",
  "也要看 GET /api/agent/issues?mine=assigned&view=open：開發者指派給你的驗證任務，做完用 action=done 回報結果。",
  "時間一律用 ISO 8601 含時區（台灣 +08:00）；日期 YYYY-MM-DD（台北）。",
  "每個帳號每分鐘最多 120 次；證交所資料與 AI 問答都有免費額度限制，請循序、少量呼叫（AI 問答每題間隔至少 10 秒）。",
  "收到「🔐」開頭的錯誤（權限不足、金鑰不能做的事）就停下來告訴使用者，不要換方法繞過。",
  "不要把 API 金鑰寫進回覆、檔案或公開的地方。",
];

export interface EndpointAccess extends ApiEndpointDoc {
  allowed: boolean;
  why?: string;
}

/** 帳號權限夠不夠用這個 API（不管金鑰範圍） */
export function canSeeEndpoint(perms: readonly number[], e: Pick<ApiEndpointDoc, "path" | "extraPerm">): boolean {
  const access = routeAccess(e.path.replace(/\{[^}]+\}/g, "x"));
  return (access.kind === "public" || hasPerm(perms, access.need)) && (!e.extraPerm || hasPerm(perms, e.extraPerm));
}

const permLabel = (codes: readonly number[]) =>
  codes.map((c) => PERMISSION_LIST.find((p) => p.code === c)?.label ?? String(c)).join("或");

/**
 * 某個身分看得到的 API 與能不能用（跟 proxy 同一套規則：routeAccess＋金鑰範圍＋金鑰禁止路徑＋route 內的額外權限）。
 * 2026-12-25 使用者：「有權限的人才能看到自己可以使用的功能」→ 帳號權限不夠的 API 直接不列（不再列出來標 why），
 * 只保留「權限夠、但這把金鑰只能讀取／金鑰不能呼叫」的說明。
 */
export function endpointsFor(perms: readonly number[], scope: ApiKeyScope | null): EndpointAccess[] {
  return API_ENDPOINTS.filter((e) => canSeeEndpoint(perms, e)).map((e) => {
    const path = e.path.replace(/\{[^}]+\}/g, "x");
    const access = routeAccess(path);
    const need = access.kind === "public" ? [] : access.need;
    let why: string | undefined;
    if (scope && isApiKeyBlocked(path)) why = "API 金鑰不能呼叫";
    else if (!hasPerm(perms, need)) why = `需要「${permLabel(need)}」權限`;
    else if (e.extraPerm && !hasPerm(perms, e.extraPerm)) why = `需要「${permLabel(e.extraPerm)}」權限`;
    else if (scope === "read" && e.method !== "GET") why = "這把金鑰只能讀取";
    return { ...e, allowed: !why, ...(why ? { why } : {}) };
  });
}
