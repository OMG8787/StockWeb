# PROGRESS.md — 專案現況與工作日誌

> **給接手這個專案的 Claude Code：** 這份文件是為了讓你在完全沒有先前對話紀錄的情況下，
> 也能看懂這個 repo 每個資料夾/檔案在幹嘛、目前做到哪、之前修過什麼問題。
> 每次修改完程式碼準備回覆使用者之前，**先讀這份文件掌握現況，回覆前再照 CLAUDE.md
> 的規定更新這份文件並 push**（見下方「跨裝置接續規則」）。

## 這是什麼專案

**股情雷達 StockRadar**——台股／美股股票研究網站。即時查詢報價、互動 K 線圖、篩選排行、
AI 問答。Next.js (App Router) + TypeScript + Tailwind CSS，圖表用
[lightweight-charts](https://github.com/tradingview/lightweight-charts)。

**2026-09-11 起改為私人／家人使用**（見下方工作日誌）：網站現在有進入密碼保護
（`src/proxy.ts` + `/unlock`），不再是對外公開服務；AI 問答也因此改成會直接給明確的
個人看法/推薦，不再強制客觀中立、不再附加免責聲明——**這個決定的前提是「網站已經真的做了
存取限制」，如果之後又要把網站改回公開，AI 問答的系統提示詞（`lib/ai/ask.ts`）務必要
改回客觀描述、不做買賣建議的版本，順序不能顛倒。**

- **正式站**：https://stock-web-rho.vercel.app（2026-10-07 起，OMG8787 的 Vercel 專案 stock-web，Hobby；帳號制登入，帳號存 Google 試算表，見 docs/auth-setup.md）。舊站 stock-web-blond.vercel.app 在 hj110b13-Andy 的 Vercel，已不再更新。
- **GitHub**：hj110b13-Andy/Stock-web
- **開發分支**：`claude/relaxed-curie-c69kp0`（所有工作都在這個分支上，push 上去 Vercel 會自動部署）
- **功能完整說明、環境變數設定、資料來源限制**：見 `README.md`，這份文件不重複列，只補「檔案功能地圖」跟「工作日誌」。

## 資料夾與檔案功能地圖

原文已搬到 [docs/FILE-MAP.md](docs/FILE-MAP.md)（2026-12-28，內容未改）；要找某個檔案負責什麼，先 grep 那份。

## 目前所有功能（快速索引，細節見 README.md）

首頁大盤指數/AI快報/關注清單、個股頁報價+K線+技術訊號（均線位置/均線多空排列/RSI/
MACD含0軸強弱判讀/KD/布林通道）+
基本面（含P/B）+籌碼面（三大法人買賣超/融資融券，僅台股）+重大訊息公告（僅台股）+
AI問答+到價提醒、搜尋/篩選頁（產業多選+價格區間自訂+漲跌幅自訂區間+成交量區間+
「價量關係」偏多/偏空/中性多選篩選，**2026-09-14 新增後三項**，價量關係是技術分析
的價漲/跌量增推論、非真實買賣單資料，見下方工作日誌與已知問題）、每日焦點榜單（漲跌幅/成交量/技術
訊號共振）、**重大新聞頁**（AI 置頂可能影響大盤的重大消息+白話摘要+無限捲動瀏覽近期
所有新聞與真實籌碼/技術資料卡，卡片分成摘要跟連結兩塊，不會整張卡片直接跳走）、
**今日建議頁**（給沒有股市背景的人看的白話「今天該怎麼做」，專有名詞都會順帶解釋）、
AI 多輪問答（任何個股問答都會附上自己的技術訊號、不只技術訊號共振股才有；可分析整個
關注清單、依持股成本算損益、綜合基本面/財報/籌碼面/消息面/技術面給出明確看法，且不
只套用升息單一角度分析漲跌關聯；會整合重大新聞頁已篩選的置頂事件；可引用真實新聞與
財報——台股月營收年增率/季報EPS、美股季度EPS，新聞來源 Google 新聞 RSS 中英雙語；
回答刻意設計成新手也看得懂，術語會順帶白話解釋）、每日 AI 快報（4 段式：大盤與台美
連動/台股焦點/美股焦點/近期重點回顧，Vercel Cron 排程）、關注清單＋持股成本追蹤
（localStorage，登入後跨裝置同步）、到價提醒（目前僅網頁內顯示）、深色模式、共用 Redis 快取
（**2026-09-11 起正式站已設定，Upstash 免費方案**）、背景自動預熱（GitHub Actions 每 5 分鐘）、
**台股三個板全涵蓋：上市（TWSE）+上櫃（TPEx）+興櫃（Emerging，2026-09-20 新增，363 檔，
報價/K線/月營收/季報EPS，個股頁與 AI 問答會主動說明興櫃的議價交易制度與風險；興櫃刻意
不進排行榜/篩選頁）**、
Google 登入（選用）、全站密碼保護（`SITE_PASSWORD`）、全站 SEO metadata。**全站不使用
任何示範/假資料**——抓不到就誠實顯示「資料暫缺」。**網站現在是密碼保護的私人工具，不是對外公開
服務**，AI 問答會直接給明確推薦/看法，這點跟一般公開股票網站的「不做投資建議」慣例不同，見
「重要慣例與限制」。

## 重要慣例與限制

- **紅漲綠跌**：台灣/中國市場慣例，跟美股常見的反過來，全站配色與 `format.ts` 都照這個做。
- **AI 問答的建議尺度跟網站是否公開綁在一起，不是單純的文案風格選擇**：網站現在有密碼保護
  （見下方工作日誌 2026-09-11、`src/proxy.ts`），只有使用者跟家人用，所以 `lib/ai/ask.ts`
  的系統提示詞允許直接給明確個人看法/推薦。**這個前提很重要**：台灣證券投顧法規管的是「對不
  特定多數人」提供投資推介，判斷基準是網站有沒有做存取限制，不是使用者自己覺得是不是私人
  用途。如果之後把密碼保護拿掉、或網站又變成任何人都能進來，AI 問答務必要改回客觀數據描述、
  不做買賣建議/漲跌預測的版本（`getMultiSignalStocks` 在 `lib/data/momentum.ts` 的註解本來就是
  照這個原則設計的——2026-09-21 `lib/data/index.ts` 拆分後，這個函式本體搬到 momentum.ts，
  index.ts 現在只是re-export的barrel，不要再去那邊找函式本體或註解）——**不要因為看到這裡的
  舊版指示殘留就假設現在還是客觀中立的版本，先看 `lib/ai/ask.ts` 目前實際的系統提示詞內容
  再判斷。**
- **雙市場一律用分頁，不並排**：`MarketTabs` 元件，全站慣例。
- **這台本機開發環境（Windows PC）對外網路正常、能連到正式站**：跟這份文件更早版本記錄的
  「sandbox 連不到外部」不同（那是另一台/另一個環境的限制，不是這台）。這台機器上已經裝好
  Node.js（`winget install OpenJS.NodeJS.LTS`）跟 Playwright（裝在系統暫存資料夾，不在專案
  `node_modules` 裡），可以真的開瀏覽器測試正式站，也能 `npm install && npm run build &&
  npm run start` 在本機起服務打真實上游資料驗證修改。如果換了一台新環境，還是要重新確認一次
  網路/工具限制，不要照抄這段。

## 常見雷區索引（遇到類似症狀，先搜尋這裡，再決定要不要重新除錯）
- **GitHub Actions 定時排程沒觸發或晚好幾小時**（雙榜停在一半、每日歸檔晚 3～8 小時）→ GitHub 整點附近負載高會延遲甚至丟掉排程（官方文件），`*/30` 三小時零次；主要改由 cron-job.org 打 workflow_dispatch（12/29 設好 4 個工作），GitHub cron 留備援，急用就 `gh workflow run`。12/29「GitHub 排程避開整點」
- **Vercel 寄「Function Storage limit reached」**：Hobby 部署保存空間 10 GB，超量會刪舊部署、可能擋新部署（不收費）；已用 ignoreCommand 讓只改文件的推送不部署。2026-12-29 工作日誌「Vercel Function Storage 用滿」。

- 個股籌碼面「查無今日三大法人」、法人／融資／本益比／營收只有上櫃（或只有上市）有資料 → 上市或上櫃一邊抓失敗，舊 mergeTwMaps 把缺半邊的表當正常快取 1 小時；已改 cachedTwMergedMap（一邊失敗或空表只存 5 分鐘），新的全市場上市＋上櫃表一律走它 → 2026-12-29「cachedTwMergedMap」
- vitest 全部「Cannot read properties of undefined (reading 'config')」、Tests no tests → 工作目錄的磁碟代號是小寫 d:（Bash 用 /d/ 進目錄時會這樣），vitest 載入兩份模組；改從 PowerShell `D:\claude\StockWeb` 或 `cd /D/claude/StockWeb` 再跑 → 2026-12-28「RUN  v4.1.11 d:/claude/StockWeb」
- 模擬組合開盤時點沒交易、lastRun 停在上個交易日 → 先手動打 /api/cron/sim-portfolio 看 reason；12/28 09:30、09:35 是「抓不到 0050 報價」（MIS 開盤逾時），排程每 5 分鐘會重試，手動觸發即成功 → 2026-12-28「抓不到 0050 報價（下一次預熱再試）」
- **盤中個股報價是前一天的、或某段時間一直不更新（cacheAgeSec 遠大於 TTL）**：不是 TTL 太長。①SWR 寬限期是寫入時算的（收盤後 3 天），要在讀取當下用目前規則重算；②Vercel 多 instance，抓證交所失敗的那台會一直回自己記憶體的舊值，要改用 Redis 較新的值。量測用 `scripts/measure-latency.py`。→ 工作日誌 2026-12-23，搜尋「adoptNewerShared」。
- **AI 代理（Muse）的瀏覽器小工具打 API 被擋（CORS）**：proxy 只對 /api/* 的預檢與帶 swk_ 金鑰的回應加 CORS，不送 Allow-Credentials；規則唯一來源 lib/auth/apiCors.ts。→ 工作日誌 2026-12-23，搜尋「apiCors」。

- **登入或儲存回「Lock timeout: another process was holding the lock for too long」**：大量背景紀錄寫入跟登入搶同一把 Apps Script 程式鎖；背景紀錄表要用文件鎖（Code.gs BACKGROUND_TABLES）、背景寫入要合併。新增背景紀錄表時記得加進 BACKGROUND_TABLES。→ 工作日誌 2026-10-08（下午，續），搜尋「Lock timeout」。

- **「帳號資料庫錯誤：格式不正確（回應開頭：StockRadar 帳號資料庫運作中）」、儲存／下單偶發失敗**：Google 回傳 Apps Script 結果的轉址網址**只能讀一次**，第一次讀失敗（404、逾時）後再讀只會拿到 doGet 的健康檢查文字，但那筆寫入其實已執行。修法：Code.gs v2 依 reqId 暫存寫入結果 10 分鐘，GasStore 結果遺失時用同 reqId 重送（純讀取與無 append 的寫入對舊版 Apps Script 也安全重送；含 append 的批次只有學到 v2 才重送）。**需使用者重新部署 Apps Script**。→ 工作日誌 2026-10-08（深夜），搜尋「只能讀一次」。
- **「帳號資料庫回應 404」（儲存時偶發）**：Apps Script 已執行，是 Google 轉址取結果那步偶發 404；GasStore 用 redirect: manual 自己取結果並重試，不可重送 POST（會重複寫入）。→ 工作日誌 2026-10-08（上午），搜尋「帳號資料庫回應 404」。
- **Vercel 上的記憶體快取幾乎沒效果、第二次請求一樣慢**：每個請求常落在不同實例；要跨請求共用只能靠 Redis。→ 同上。

- **攔截站內連結點擊（遮罩、追蹤）完全沒反應**：Next 的 `<Link>` 自己會 `preventDefault` 再導頁，冒泡階段檢查 `defaultPrevented` 會全部略過；要在捕獲階段（`addEventListener("click", fn, true)`）處理。→ 工作日誌 2026-10-08，搜尋「NavigationOverlay」。
- **本機測試抓不到日K、getChart 回 null、log 出現 TWSE 428**：本機 IP 被證交所限流（打開首頁就會觸發大量掃描，再加上測試就超量），約數十分鐘後恢復；本機測試策略／模擬倉不要先開首頁、掃描併發要低。→ 工作日誌 2026-10-08，搜尋「closedMonthCache」。

這份清單只放「症狀關鍵字 → 一句話結論 → 去 `PROGRESS-ARCHIVE.md` 查哪裡」，不放推理過程本身
（過程都在 archive 裡），目的是讓主檔維持精簡的同時，還是能在遇到似曾相識的問題時，一眼看出
「這個已經解過」，不用重新推理除錯一次。**每次在 archive 裡新增一筆「花了不少力氣才查出根因」
的紀錄時，都要在這裡補一條索引**，格式固定：日期＋可以直接用 Ctrl+F／grep 精確找到那個章節
標題的原文片段。

- **上櫃(TPEx)股票報價卡在昨天收盤**：官方 OpenAPI（`tpex_mainboard_quotes`）其實是盤後資料，
  改用即時端點（`mis.twse.com.tw` 的 `otc_` 前綴）解決。→ archive：2026-09-15（晚間），搜尋
  「全台股上櫃(TPEx)股票報價系統性地卡在」。
- **TPEx 相關功能本機全過、正式站卻連續失敗**：三個各自獨立的根因——TLS中繼憑證缺失、大檔案
  端點回應不穩定、universe 快取沒有區分成功/降級結果的 TTL。→ archive：2026-09-14，搜尋
  「TPEx 正式站三個獨立根因排查」。
- **漲跌停鎖住的股票被顯示成 0% 漲跌幅**：即時報價的 `z`（最新成交）欄位和 bid/ask 深度可能
  同時失效，要加一層 `trade.z`（實際最後成交價）備援。→ archive：2026-09-15（晚間，續），搜尋
  「漲跌停鎖住的股票會被誤判成 0% 漲跌幅」。
- **內外盤（買氣/賣壓）定義或顏色顯示反了**：外盤＝買方主動追價（買氣，顯示紅）；內盤＝賣方
  主動降價求售（賣壓，顯示綠）——不是直覺以為的相反。→ archive：2026-09-15（凌晨，續），搜尋
  「修好內外盤定義寫反的問題」。
- **關注名單的損益平衡價／損益，跟使用者真實券商App（玉山證券）算出來的數字對不起來**：手續費
  要逐筆無條件捨去到整數元（不是連續小數直接乘），損益平衡價則是用投資金額除以賣出係數後再
  無條件進位到分。這組公式已經拿使用者真實7檔持股逐元核對過完全吻合。→ archive：2026-09-15
  （晚間，第七續／第八續／第九續），搜尋「玉山7檔全部完全一致」或「玉山證券App比對投資」。
- **用 curl 測試中文（CJK）內容的 API，回應結果離奇到像是踩到假bug**：bash 的字串插值／
  `for ch in ...` 迴圈處理中文字元容易編碼錯誤，導致送出去的內容其實不是原本打的字。要改用
  Node 寫一個 UTF-8 檔案再 `curl --data-binary @file` 送出。→ archive：2026-09-15（晚間，
  第六續），搜尋「記錄一個測試方法論教訓」。
- **台股搜尋／排行榜查不到某些明明有上市的股票**：`universe.ts` 的 `MAX_TWSE_UNIVERSE` 上限
  設太小（曾經是500，實際上市有1000多檔），漏掉約600檔。已調高到1200。→ archive：2026-09-15
  （深夜），搜尋「台股上市收錄補齊約600檔」。
- **`mis.twse.com.tw` 對這台上游的請求太密集會被靜默斷線/短暫封鎖IP（不會回429）**：全市場
  批次報價（TWSE+TPEx共用同一台主機）原本無上限併發約40個連線，實測150併發會有39%失敗；
  夾在同一波併發裡的其他單檔查詢（例如大盤指數）常是被丟掉的那個，且失敗若被當正常結果整個
  TTL快取，會讓「上游其實已恢復」卻要等滿TTL才重試。任何要對這個主機發起批次/高併發請求的
  新功能都要留意這個上限，別無上限扇出。→ archive：2026-09-21（九續），搜尋
  「根治`/api/indices`間歇性漏抓TAIEX」。
- **這台機器（Windows Git Bash）用 `TZ=Asia/Taipei date` 查時間會靜默算錯**：環境沒有IANA
  時區資料庫，`TZ` 變數被忽略，印出來的其實是系統本地/UTC時間卻誤標成台北時間——這次因此
  誤判「現在是凌晨、市場還沒開盤」，實際台北時間已經下午、TW股市已收盤，被使用者當場點破
  「市場剛收盤，哪來的開盤」。**之後查任何時區時間一律改用**
  `node -e "console.log(new Date().toLocaleString('en-US', {timeZone: 'Asia/Taipei'}))"`
  （已驗證這個方式在這台機器上正確），不要再用 `TZ=... date`。→ archive：2026-09-21
  （十一續），搜尋「發現並記錄「`TZ=Asia/Taipei date` 在這台機器會靜默算錯」」。
- **台指期夜盤白天顯示「資料暫缺」，不是抓取失敗、是上游本來就把欄位清空**：
  `mis.taifex.com.tw` 在非夜盤時段（約05:00~15:00）會把價格欄位清空回傳空字串，
  `fetchTaifexNightFutures()`依規則正確回傳null——一開始誤以為是快取/重試邏輯的問題
  （套用跟`/api/indices`一樣的`cachedWithDegradedNullTtl`修法對不到根因），繞了兩輪才
  查到真正原因。最終修法是另存一份24小時長效快照，白天讀不到即時資料時退回最後一次
  真正成功的收盤快照並強制標記`status:"closed"`。→ archive：2026-09-21（十四續）與
  更早的「新增台指期夜盤」章節，搜尋「台指期夜盤查出更深的根因」。

- **集保官網個股查詢（qryStock）curl送出總是回「查無此資料」**：要同一個cookie jar先GET拿
  JSESSIONID＋`SYNCHRONIZER_TOKEN`（綁session、每次查詢重拿），`firDate`填頁面隱藏欄位的最新週、
  `scaDate`填目標週，POST用已URL編碼的form字串；Node實作見`majorHolders.ts`的`queryTdccWebOnce`
  （偶發失敗重試一次）。→ PROGRESS-ARCHIVE.md 工作日誌 2026-09-30，搜尋「個股頁新增「籌碼比例」摘要」。
- **多個agent同時在同一個工作目錄commit，自己的檔案被別人的commit帶走**：git index是共用的，
  A先`git add`、B接著`git commit`就會把A暫存的檔案一起提交（2026-10-01 Finnhub那批就被K線修復的
  `c84a156`帶走）。平行作業時暫存完要立刻commit，或各自用`git worktree`。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-01，
  搜尋「FRED總體經濟＋Finnhub美股備援」。
- **冷門股K線圖噴 pageerror「Value is null」、整張圖畫不出來**：TWSE STOCK_DAY 在「只有零星/鉅額
  成交」的日子開高低收回 `"--"`→NaN→JSON null。所有K線資料源產出時一律過 `candleSanity.ts` 的
  `sanitizeCandles()`（整根略過、不編價格），新資料源也要套。另：對 TWSE 短時間併發/連打會回 HTTP 428
  限流，表現成圖表 503，測試時別狂打。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-01，搜尋「修好冷門股K線圖「Value is null」」。
- **Groq 回 413「Request too large…TPM」、NVIDIA 大模型等到逾時沒回**：Groq 免費層每模型每分鐘8,000
  token且「提示詞＋max_tokens」單次超過就拒（AI問答系統提示詞本身就約8,600 token），qwen另有每分鐘
  1,000輸出token上限；NVIDIA 免費層 kimi-k3/deepseek/glm/gemma 排隊90秒以上，只有 nemotron-3-super
  可用，且思考模式做 JSON 摘要會失控（98秒+截斷）→ 要用 `simpleTask` 關思考。換模型前先重測。
  → PROGRESS-ARCHIVE.md 工作日誌 2026-10-01，搜尋「AI供應商層接入NVIDIA與Groq」。
- **Adanos 額度「每月250次」不是日曆月**：依註冊日起算的帳單週期（2026-10-01實測回 `x-ratelimit-reset-monthly: 2026-10-22T14:15:52Z`），
  所以護欄以回應標頭的 remaining/reset 為主、自己的月計數只是保底；trending 預設只算「UTC今天」，一定要帶 `from` 才有7日樣本。
  → PROGRESS-ARCHIVE.md 工作日誌 2026-10-01，搜尋「美股「社群情緒」接入 Adanos」。
- **K線某區間（常見5y/10y）全站連續幾分鐘都回503「目前無法取得歷史圖表資料」**：TWSE限流讓任一月份失敗→整張圖null，
  舊版把null當正常結果快取5分鐘；已改失敗只快取30秒。測試時連打多檔長區間本身就會觸發限流。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-01，搜尋「修K線失敗快取」。
- **關注清單拖曳畫面有動、重新整理卻打回原狀（往下拖才會）**：React重排列搬動被拖DOM→`lostpointercapture`→把手的`onPointerUp`不觸發；拖曳的move/up要掛window。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-01，搜尋「關注清單往下拖曳順序沒存」。
- **某檔（常見興櫃/上櫃）偶發「資料暫缺」、直接打上游卻正常**：任何「失敗回null」的`cached()`都會把null快取滿TTL並經Redis傳給所有人，前端重試無效；改用`cachedWithDegradedNullTtl`。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-01，搜尋「單檔報價失敗null快取60秒」。
- **AI 問答講出不存在／錯誤的公司名稱，或說「沒有讀取持股的權限」**：前者是只給代號時模型自己猜名稱（5274 被講成「宏觀電通」），一律附本站清單查到的真名；後者是關注清單為空不是權限問題。→ PROGRESS-ARCHIVE.md 2026-09-22，搜尋「幻覺公司名稱」。
- **AI 說「系統沒有保留昨天的指標、無法回溯」或為使用者說的「你早上說過」道歉**：指標是日K現算的，個股資料要附「近5個交易日逐日交叉紀錄」，並有規則禁止承認無法驗證的先前說法。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-04，搜尋「近5日逐日」。
- **改了資料格式／標籤，正式站卻還顯示舊的**：整包資料表有 Redis 長效快取＋SWR 寬限期，舊格式會沿用到過期；改格式時要同時把快取 key 升版（例：`earnings:TW:eps:v2→v3`）。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-04，搜尋「EPS快取鍵升v3」。
- **台股季報 EPS 看起來異常大**：官方 t187ap06 的 EPS 是「當年度累計到該季」不是單季，標籤統一由 `data/earningsLabel.ts` 產生「Q1～Qn累計」。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-04，搜尋「累計」。
- **環境變數裡有付費服務金鑰就被自動使用**：按量計費的供應商必須另有 opt-in 開關（Claude 需 `ALLOW_PAID_AI=true`）；新增服務前先確認免費。→ CLAUDE.md「專案最高原則：零花費」。
- **GitHub Actions 預熱排程沒照「每5分鐘」跑**：免費排程常延遲數小時或丟棄，不能當主力；主力是 SWR（過期先回舊資料、背景重算），預熱改由 cron-job.org 觸發，回應期限 25 秒以配合其 30 秒逾時。→ PROGRESS-ARCHIVE.md 工作日誌 2026-10-04，搜尋「cron-job」。
- **今日建議盤前名單一直跳動**：上游抓取失敗被 `.catch` 吞成空清單、殘缺結果照常快取 → 殘缺結果不可快取或要縮短 TTL。2026-10-05 archive「今日建議盤前名單跳動（`f9981ca`）」
- **首頁一直標「較強模型今日額度用完」**：本機測試與正式站共用同一把 Gemini 金鑰，agent 本機測試吃光額度 → 本機測試要節制或用別把金鑰。2026-10-05 archive「本機與正式站共用同一把 Gemini 金鑰」
- **AI 問答答不出時事主題（例如「美國 伊朗」）**：只餵台股／美股市場新聞池，沒有依問句主題搜尋 → topicNews.ts 依主題抓新聞。2026-10-05 archive「主題新聞（`7e06386`）」
- **即時提醒很吃 Redis 指令數**：一次提醒檢查約 1000 個指令（讀整張表）→ 慢資料放前端快取、降低輪詢頻率、用日期索引。2026-10-08 archive「Redis 用量盤點與修正」
- **刪除／儲存「沒反應」**：錯誤訊息只顯示在長頁面最上方，按鈕附近看不到 → 錯誤要顯示在操作的那一列旁邊。2026-10-16 工作日誌「策略刪除錯誤訊息改顯示在卡片下」

- **vitest 報「Cannot read properties of undefined (reading 'config')」、0 個測試**：從 Git Bash 用小寫 `d:/` 路徑執行，vitest 解析設定檔路徑大小寫不一致。改用 PowerShell 在 `D:\claude\StockWeb` 執行即可，不是程式問題。→ 工作日誌 2026-12-22，搜尋「AI 代理 API」。
- **本機 e2e 想用模擬資料庫，結果打到正式資料庫**：把 AUTH_GAS_URL／KV_REST_API_URL 設成空字串沒用，Next 會用 `.env.local` 蓋回去。要暫時把 `.env.local` 改名（測完改回），才會落到 `.cache/auth-dev-store.json`。→ 工作日誌 2026-12-22，搜尋「暫時改名」。

- **推薦停損「有寫但沒作用」**：出場價取自價位框架的遠端支撐，離進場價 10～60%（平均 13.9%）→ 推薦用的停損要以現價為基準設上限（computeHoldingStop，最多 8%）。2026-12-22 工作日誌「推薦品質」、docs/backtest/2026-12-rec-quality.md 搜「近端停損」。
- **持有中停損每次重算會跟著跌價往下移、永遠不觸發** → 買進時固定（simPortfolio/rules.keepEntryStop）。2026-12-22 搜「keepEntryStop」。
- **FinMind 免金鑰每小時約 300 次**：兩段樣本每日法人（約 390 檔）一小時抓不完 → 提早開跑或分兩天，可續傳。2026-12-22 搜「FinMind 免金鑰」。
- **回測組合用「持有部位等權、全額投入」會高估停損策略回撤** → 固定份數資金、空位放現金。docs/backtest/2026-12-rec-quality.md。
- **收盤後證交所 MIS 的 tlong 變 14:30**（`t` 仍 13:30），跨來源比時間會差 1 小時 → 已收盤定案的交易日不比時間差（consensus.ts `settled`）。2026-12-22 搜「多方比對」。
- **上櫃盤後日行情（tpex openapi）首抓要 20 秒以上** → 現場等待一定要設上限（dataCheck.ts `SOURCE_WAIT_MS`）。2026-12-22。
- **依環境變數金鑰數展開 AI 供應商時漏掉 `isConfigured()`** → 替換轉接層的測試整家被跳過（modelName.test 失敗）。以 isConfigured 為準。2026-12-22 `fb88998`。
- **公開資訊觀測站 mops t05sr01_1 回 302（新版前端渲染）** → 官方重大訊息改用證交所／櫃買 opendata。2026-12-22 newsSources/index.ts。
- **美股／港日股漲跌幅基準跳一天、新聞比對假背離** → Yahoo 日 K 偶爾整根 null（12/22 全美股），舊程式往回找到前前日收盤；fetchYahooChart 已用小時線補回。2026-12-24「Yahoo 日 K 整根缺漏」。
- **服務金鑰（SERVICE_API_KEY，標頭 `Authorization: Bearer`）只能讀**，寫入型 API 要 swk_ 金鑰或登入身分；驗證寫入要先準備測試用 swk_ 金鑰。2026-12-22。
- **寫入型 cron 路由必須自己檢查 CRON_SECRET**；**GITHUB_TOKEN 推送不會觸發其他 workflow**（版本紀錄要由 auto-fix.yml 自己寫）；**RuntimeKv 會在測試之間殘留**（測試要清）；**PowerShell 跑 npx 要用 npx.cmd**。2026-12-22 工作日誌「紀錄庫」。
- **上市個股「三大法人」常顯示資料暫缺、AI 只拿得到全市場法人合計**：T86 含權證版約 2.4MB、下載約 7 秒，撞 8 秒逾時變空表且被快取 1 小時；改抓不含權證版（約 190KB）。→ 工作日誌 2026-10-05（續），搜尋「T86」。
- **AI 給的買進區間與出場價互相矛盾、說「已在區間內」實際不在**：模型自編價位不守規則；改由程式先算支撐壓力與自洽框架（`grounding/priceLevels.ts`）。→ 工作日誌 2026-10-05（續），搜尋「priceLevels」。
- **本站推薦的股票買了就跌、勝率低**：舊技術面評分把 RSI 超買只「不加分」不扣分，急漲股照樣湊滿支持；回測 5日超額為負（跑贏率約 30～36%），追高是主因。→ 工作日誌 2026-10-05（檢討），搜尋「負向選股」。
- **AI 問答說「沒有某公司的資料」但個股頁查得到**：台股官方簡稱帶「*」或「-KY」（國巨*、臻鼎-KY），名稱比對沒有去掉標記。→ 工作日誌 2026-10-05（續4），搜尋「國巨」。
- **Gemini 回答被截斷、或突然都變成 NVIDIA 回答、或回 429**：免費層非 lite 模型每模型每天只有 20 次、3.x 非 lite 是思考模型（思考 token 吃 maxOutputTokens），2.5-flash 對新金鑰 404；問答主力用 flash-lite，思考模型要加 thinkingConfig 與思考預算並做每日配額。→ 工作日誌 2026-10-05（續7），搜尋「Gemini 分級」。
- **首頁卡片一直標示「Gemini Flash Lite；較強模型今日額度用完」**：本機 agent 測試與正式站共用同一把金鑰，吃掉非 lite 每日 20 次配額；且思考模型時限太短逾時。本機已強制只用 lite（premiumAllowedHere）。→ 工作日誌 2026-10-06（續3），搜尋「premiumAllowedHere」。
- **今日建議名單在資料沒變時（盤前／深夜）反覆換股**：上游失敗被吞成空清單且殘缺結果照常快取。凍結時段保留上一份名單（actionStability.ts）。→ 工作日誌 2026-10-06（續3），搜尋「盤前名單跳動」。
- **正式站 AI 問答用股名問卻答成大盤、resolvedTargets 為空**：先檢查是不是測試端編碼——Git Bash 的 curl 送中文 JSON 會變亂碼，改用 Python urllib（UTF-8）送。→ 工作日誌 2026-10-06（續3），搜尋「誤報」。
- **盤中報價落後 30～100 秒、怎麼重打都一樣舊**：MIS 後端依 ex_ch 字串共用快照，`_` 時間戳／header／cookie 都無效；在 ex_ch 末端加隨機不存在代號才會拿新快照（twse.ts withUniqueMisKey）。→ 工作日誌 2026-10-07，搜尋「withUniqueMisKey」。
- **刪 git worktree 資料夾時把主 repo 的 node_modules 一起刪掉**：worktree 裡的 node_modules 是指向主 repo 的 junction，`rm -rf`／`Remove-Item -Recurse` 會刪到目標內容；先 `cmd /c rmdir <worktree>
ode_modules`（只刪連結）再刪資料夾。→ 2026-10-06 刪 Stock-web-baseline。
- **盤中畫面報價落後 30 秒～2 分鐘**：TTL＜輪詢間隔＋SWR 只等 1.5 秒回舊值、MIS 同網址回上游快取。→ 工作日誌 2026-10-06（續3），搜尋「x-live-poll」。

- **大盤或指數停在前一天** → Yahoo 的 ^TWII 日 K 會整根缺最新一天；用證交所 MI_5MINS_HIST 補（taiexOfficial.ts）。改完資料來源要連同下游快取一起升版（regimeData、marketHistory、fundflow），不然畫面還是舊數字。→ 工作日誌 2026-12-25，搜尋「38,040」。
- **期貨 1 週漲跌大得不合理（天然氣、鋁）** → Yahoo 連續月合約換月時價格會跳；1 週／1 個月改用同一張合約（underlyingSymbol）算。→ 2026-12-25，`src/lib/global/markets.ts`。
- **總經在本機有、正式站全缺** → FRED 公開 CSV 會擋 Vercel；改用各機關免金鑰官方介面，剩下的要 FRED_API_KEY。→ 2026-12-25，搜尋「f401185」。
- **Vercel 設了環境變數＋Redeploy 後看起來沒生效** → 降級結果（有缺項）會在 Redis＋記憶體快取 20 分鐘（global:macro:v6），刪 Redis 也還有記憶體那份；等過期或推新版本。來源欄寫 FRED 才代表有吃到金鑰。→ 2026-12-25，搜尋「FRED 金鑰生效」。
- **假日顯示盤中／休市日還在掃描或說「今天」** → 台股假日唯一來源 twHolidayData.ts（marketStatus.ts twHolidayName 等），每年 11 月前跑 `py scripts/update-tw-holidays.py <今年> <明年>`。→ 2026-12-25，搜尋「台股休市日＋FRED」。
- **通知一直重複或看到別人的** → 瀏覽器端紀錄沒有分帳號，評等短暫抓不到又恢復時也會重發。→ 2026-12-24，回報 FB06e269。
- **港股／日股漲跌幅 0%、日 K 差一天** → K 線時間戳換成美東日期會變前一天；一律用交易所當地日期（exchangeDateKey）。→ 2026-12-23，PROGRESS-ARCHIVE.md 搜尋「港日股漲跌幅 0%」。
- **上櫃股收盤後價格跳回昨收** → 前一晚的快取寬限 3 天被沿用；加「最近一次開盤」下限 staleFloorMs。→ 2026-12-23，PROGRESS-ARCHIVE.md 搜尋「staleFloorMs」。
- **期貨／美元指數的日期出現週日、預測計分用到盤中價、週一收盤被蓋掉** → 美東 18:00 開的夜盤屬於下一個交易日；用 markets.ts tradingDateKey（=F 與 DX-Y.NYB），不要直接用 exchangeDateKey。→ 2026-12-28，回報 FB7f120a42d9274286、commit `66f97cb`。

## 接手狀態（CLAUDE.md 規則十；最後更新 2026-12-29 20:05 台北；12/22～12/24 14:05 的舊內容原文在 PROGRESS-ARCHIVE.md 最前面）

**▶ 下次接手先做（12/29 20:25 更新）**
0. 12/29 20:25 完成：FB901fe1ed（獲利警告但大漲提示＋公告時間軸 `8290309` `795b978`）、FBc40228e6（雙榜 60/60 算完）都已標完成、布告欄 BP6d8ea48a 已公告。⚠️ **GitHub 定時排程不可靠**：heavy-jobs `*/30` 三小時零次、每日歸檔晚 3～8 小時 → `89da753` 改非整點並給 market-jobs 早班加 07:37～12:40 多個備援。**12/30 07:40 起先看 market-jobs 有沒有準時起跑，沒有就 `gh workflow run market-jobs.yml` 手動觸發**；✅ 12/29 22:55 使用者已設好 cron-job.org 觸發 GitHub（fine-grained 權杖 cron-job-dispatch：只限 StockWeb、Actions 讀寫、永不過期；POST /repos/OMG8787/StockWeb/actions/workflows/<檔>/dispatches，body {"ref":"claude/relaxed-curie-c69kp0"}）：重工作 heavy-jobs.yml `13,43 * * * *`（Test run 204、GitHub 14:43:44Z 實際觸發）、早班 market-jobs.yml `50 7 * * 1-5`、午班 `40 13 * * 1-5`、夜間警示 `5 22,23 * * 1-5`，時區 Asia/Taipei；舊「股情雷達 台股時段」維持停用。GitHub 自己的 cron 保留當備援（concurrency 只跑一班）。注意：GitHub 回應標 API 版本 2022-11-28 Sunset 2028-03-10，之前要加 X-GitHub-Api-Version 新版標頭。改分支名稱時 cron-job.org 4 個工作的 body 都要改。
1. 12/29 晚上做完、已上線（皆 push、全套 1445 通過）：①今日建議名單改存 Turso 兩邊共用（`32a474e`，`action-list-shared:v11:*`、lib/data/durable.ts）；②每日布告欄清單加「需要注意＋今日大事件」、改 GitHub 每輪排程後存快照 `daily-board:snapshot:v1`、API 直接回（`ceab483`，catalog 35643c6c46da，布告欄已公告）；③處置／注意股原因去 HTML（`9685272`）。使用者 12/29 原話：「整理每日清單、整理需要注意、整理大事件，然後定時會派AI打API來拿資料，此API進來後就直接吐資料」；決定權限維持「API 串接／服務金鑰」，沒有改成免登入。
2. ✅ 雙榜已算完（手動觸發），FBc40228e6 已標完成；權重自動調整仍在長期待辦。
3. 12/30 07:50 起：看 GitHub market-jobs 紀錄（08:00 連動、08:30 盤前、09:00／09:30 tick、每輪 `daily board snapshot ✓`）；盤中確認 Vercel 不再自己算今日建議名單（Active CPU 目標 stock-web 每天 ≲3 分，撐到約 1/23）；驗證並處理 FB18150143（九倉覆蓋率跳動）、FB2f01b670（成交量來源 0 檔）、FB3721c721。
4. ✅ FB901fe1ed 已完成（舊新聞 check 不重算，等小奧用新寫入的新聞驗收；個股網頁畫面沒加時間軸，只有 API）。
5. cron-job.org 使用者已停用到 1/1；現在 warm-cache 只剩快取預熱，關著不影響模擬倉。1/1 建議先維持關閉或改每 15 分。
6. 可選：使用者自行把 GEMINI_API_KEY 等加進 GitHub Secrets（目前 GitHub 端 AI 解說會缺）。
7. 長期待辦不變：雙榜權重自動調整、Upstash→Turso 合併（2027-01-01 後）、CLAUDE.md 瘦身（28KB）、6 個超過 800 行的檔拆分（需使用者同意）、Web Push、卡片出場遠／近端、GitHub 自動修復 workflow、怎麼贏 0050。

**✅ 排程搬 GitHub Actions 上線（`fe0d339` `529123e` `54a2a75`，12/29 17:45 推送＋實跑）**：使用者 12/29 原話「先從回測跟雙榜開始搬到 GitHub」「把用量全都搬到github，下個月再開始平均比例分配」「資料庫就使用Turso ，CPU使用github，網站平台用原本的」。GitHub Secrets 已設 TURSO_DATABASE_URL／TURSO_AUTH_TOKEN（AI／FRED 金鑰未設，使用者可自行從 Vercel 複製 GEMINI_API_KEY 等）。手動實跑：heavy-jobs 補跑 4 個策略回測、market-jobs 單輪 10 項全 ✓＋收盤型 9 個；/api/cron/sims 已回 skipped。cron-job.org 使用者停用到 1/1——之後 warm-cache 只剩快取預熱、不再跑模擬倉。**待辦**：①12/29 18:00 起 heavy-jobs 每 30 分繼續算雙榜（17:45 只建池 60 檔：今日建議與小奧 9 倉來源因 GitHub 冷啟動逾時沒納入）→ 18:30 後查 /api/agent/dual-board 進度；②✅ 今日建議名單改存 Turso 共用（12/29 晚，使用者要求「現在就把今日建議名單改存資料庫共用」）：`action-list-shared:v11:*`＋上一份名單存檔都進 Turso，GitHub 與 Vercel 誰先算好另一邊 10 分鐘內直接用；12/30 盤中確認 Vercel 端不再自己算名單（Active CPU）；③12/30 07:50 起看 market-jobs 紀錄（08:30 盤前、09:00 tick）＋Vercel Active CPU；④FBab8f87 每日布告欄寫入端點已上線待小奧驗證（BPa64808 已回、BP3dcfb892 公告排程搬家）。

**⚠️ 12/29 16:45 發現：cron-job.org 只有一個排程「股情雷達 台股時段」，只在約 08:00～14:55 每 5 分觸發（使用者截圖：最後 14:55、下次隔天 08:00）**，所以夜間／週末本來就沒觸發，降 CPU 不能靠改 cron 時段。代價：雙榜（16:50 建池）、法人警示（16:00～18:30）、融資警示（21:30～23:30）都不會被觸發＝雙榜從沒跑過。待使用者決定加開 16:00～18:30 每 10 分的排程 B（和 22:00、23:00 各一次的 C），或把雙榜改到 14:40 盤後在現有時段內算。CPU 暴增仍待使用者展開 stock-web 用量看是哪支。

**Vercel Active CPU 降頻 ✅（`4ae75b2`，12/29 16:30）**：30 天 4 小時用到 98%（stock-web 2h37m＝66.5%、eggbot 1h18m＝33.1%；stock-web 12/23 起每天 15～30 分，之前約 3 分）。改：盤中連續檢查 10→30 分（SIM_TICK_MINUTES、SIM_CONTINUOUS_INTERVAL_MIN）、雙榜池 320→100（前 60＋每倉 20）、不預熱美股、慢速預熱 30 分→每小時；盤前 0830 不算進連續檢查間隔。待辦：①使用者自己改 cron-job.org 夜間／週末觸發頻率（建議只在 07:30–15:00、16:45–18:30、美股盤中每 5 分，其餘每小時）；②12/30 起每天看 Vercel Active CPU，stock-web 目標每天 <5 分（4h/30 天＝每天 8 分，eggbot 約佔 2.6 分）；③查 12/23～12/28 暴增原因（疑似當天大量部署後的冷啟動＋新功能盤中檢查）。布告欄 BPb2ff51d1350b43ca 已公告（含每日布告欄清單 API 給 LINE 用法）。12/30 驗證時「每 10 分連續檢查」改看每 30 分。

**雙榜 ✅ 完成（`50fb57d` `ee2ac86`，全套 1434、build）**：src/lib/dualBoard（core／store／job／report），warm-cache 每 5 分 runDualBoardDue：交易日 16:50 建池（成交值前 200∪今日建議∪小奧各倉候選，上限 320）、每輪 20 檔、約 1 小時算完，可延到隔天 08:00，盤中不跑；museScore＝策略 ST46af0f9d756a4c（正式庫已確認存在）由 evaluateStrategy 算、權重版本＝設定雜湊；systemScore＝getStockRating 支持數−不支持數；缺資料列 missing 不當 0。API GET /api/agent/dual-board（?view=score 計分）、頁面 /scoreboard/dual；計分存 dualboard:sums:v1。**12/29 18:00 後驗證第一次雙榜**（看 warm-cache dual board 訊息、API 回 30 檔與分歧）。權重自動調整未做（建議做法見 agent 報告：±0.5 變體、日K可回測條件用 regimeVariants 版本庫、其餘用真實紀錄、t≥2 才換版）。
**每日布告欄清單 ✅ 完成（`e9d9281`，全套 1440、build）**：GET /api/agent/daily-board?format=text|json（60 秒快取，權限＝API 串接／管理員／服務金鑰）、/admin 布告欄頂端 DailyBoardPanel。15:00 正式站實抓：三派與今日建議（閘門暫停說明）正確、小奧模擬倉 15 筆（21−6 作廢）、4540 合併 7,365 股均 74.66 手算一致。今日建議只讀當天快取，當天沒算過顯示「名單尚未產生」；AI 模擬組合損益%已扣假設賣出成本、模擬倉是現價對均價。推 LINE 待做（先查 LINE Messaging API 免費額度）。**布告欄總整理公告已發（使用者 15:15 交代的事完成）**。
**使用者 12/29 15:40 新需求：每日布告欄清單（雙榜 agent 完成後派工）**：原話「我要多一個"每日布告欄清單"，他要將今天推薦交易的數量、均價、現價等資訊做成LIST，之後也會做成API，讓其他排程例行來抓此文字，之後要推給LINE群組」。使用者選：來源＝AI 模擬組合三派（「要寫積極派、保守派、AI提議」，Muse 提案顯示為「AI提議」）＋今日建議名單＋小奧的模擬倉（「模擬倉不用寫倉名」）；時間＝「盤中會隨時修改，API進來就是抓最新布告欄」（每次呼叫即時產生）。規劃：GET API 回純文字（LINE 用）＋JSON，/admin 布告欄頂端顯示同一份；推 LINE 之後再做（先查 LINE 免費方案）。

**✅ 已完成（12/29 15:00 發布告欄總整理）使用者 12/29 15:15 交代**：「都完成後把操作方法跟API使用以及修改或新增的東西寫到布告欄中」→ 雙榜完成並驗證後，用 `board.py post 公告` 發一則總整理：今天所有修改／新增（依市況回測與版本庫、模擬倉撞單鎖與作廢、盤中隨時交易兩套、覆蓋率快照、成交量備援、即時估值、列表排序與持股浮窗、港股代號、連動預測、雙榜），每項寫畫面操作方法＋API 用法（路徑、參數、回應欄位）。

**12/30 盤中要驗證（12/29 14:50 記；三個 agent 都完成、已部署，全套 1420＋build 通過）**
- 08:30～08:59：/portfolio 三條路線出現「今日盤前名單」（premarket）、不成交；小奧模擬倉 checkLog 出現 slot 0830。
- 09:00～10:30：AI 模擬組合 tick 摘要次數遞增、積極派有空位時 09:00 那格會買、評等轉弱不在 tick 賣；模擬倉每 10 分連續檢查、10:00 重點一定記一筆、cont／summary 合併正確；同分鐘多倉覆蓋率一致（FB18150143）；volume_5d 名單不再全空（FB2f01b670）；列表 returnPctLive 盤中跟手算一致（FB3721c721）。
- 驗完才 resolve-feedback FB18150143、FB2f01b670、FB3721c721（目前仍待處理）；建議派 Sonnet 驗證 agent（限時 30 分、只讀）。另看 Vercel 用量是否因 tick 暴增。
- 已標已完成、待小奧實測確認：FB90525e45（港股）、FB2c9b4870（連動，08:00 確認 system linkage 帳本有筆數）、FBceffd94（撞單＋6 筆作廢）。布告欄 12/29 14:50 已公告新時點與 API 變動。

**12/29 13:45～14:40 三個 agent（已全部完成）**
- ✅ Opus agent「模擬倉撞單與盤中連續交易」14:25 完成（`508867d` `f1830d7` `9026ba3` `d21bf1d`，**待部署後正式站驗證＋resolve-feedback FBceffd94／FB18150143／FB2f01b670／FB3721c721**）：每倉 kv 鎖（strategy-sim:lock:{id}，手動 run 等 60 秒仍輪不到回 409、自動只等 3 秒）＋鎖內重讀、trade 加 RunId／Slot、Void 作廢欄（統計自動排除）；自動檢查 2 分鐘內剛有檢查就沿用；simSlots.ts planSimCheck：08:30 盤前（不成交）、09:00～13:25 每 10 分、10:00／11:30／13:00 重點，非重點沒交易合併每日摘要，SIM_CHECK_LOG_KEEP 90→150；sharedIntradayCache 2.5 分鐘共用快照、0 掃描也記 checkLog、缺資料原因分類＋stale；成交量備援（上次成功排名→昨收量能）；equityLive／returnPctLive／asOf／excessVs0050Live。**main 14:30 已執行 void --apply 標 6 筆**（價值倉 TR1d77a2／TR9dd435／TR9437df、評分倉 TR60f952／TR55aa36／TRfffaaa；還原用 `--restore <ID> --apply`）。
- ✅ Sonnet agent「港股代號與連動預測」14:00 完成（`ed59255` `cd0e43a` `94342eb`，**待部署後正式站驗證＋resolve-feedback**）：港股 01347.HK→1347.HK（symbols、symbolSentiments、舊資料讀取都正規化），flags 分「格式不支援／暫時抓不到報價」，韓股要寫 005930.KS；連動預測落後根因（部分推論）＝fetchHistory 丟掉收盤 null 的日K＋全球市場走勢快取 2 小時＋舊值 12 小時把缺漏留住→缺收盤用小時線補、連動改 15 分鐘短快取（落後只留 5 分鐘）；新增 anomalyNote／lagging／moves／live、simulate 帶 move 分級；資產 18→25（白銀、鉑金、天然氣、玉米、小麥、黃豆、美債 30 年；美債 2 年 Yahoo 無長歷史未加），天然氣換月兩天漲跌當 0；關係庫重跑組合 3480→6840、verified 206→206（沿用 182、掉 24、新增 24，方法門檻未改）。限制：天然氣沒有任何以它為領先者的規則、穀物沒有新規則；既有問題未處理：台北 00:00～05:00 美股盤中那根被當已收盤。
- 完成後：main 核對→派獨立驗證（正式站只讀）→ resolve-feedback 逐筆標完成→布告欄發公告（新時點規則＋API 變動）→執行 void 腳本 --apply（審核 dry-run 後）。
- 已查證回覆使用者：截圖 4540 2,013 股 @74.5 是「小奧趨勢倉」09:24 單筆；1,342 股是「小奧突破倉」09:25；均價、持股正確，均價不含手續費（engine.ts:233 股數加權）。
- 排隊：FBc40228e6＋布告欄 BP281b278b 小奧加權評分雙榜（大功能，已回覆會分階段做、開工前貼規劃請小奧確認指標口徑）。
- ✅ Opus agent「AI 模擬組合改盤中隨時交易」14:35 完成（`8f1e18f` `7d5445d` `fb46509` `63e0667` `8ccfe57`）：rules.ts 新增 premarket 08:30（state.premarket，不成交）、simTickAt 09:00～13:24 每 10 分 tick（tick 冪等用小 key sim-portfolio:{路線}:v1:tick，沒成交不寫 state／封存）、重點 09:30／11:00／12:30 沿用補跑窗口；tick 只做價格型出場與新買進，評等轉弱賣出與加碼只在重點；保守派每日規則在當天第一次執行（通常 09:00）跑；同檔同方向未成交一天只記一筆；09:15 前 0050 報價日期非今天只略過該格。估計三條路線約 300 列寫入／日。注意：積極派有空位會在 09:00 開盤就買；休市日仍會產盤前名單（無免費假日行事曆）。

**進行中（12/28 09:10）**
- ✅ Sonnet 驗證 agent 09:38 回報：/portfolio 切換、首頁卡、焦點排行、/global 個股預測都通過。保守派 09:30 決策沒出現：兩派都因「抓不到 0050 報價」失敗（09:30、09:35 兩次），09:38 我手動打 /api/cron/sim-portfolio 後兩派都完成。積極派成交 1 筆；保守派看了 9 檔候選、下單 0 筆，因為加權前一日 38,040 低於 20 日線 38,931，暫停買進。60 日報酬 −20.8% 已用指數日K核對正確。驗證 agent 另外抓到保守派沿用了積極派的免責聲明（AI 寫檢討、盤後定價 14:30），已改成依路線產生（`simDisclaimer`）。「最近一次決策」區塊有資料後的畫面還沒用瀏覽器看過。
- ✅ 保守派 AI 模擬組合完成（分身 agent `5127ff2` `e84f790` `84b8f0b`，API changelog `0b3395a`）：使用者 12/28 原話「我希望有不同路線1積極派2.保守派 然後可以看積極、保守派AI各自買甚麼」。規則＝scripts/backtest/simRules.ts 的 ALL 變體，積極派不動，Redis key 是 sim-portfolio:conservative:v1:state。布告欄第二則公告 BP0f40cd7bc5d84ea8：新 API、請 AI 兩派一起追蹤並回測回報。正式站 09:04 started=false、ruleNotes 9 條，等 09:30 第一次決策。
- ✅ 個股預測 `e0c2854`（公告 BPa00b1bb513b34d17）；小奧 12/28 已寫 3 筆。
- ✅ FB7f120a42d9274286 布蘭特計分已修 `66f97cb` `9b7bc00` `f2c1776`，**12/29 08:00 後確認重算結果**（以 12/24 收盤→12/28 收盤）。
- ✅ 測試修正 `0ce2bc0`：sectionHelp 補保守派標題說明；trustApi 測試跟上 5496216（12/27 起的舊失敗）；authAccounts／simConsDryRun 在全套負載下 5 秒逾時，放寬到 20 秒。全套 #2 結果：1321 通過、只剩這 2 項逾時。
- FB8dd938＋FB0266：09:02 查 /api/sim-portfolio 正常（淨值 980,857、5 檔）。焦點排行 09:02 回 0 筆，09:03 起 316 筆（quotesDegraded）。首頁在這段空窗會顯示說明並重試。等小奧用瀏覽器驗收確認後再標完成。
- 系統連動預測至今 0 筆（只有異動才寫，12/28 anomalies 空，正常）。

**12/28 13:50 補充**
- 🔴 **Upstash 開始回錯誤**：agent 13:39 本機讀 Redis 得到「max requests limit exceeded. Limit: 500000, Usage: 500000」，13:42 重試成功，屬間歇性；12/27 截圖已是 70 萬／50 萬。已查證：免費方案超量的指令回 exception、不收費、每月重置（https://upstash.com/docs/redis/help/faq ）。帳號、模擬組合、回饋都在這個庫，開盤的偶發失敗可能有關。只能繼續減量，不升級。
- 新回報 6 筆的處理：FB2ec19 新聞背離＝不處理（Muse 註明不需改）；FBad9c7b 個股預測逐筆退回 `4f9edaf`；FBf67aaf 大盤閘門即時指數＋時間 `e894668`；FB4849 覆蓋率不足禁止買進＝已改 `98d6f81` `293df1e`（<50% 先重抓一次，仍不足暫停新買進、賣出照常、checkLog 寫缺資料代號與原因；根因只部分確定：checkLog 無超時字樣、盤後重抓 17 檔都正常，推論盤中上游暫時抓不到）。**Redis 503 時 resolve-feedback 寫不進去，恢復後要補標 FB4849 已完成**、請小奧 12/29 用 checkLog 驗證；agent 提出：大盤閘門只管 AI 名單，Muse 模擬倉的「5 日成交量前 30」來源不受閘門限制，要不要擴及待決（屬 Muse 自己的策略，傾向由 Muse 決定）；FBd99759 報價倒退＋FBd3a9d6 action-brief 開盤逾時＝Opus agent 處理中（限時 90 分鐘，13:30 派出）。兩個 agent 不改 PROGRESS，完成後 main 核對並更新。
- **使用者新需求（12/28 13:40）**，原話：「應該說AI評估繼續做，但是要讓MUSE用API進入時可以優化，MUSE同時也會操作他自己的，然後一邊同時優化本系統AI，讓他學習哪個更好」。使用者選了「影子組合＋回測後採用」：Muse 用 API 送規則調整，系統開「Muse 提案」影子組合（同樣 100 萬）並行跑，同時自動回測；看板並列積極派／保守派／Muse 提案／Muse 自己的倉；提案在回測和實盤都贏過現行，由使用者按採用。尚未開工：等 Opus agent 完成（避免同時改 simPortfolio），且設計要把 Redis 指令量壓到最低（併進既有狀態 key、只在決策時點寫入）。

**12/28 14:00 Turso 搬遷（使用者：「好，照建議做修改，然後告訴我要申請哪些東西」）**
- 13:50 起正式站回饋、模擬組合 API 回 503（Upstash 超量）。方向：永久資料改 Turso（免費、每月讀 5 億列／寫 1,000 萬列），快取放記憶體／Runtime Cache。正式站函式區域 iad1 → Turso 建 AWS us-east-1。
- Opus agent（14:00 派出，限時 120 分鐘）：TursoKv（實作 KvClient 全部指令）、kv.ts 有 TURSO_DATABASE_URL＋TURSO_AUTH_TOKEN 才切換（沒設行為不變）、scripts/migrate-redis-to-turso.ts（可續跑、退避重試、逐鍵比對）、docs/turso-setup.md。用本機 file: 資料庫測試，不碰正式資料。
- ✅ Turso 程式完成（agent `c5ca352` `2289154` `6da9fa9` `7044388`；全套 1365 過、build 過）：TursoKv 單表 kv、分流唯一來源 kvRouting.ts（通用快取走 Runtime Cache）、帳號資料庫在 turso 後端改用 Turso、搬移工具與 docs/turso-setup.md。使用者已建 Turso（stockweb-austindb，aws-us-east-1），憑證在 .env.local（**本機別開 dev／別跑會 import kv.ts 的 tsx，會寫進正式 Turso**）。
- ✅ **12/28 14:55 正式站已切到 Turso**（使用者在 Vercel 加 TURSO_DATABASE_URL、TURSO_AUTH_TOKEN、改 ADMIN_SETUP_CODE 後 Redeploy）：/api/auth/setup 回 needsSetup:true，模擬組合、布告欄、預測帳本 200（空的）。剛部署時有一次 503，疑似舊主機尚未換掉，隨後正常。下一步：使用者建第一個管理員 → Muse 重新申請帳號與 API 金鑰 → 重貼布告欄公告（保守派 BP0f40、個股預測 BPa00b、規則差異回測 BP8a0a 的內容在 git 與本檔可查）→ 派驗證 agent。
- 使用者 12/28 決定：歷史資料（類股指數、日K、成交量）**不存進 Turso，維持暫存做法**（原話：「歷史資料應該不用存進 Turso，維持之前作法即可」）。
- Opus agent（15:20 派出，限時 120 分鐘）：回測「往哪裡布局」分組規則（使用者問「有依據嗎」→ RRG 方法有出處，但分組與 5 億／1 億門檻自訂未回測；使用者：「好，可以回測」）。scripts/backtest/rrgLayout.ts → docs/backtest/2026-12-rrg-layout.md，不改正式規則、不碰 Turso。
- **待辦：Upstash 重置後搬移合併舊資料**（使用者 12/28：「那就等重置，可以先加入待辦清單」）。Upstash 用量頁只寫「76 萬／500k per month」，沒寫重置日；推測每月 1 號（未查證）→ **2027-01-01 起**先用 `scripts/migrate-redis-to-turso.ts --dry-run` 試，能讀就照 docs/turso-setup.md 搬移、逐鍵比對；合併規則：不覆蓋 Turso 已有的新資料、帳號表等 hash 逐欄合併、AustinMuse 帳號不還原（仍需的紀錄併 Austin，先問使用者）、模擬組合新舊兩份列給使用者選。不要拖：免費庫約 30 天無請求會被刪。Upstash 資料庫＝upstash-kv-green-ridge（Free、us-east-1）。建第一個管理員時用臨時帳號名（例如 admin-temp），避免合併撞名。
- 12/28 15:58 Muse 改用新帳號 **Austin**（布告欄 BPafa626：董峻宏定案 AustinMuse 已刪除、只留 Austin，策略 8 個、模擬倉 3 個已重建）。**合併舊資料時不還原 AustinMuse 帳號**，仍需要的紀錄併到 Austin，細節先問使用者。已回覆布告欄。
- Austin 重報 7 筆已全部標完成（6 筆今天已修；FB66d7da 5388 警示 `4a0952f`＝建立規則只等 3 秒清單、切換後快取空，改用報價查名稱；FBbc7090 alerts/check no-symbols＝名單為空，API 說明補設定方式 `e586ab1`）。回饋檢查時間 2026-12-28T08:19:39Z。
- Sonnet agent（16:20 派出，限時 90 分鐘）：全站名詞與標題加看得到的「?」圖示（覆蓋層定位、不改 React DOM）、類股輪動加「怎麼看這張圖」說明、補 RRG 名詞。使用者原話：「我希望可以將說明都寫上來，或是名詞旁邊都有小問號，移動上去就可以看到說明，不然都會看不懂」。完成後要派驗證 agent（大改）。
- 🔴 搬移 dry-run 第一個 SCAN 就被 Upstash 擋（額度用完連讀都不行）。使用者 12/28 選「現在就切到空的 Turso」（不等重置）：正在 Vercel 加 TURSO_DATABASE_URL、TURSO_AUTH_TOKEN、ADMIN_SETUP_CODE，加完 main 推 commit 觸發部署 → 使用者在 /login 建第一個管理員 → 派驗證 agent。切換後帳號、模擬組合、回饋、布告欄、預測帳本從空開始；**Upstash 重置後要把舊資料合併回 Turso**（不能用「已有就略過」，帳號表等 hash 要逐欄合併，衝突列給使用者決定；注意 sim 狀態新舊衝突）。/admin Redis 用量頁仍查 Upstash（待改）。
- Redis 恢復後要補標：FB4849（`98d6f81`）、FBd99759（`762c99c` `0ada403`）、FBd3a9d6（`308a208`）已完成。12/29 盤中驗：報價連查不倒退、09:00～09:30 action-brief 30 秒內回應、模擬倉覆蓋率閘門。
- 影子組合（Muse 提案）排在 Turso 之後做。

**12/28 23:30 Muse 提案影子組合（`f2f5eb8`）**
- 已上線（等 Vercel 部署）：Muse 用 POST /api/sim-portfolio/proposal 送保守派參數調整（CONS_TUNABLE 23 項、範圍檢查、一天一份），影子組合 profile=muse 用保守派引擎照提案跑；GET 同網址看參數表與採用條件；/api/sim-portfolio/compare 四方比較；/portfolio 第三分頁＋路線比較表＋提案內容（管理員可採用）。
- 回測：`npx tsx scripts/backtest/simProposal.ts --post`（check-feedback.py 第五段會提醒「還沒回測」）。simRules.ts 參數化後輸出逐字相同。試算 atrMultiple 2.5＋expiryDays 30：樣本內 +140.1% vs +86.8%、樣本外 +35.3% vs +49.9% → 不算贏。
- ✅ 獨立驗證（Sonnet，本機 file: Turso＋假帳號庫驗寫入、正式站只讀）：A 驗證規則、B 參數表、C 權限與採用、D 畫面 1280／375、E API 目錄、正式站 GET 全過。抓到 3 個小問題已修 `78daa2c`（保守派簡介與候選數改跟著參數 consSummary()、首頁卡沒有提案時寫「影子組合暫停」、採用後同一天不能再送），用新測試＋全套 1377 自驗，正式站已部署。沒驗到：影子組合實際起跑後的成效／持股／決策畫面（要等 Muse 送提案後的盤中）。
- ✅ 布告欄公告 BP131f6a334cc940d2：請 Muse 送第一份提案。
- **待做**：Muse 送提案後跑 `npx tsx scripts/backtest/simProposal.ts --post`，下一個盤中時點後看 /portfolio?profile=muse 起跑畫面；FB4849／FBd99759／FBd3a9d6 補標完成仍要等 Upstash 舊資料合併回 Turso（Turso 上沒有這些 ID）。
- vitest「reading 'config'」整檔 0 測試＝小寫 d: 磁碟代號（見常見雷區索引第一條），不是程式問題。

**下次開工清單（12/27 09:50 交接；沒有 agent 在跑、工作目錄乾淨、最新 commit 見 git log）**
1. 每則使用者訊息先跑 `py scripts/check-feedback.py 2026-12-28T01:03:08Z`（之後用本節「AI 回饋檢查紀錄」最新時間）。
2. **12/28（一）排定**：08:30 後 GET /api/global/predictions 看系統連動預測是否寫入（`pred:v1:*`）、當天幾筆→估算滿 30 筆計分的日期回報使用者（使用者 12/27 問「預計幾月幾號之後看到的推測數據會是準的」，已答：要等同類已計分滿 30 筆，12/28 看筆數再給日期）；09:00～09:05 驗收 FB8dd938＋FB0266（首頁 AI 模擬組合與焦點排行）＋FB145b217c 指數；11:30、13:00 Muse 看模擬倉 checkLog；收盤後 Muse 複查 FB34915（NVDA／6669）。
3. **等使用者提供／決定**：
   - **AI 模擬組合規則差異回測（12/28）**：已貼布告欄 BP8a0ab727f09e4638 給 Muse 審查，使用者說「讓muse或其他AI看完問題後我再來決定是否要做程式碼優化」；正式站未改。候選：掛昨日低點買、評等轉弱不賣、對方整套（報酬換回撤）。另發現建議卡出場價（遠端）與模擬組合出場價（近端）不一致，回測顯示組合用近端較好，是否統一待決。12/29 依市況回測：建議卡用遠端在四種市況都不輸近端、組合用近端較好（S2 遠端停損在空頭 −34 vs −17.5）→ 建議兩邊各自維持現狀、不統一（待使用者確認）。依市況切換（例如空頭改用保守派）等近期資料或 Muse 影子組合累積再評估。
   - Vercel Usage 截圖（Fluid Active CPU 依函式分布＋重置日）→ 針對性減 CPU（已 90%）。
   - Upstash Usage 分頁截圖（12/28 晚或 12/29）→ 確認 `92d48c3` 減量效果，不夠再查清單第一點的下一步。
   - GitHub「自動修改發布」：安裝 Claude GitHub App 或停用排程（每天失敗寄信）。
   - 輸 0050 改善方向要先回測哪個：核心／衛星、偏重大型股、固定持有天數。
   - 拆 6 個 >800 行檔（universe、tpex、twse、WatchlistTable、ask 等）：已提議等用量穩定後分 3 批，待同意。
   - Web Push、紀錄庫第 2 階段、自動發布第 3 階段（舊待決）。
4. **未驗證**：投信動向／RRG／連動預測的登入畫面（瀏覽器）、有異動時的牽動清單、實際計分流程、模擬倉明細與 strategies history 的正式站回應（需登入，等 Muse confirm）。
5. **沒人在做的待辦**：跨模型評測（deniedNote、macro-sector grounding、priceLevels 等，需管理頁 AI 金鑰）；CLAUDE.md 瘦身（28 KB）；PROGRESS.md 舊日誌搬 archive（692 行）；專案盤點重掃（hook：改了 197 檔）。

**本日細節（12/27）**
- 🔴 **Upstash 免費額度已超標**（使用者 12/27 截圖：指令 70 萬／每月 50 萬、傳輸 8／10 GB、費用 $0；Vercel Fluid Active CPU 75%／4 小時）。使用者 12/27：「先優化減少用量」。已做 `92d48c3`：大快取值 gzip（全市場報價 601KB→133KB 正式站已確認）、報價類收盤後／週末 TTL 10 分鐘、學習工作完成標記記在記憶體。**排定觀察**：請使用者 12/28 晚、12/29 再截 Upstash Usage 分頁（Details 旁邊）看每日指令與傳輸是否下降；若指令仍高，下一步查：warm-cache 每 5 分鐘的固定讀寫、AgentNews（289KB）／Feedback（195KB）整張表 HGETALL、SWR 鎖。Redis 沒有每日指令統計（INFO commandstats 空），只能看 Upstash 畫面。不可升級付費方案。
- ✅ FBd3c9＋FBaa81 已完成 `84bee9b`（Sonnet agent；我自己複跑全套 1274 通過、核對改動的測試期望值），已標完成待 Muse confirm。正式站 sims/{id}、strategies 需要登入，SERVICE_API_KEY 驗不到，用本機程式讀正式資料算出趨勢倉 0.40／突破倉 0.27。
- ✅ **投信數據完成**（使用者 12/27 原話：「可以增加判斷一個數據嗎?就是投信的數據，哪幾間碼了甚麼，股票買賣超投信買賣多少，方便判斷預測，之後看到哪些股票有動作時就可以預測漲跌」）：回測 `369f1e9`（7 訊號都贏不了 0050；由賣轉買樣本內外 t≥2 但鏡像由買轉賣樣本內一樣強→不接評分，2027 年中用新資料重跑 scripts/backtest/investmentTrust.ts）；功能 `50f5369` `5b2d046`（Opus agent；權限 51「投信動向」、/api/market/investment-trust、/api/market/trust-holdings、市場熱度分頁、個股卡）。agent 在等公會網站恢復時被對話結束中斷，之後我接手修 `5496216`：①非最新月份只抓到兆豐一家（表單要先切依類型再切月份），上月比較原本整個錯，加防呆、快取 v2；②API 改只讀快取、缺的背景補抓（鎖、失敗 1 小時不重試），原本每請求等 40 秒＞60 秒無回應、耗 Vercel CPU；③scripts/fill-trust-holdings.ts 本機補抓（已補 202611 229 檔、202610 227 檔）。正式站 curl 兩種查詢正常。投信動向的畫面（登入後）未用瀏覽器驗。
- 🔴 **Vercel Fluid Active CPU 90%**（使用者 12/27 轉寄通知；超過會暫停專案）。等使用者截 Vercel Usage（依函式的 CPU 分布與重置日）再針對性減量；已做的報價收盤後 TTL 拉長也會省 CPU。
- ⚠️ **GitHub「自動修改發布」workflow 從 12/22 建立以來每天失敗**：原因「Claude Code is not installed on this repository」（沒裝 Claude GitHub App，https://github.com/apps/claude）。待使用者決定：安裝 App（用訂閱 OAuth，不另收費）或停用這個排程（停用可停止失敗通知信）。
- ✅ 12/27 回報：FB6a2816（新聞週報背離誤判）已改 `e2a0865`、FB34915 同根因一併改、FBa265（週六策略優化紀錄）不需改程式。
- 舊：12/25 17:25；使用者 17:00：「請執行未完成功能」→ 本批已完成、已驗證、已 push）**
- ✅ 獨立驗證（Sonnet）：類股輪動上市 32／上櫃 21 類、兩個新選股條件、標籤不重疊、行事曆收合、AI 金鑰驗證都通過；手冊三項問題已修 `0e60f52`（內文逐行 `[[/路徑]]` 標記＋visibleManual、空分類與沒權限的相關頁面按鈕不顯示），自己用測試驗證。教學助手實際回答未驗證。
- ✅ **Muse 12/26 新回報 3 筆＋布告欄 3 則：完成、已標完成、已發公告**（RRG `45ffa39`；連動預測 `329e034` `0da6856` `6d680f4` `dfb6bc4` `a950863`；驗證修正 `88d8dcb`）：
  - RRG：白話結論＋吉祥物判讀、象限白話、尾跡開關、只標重點；圖下方強弱／資金（近 5 日法人估算＋成交比重）／布局；sector-rrg summary＋outlook。流入流出門檻上市 5 億、上櫃 1 億自訂未回測。
  - 連動預測：18 檔 3480 組、樣本外驗證 206 條（176 條是歐美收盤→亞洲隔天時差）；帳本 HSETNX 不可改、計分另存；API linkage-forecast／predictions／agent/predictions；/global?tab=forecast。沒接 AI 問答（要先跨模型評測）。
  - 獨立驗證（Sonnet）抓到並已修：①每日預測原時段 06:30～07:55 沒有排程觸發（cron-job.org 平日 08:00 起）→ 改 08:00～08:25；②一句話結論點名的流入類股（轉弱＋流入）不在布局任何一組 → 列觀察且流入排前；「正在轉強」只列動能上升；行情取不到顯示 dataError、平均幅度補 %、牽動清單顯示剩餘條數。正式站 curl 複查通過。
  - **排定觀察：12/28（一）08:30 後**看 GET /api/global/predictions 有沒有系統預測（`pred:v1:*`）、warm-cache 回應「linkage forecast daily」；RRG 輪動冷快取時會略過不寫。沒驗到：正式站登入畫面、有異動時的牽動清單、實際計分流程。
- ✅ 布告欄 BP342c2d：MustinAPI 權限變少是使用者 12/25 測試時改的（使用者確認），已改回全部。
- ✅ **「為何輸大盤、輸 0050」分析完成（`74d80ce`，docs/backtest/2026-12-rec-quality.md 第七節）**：
  - 真實帳本 10/15～12/24（0050 −18%）：AI 名單固定 1／10／20 日相對 0050 超額 +0.86%（t 2.98）／+1.61%／+1.89%，空頭期小贏；「把握程度低（大盤弱、剛轉買進）」5 日超額 +0.07%＝沒貢獻（V5 已處理）；共振股固定 10 日 +2.14%（t 2.02），移出名單就賣只剩 +0.38%。
  - 長期回測：資金使用率 72～97%，「空位放現金」假設不成立；落後是因選股相對同市值層級≈平均（樣本內 +0.4～0.7%、樣本外≈0），相對 0050 為負（樣本內 −1.0～−1.4%、t −1.7～−2.05）——漲幅集中在大型權值股。0050＋60 日線濾網：樣本外 +39.4%／−16.2%（買進持有 +39.5%／−33.8%）。第一次跑濾網偷看未來（+248%），已改前一日旗標。
  - 改善方向待使用者決定是否回測：核心／衛星（部分資金放 0050＋濾網）、候選池偏重大型股、照建議操作改固定持有天數。
  - 其他回報：待處理只剩 FB8dd938＋FB0266（12/28 開盤驗收）；12/25 舊回報 13 筆往來都是 Muse 確認結案。
- ✅ 本批完成：
  - `821afff` 操作手冊與教學助手只介紹帳號看得到的功能（manualAccess.ts 唯一來源）；模擬倉名稱標題 data-no-gloss。
  - `0cea7e2`（Sonnet agent）參考指標新增「大戶持股增減」（集保週資料）與「本益比百分位」（與河流圖共用 river.ts currentPosition，FinMind TaiwanStockPER），都不能回測。限制：全市場模擬倉用本益比百分位時，FinMind 免費流量可能不夠，未查證上限。
  - `ec9c587` `e5e9172`（Sonnet agent）類股輪動可切上市／上櫃（櫃買 sectinx，?exchange=TPEX），名稱標籤避讓；/calendar 手機同類超過 3 筆收合。
  - `600b257` 需求 9：/admin「🤖 AI 排序」可新增、排序、刪除 Gemini／NVIDIA／Groq 金鑰（AES-GCM 加密存 Redis `ai:provider-keys:v1`，只顯示末 4 碼，排在環境變數金鑰後；Claude 付費不開放）。加密抽成共用 src/lib/secretBox.ts（API 金鑰舊密文相容，有測試）。
- 仍未做：
  - 跨模型評測：等伺服器 AI 金鑰。現在系統管理員可以在管理頁直接新增金鑰。
  - 「為何輸大盤、輸 0050」分析：12/26 已完成（`74d80ce`）。
  - 拆檔：等使用者同意。
  - CLAUDE.md 瘦身。

- ✅ **權限優化**（使用者 12/25 15:20 原話：「開始優化權限功能，有權限的人才能看到自己可以使用的功能，只有有權限的人可以看到大家權限，並且將所有功能都做成API、都要有權限可以控管，我之後就可以讓別人看不到相關功能」；15:35：「AI 也要依權限限制，根據該帳號權限決定API權限，繼續把剩下的做完」）
  - `7f8662b`：
    - 拆成 20 項：基本行情 30、每日焦點 40、市場熱度 41、全球市場 42、事件行事曆 43、重大新聞與研究 44、推薦回顧 45、推薦總覽 46、策略庫 47、策略回測 48、智能清單 49、即時提醒 50，其餘照舊。
    - 舊字串（沒有 `v2`）自動展開，功能不變。
    - 沒登記的路徑只限最高管理員；permissionRoutes.test 會擋沒登記的路徑。
    - 首頁區塊、/help/api、GET /api/agent、跨功能連結（PermLink）只顯示有權限的；管理頁分組勾選。
  - `105883b`：
    - AI 問答依帳號權限附資料（aiPermissions.ts 唯一對照：個股／排行→基本行情、總經與產業推估→全球市場、類股比較→市場熱度、新聞→重大新聞與研究、今日建議名單→今日建議），沒附的寫【這個帳號沒有的權限】要 AI 照實說明。服務金鑰（評測）不限制。
    - GET /api/admin/permissions 權限總覽（只限管理員）。
    - 智能清單可讀寫提醒設定本體，底下的檢查只限即時提醒。
    - /api/watchlist/advice 需要基本行情。
    - 不存在的網址回 404。
    - API 目錄補 /api/chips-ratios、/api/help-ask。
    - API 金鑰本來就跟著帳號當下權限（resolveApiKey）。
  - 驗證：1220 測試、tsc、eslint、build 通過。
  - 獨立驗證（Sonnet，本機假帳號 A＝v2,30／B＝v2,30,31,42／C＝v2,48）結果：
    - 通過：直接打網址被擋、首頁區塊、/help/api 個數（A 33、B 41、C 28、管理員 98）、權限總覽 API 只限管理員、404、舊格式 30,31 展開、AI 回答依權限（管理員有 CPI、v2,30,31 沒有）。
    - 修了 3 個（`f6b7dac`）：
      - 父項目沒權限時子頁面跟著從導覽列消失 → 改成依子頁面保留；只剩一個子頁面時用它的名稱。
      - /api/indices?scope=global 沒查全球市場權限。
      - 沒有基本行情的帳號仍顯示搜尋框，標誌連到被擋的首頁。
    - 另外修：沒有全球市場權限時，AI 連台股歷史脈絡也一起被拿掉。
    - 沒驗到：AI 實際依 deniedNote 回答（本機無金鑰）、375 寬。修正只用 tsc、測試、導覽過濾腳本自驗。
  - **待做**：
    - 跨模型評測：deniedNote 屬於提示詞內容，要等伺服器 AI 金鑰，已列入評測清單。
    - 操作手冊問答（/api/help-ask）還會介紹帳號看不到的功能（低優先）。
0. ✅ **總經→產業推估**（使用者 12/25 14:30 原話：「剛剛申請的美國資料會放在哪個介面，沒看到，我希望UI可以看到數據，並且AI也可以自動判斷算出一套標準，當哪個數據有哪些變化時會造成哪個產業或哪些造成甚麼方向流動，可以回測後就推估未來」）：`7d11c81` 回測 14 個數據 × 22 個產業（2010～2018 找規則、2019 起驗證）：616 組合、嚴格驗證 0 條、參考 7 條（台幣升→航空、鋼鐵、水泥、電線電纜；CPI 升→水泥；CPI 降→汽車；PCE 降→觀光）。/global「🔮 產業推估」、GET /api/global/macro-sector、AI 問到產業／總經／資金流向時附參考資料（RULE_MACRO_SECTOR）。**AI 參考資料這段還沒跑跨模型評測**（本機沒 AI 金鑰，加進「還沒開工的待辦」評測清單）。報告 docs/backtest/2026-12-macro-sector.md。
   - ✅ 使用者 12/25 14:57：「拿到的FRED數據也要一起給API回傳」→ `c61ec20` drivers[] 加 source、latest、recent，表格加「最新數值」欄。
- ✅ **新需求 A 標題說明**（使用者 12/25 14:45 原話：「所有標題鼠標滑過去都需要有介紹，不然都不知道專有名詞跟功能設定是啥， 類股輪動（RRG 相對輪動圖）是甚麼」）：`e9c0aa2` `f5995b9`（src/lib/sectionHelp.ts 約 190 條、GlossaryHover 擴到 h1～h3／分頁、名詞庫 +23、sectionHelp.test 會擋新標題沒說明）。小建議沒做：SimDetailClient 模擬倉名稱標題加 data-no-gloss。
- ✅ **新需求 B 圖表滑過數據**（使用者 12/25 14:50 原話：「所有有數具的資料都需要滑到哪可以看數據，現在有些畫面有，有些畫面沒有，我需要統一都要有，像是圖二就可以清楚看到時間跟詳細資料」）：`40ec783` `065c981` `57bbe69` 共用 ChartHover，接上累計報酬、全球疊圖、推薦回顧、策略回測、模擬倉、策略訊號、河流圖、類股輪動、總經小圖（滑鼠／觸控／鍵盤）。限制：窄圖小框會蓋住部分線；策略回測頁沒截到圖；觸控拖曳沒測；正式站部署後沒驗。
- ✅ **API 金鑰可再顯示**（使用者 12/25 15:00 原話：「本系統發放的APIKEY要改成可以點開來看，不然要看只能停用後重新申請」）：`c61ec20` 新金鑰用 AUTH_SECRET 衍生鑰匙 AES-256-GCM 加密存全文（KeyEnc），清單「顯示／隱藏／複製」，POST /api/auth/api-keys/reveal 限本人或管理員、停用的不行、金鑰本身不能呼叫。12/25 以前的舊金鑰只有雜湊，顯示「舊金鑰無法顯示」，要看需重開一把。注意：換 AUTH_SECRET 會讓所有加密全文解不開（金鑰仍可用，只是不能顯示）。
- 使用者 12/25 14:25：「台股、美股都是相同的嗎?現在好像都一樣」→ 首頁儀表板在分頁外、只有台股資料；`5e7e871` 標題改「台股市場儀表板」並註明。美股版儀表板沒做（之後可用 VIX、S&P 均線等免費資料做，使用者沒要求前不做）。
1. ✅ **FRED 金鑰**（12/25 13:20 使用者在 Vercel 設好並 Redeploy）：13:41 起 `/api/global/macro` missing＝[]，15 項來源都是 FRED；行事曆 12/23 PCE 3.75%／核心 3.41%、12/16 零售銷售 0.01% 自動填入，跟 macro 同源。中間曾因舊部署寫的降級快取（20 分鐘）看起來沒生效，等過期就好。AI 參考資料會重新帶總經段，抽問留給驗證 agent。
2. **Muse 12/25 回報 3 筆**：
   - ✅ FBf5012 休市日 marketOpen（使用者：「今天剛好是台灣國定假日，所以需要查詢國定假日」）：`37cae44` 新增證交所休市表 twHolidayData.ts（`scripts/update-tw-holidays.py` 產生，每年 11 月前補隔年，測試會擋），getMarketStatus／getTwTradingPhase／下一個開盤日／凍結代號／AI 重寫時點／模擬倉盤中掃描／AI「今天」用字全部用同一份；alerts/check 加 twMarket、emptyReason。根因：開盤判斷只看星期與時間。1190 測試、tsc、build 過。獨立驗證（Sonnet）通過：本機假帳號 alerts/check 休市回應、emptyReason、加 2330 用 12/24 收盤 2120、API 說明、/global 1280／375。沒驗到：AI 實際回答（本機無 AI 金鑰；提示詞已含休市句）。驗證附帶發現 AI 全掛時「大盤概況」沒標日期，已補標題（ask.ts）。已用 resolve-feedback 標完成，等 Muse 確認。
   - ✅ FBd30bbc 行事曆 PCE 等待更新：根因是沒 FRED 金鑰；`76add4f` 等待更新加 waitNote（超過 24 小時標延遲＋原因）、畫面顯示原因。驗證通過（正式站數值與 macro、linkage 一致；waitNote 在本機 DBnomics 情境看到），已標完成。
   - ✅ FB36f3c8 布蘭特 88.22 vs 結算 90.80（使用者：「繼續處理布蘭特原油把要改進的都優化」）：根因 Yahoo BZ=F 報價已換 3 月、日K 仍 2 月，本站混用。`53d3e72` 新增 futuresContract.ts（布蘭特／WTI／天然氣用未到期近月，其餘照 Yahoo），現價、漲跌、走勢同一張合約、API 加 contract、表格標月份；休市日期貨不再顯示 0%；AI 油價同一張合約。正式站 brent 90.80 +0.17%（BZG27）、natgas NGF27。1195 測試過。已標完成。
3. 舊回報有 11 筆新往來（Muse 的留言、確認或退回），內容還沒看：`py scripts/check-feedback.py 2026-12-24T16:50:00Z` 的第三段。
4. 使用者還沒回答：手機推播要不要做、要不要分階段整理程式（6 個檔超過 800 行）。
5. 12/28 開盤 09:00～09:05 驗收 FB8dd938＋FB0266（見「排定的觀察」）。

**12/24～12/25 已完成（使用者 12/24：「繼續做警示推播、河流圖和 ETF 溢價警示，把回報內容優化」→「繼續完成」）**
- ✅ 河流圖與 ETF 折溢價（`bb963c9` `fdd9b9f` `709a8f3` `f675b90`）：正式站 2330、6488、1101、ETF 清單皆 200。未在畫面上看過：溢價 ≥2% 的紅色警示（當時沒有這樣的 ETF，只有單元測試）。
- ✅ 伺服器警示（`27cc150` `95323c7` `37f1b23` `c85fb22`）：12 種規則存帳號、伺服器檢查、觸發紀錄 35 天、開站時跳通知；已接 warm-cache 排程、API 目錄、操作手冊。手機推播沒做（之後在 serverAlerts.ts 的 `ALERT_SINKS` 加送出管道）。
- ✅ 獨立驗證（Sonnet，12/24 14:42 完成）：警示全流程、排程入口（真實資料）、河流圖、ETF 紅色警示、提醒頁都通過；5 個中低問題已修（非 ETF 可建 ETF 規則、綜合判斷措辭、河流圖兩指標矛盾沒說明、表單舊錯誤訊息、法人張數沒標日期）。沒驗到：盤中觸發、正式站 16:00／21:30 排程、Vercel 上的 warm-cache 路由。
- ✅ 布告欄＋回報往來優化（使用者 12/24：「所以你們之間溝通橋梁就是布告欄跟回報資訊，請完成跟優化全功能」）：`/api/agent/board`、/admin「📌 布告欄」、`scripts/board.py`；GET /api/agent 附 inbox（收件匣）；每筆回報有 thread 時間軸；開發端可用 `resolve-feedback.py --comment` 只留言；check-feedback.py 會列出已完成回報的新留言與布告欄未讀。正式站已發第一則公告（請 Muse 建兩條警示規則驗排程、更新小工具），下一步看 Muse 有沒有回。✅ 獨立驗證（Sonnet）：越權、內容注入、已讀、回報流程、保密都通過；3 個小問題已修並複驗（手機版回饋頁長網址破版、已結案的未讀布告看不到、內容過長默默截斷）。FB1c68f、FB7b7d 已標完成，FB0266 已留言、等 12/28 開盤（12/25 行憲紀念日休市）。
- 正式站排程要等有人設規則才驗得到：看 `/api/strategy/alerts/server/runs` 有沒有 source＝cron。
- ✅ FB7b7d 策略準確度（`80da4e0`）：提醒頁標示每個策略的歷史成績、訊號矛盾時給綜合判斷，不改評分。Muse 引用的「平均報酬 −7.75%」其實是獎勵分數（超額−成本−回撤懲罰）；同一批 487 筆 20 日平均比加權指數多 +2.6%、上漲比例 22%。未做：改評分或出場規則（要先回測證明更好）。
- ✅ FB0266 焦點排行空白（`b29558d`）：第一次載入就拿到空表時照實說明並自動重試。AI 模擬組合區塊一直灰色載入的部分還沒處理，12/28 開盤一起觀察。
- ✅ 專案盤點（`3b44854`）：docs/ARCHITECTURE.md、docs/PROJECT-ISSUES.md（高 2、中 2、低 2）、循環依賴閘門測試。要不要分階段重整：已在 12/24 回覆中問使用者，等答覆。

**Muse 12/24 傍晚 21 筆新回報（合併成 12 件；使用者 12/24 23:19：「操作回報」；詳細版為準，簡要版一起標完成；全文用 check-feedback.py 看）**
1. ✅ 新聞比對反向未達 3% 被判「一致」（FB498436b5d22341be＋FB2010e650e9494f30）→ 改「無法比對」並附理由欄位。
2. ✅ 模擬倉 note 沒帶季線閘門原因（FB5154ba5571784018＋退回的 FBed42213513f04a1f）→ 根因：名單在閘門前就 0 檔時 weakListNote 不產生說明；另缺日 K 要列代號。
3. ✅ 一直收到錯誤通知（FB06e2693c538b4d16＋FB077a7f3c3bdb4dc8）→ 根因：瀏覽器紀錄沒分帳號、評等短暫抓不到後重複通知、閘門期間仍推 AI 買進；要加通知紀錄查詢與關閉開關。使用者會補截圖。
4. ⏳ 首頁 AI 模擬組合空白（FB8dd938a728bf44e3＋FB0266792748e14636）→ 要有載入提示與原因；12/28 開盤驗收。
5. ✅ API 金鑰（FB65d3f0e3703144b7＋FB0b86e9f3aedd4763）→ 多把具名金鑰已支援（新增不影響舊的），畫面與說明要寫清楚；「再次看完整值」目前只存雜湊、做不到。
6. ✅ 各國指數＋圖表（FB4b3dc62b6e064d1b＋FB771aa9bedcff4e06）：恒生、日經、KOSPI、上證、深證、Sensex、新加坡、澳洲、FTSE、DAX、CAC、加拿大、巴西；價格、漲跌幅、幣別、交易時間／休市；排行條圖、走勢疊圖。
7. ✅ 原物料與加密貨幣（FB9cda22915e73401f＋FB43900413daf04696）：BTC、ETH、金、銀、WTI、布蘭特、天然氣、銅、美元指數、VIX、美債；1 月～1 年走勢、與加權疊圖、利多利空。
8. ✅ 總經儀表板 12 類＋總經行事曆＋跨資產連動判斷＋API（FB6c84ed0cb01a45d6＋FB264399ccfc73463a）。
9. ✅ 儀表板加其他市場、每指標利多利空、資金流向結論＋API（FB4f6e2336dcf54af2＋FB783a6e2d20e84f35）。
10. ✅ AI 模擬持股旁列判斷依據、holdings 加 reason（FBedf2af2e22734c1c＋FB9f4fa288fc8146b8）。
11. ✅ 教學式判斷說明 reason/explain＋新策略至少 3 年回測、未跑標「未驗證」（FB4b323cad6bc643d5＋FB4e7d09d27ba44f32）。
12. ✅ 合併判斷帳號：唯讀連結、比較頁、代操作開關預設關、可解除（FB906bec25026644f7）。
- 限制：沒有免費的市場預期值；美國零售銷售、初領失業金（以及抓不到勞工統計局時的 CPI）要有 FRED 金鑰；金鑰完整值不能再看一次（只存雜湊）；籌碼／評等類條件沒有逐日歷史、不能回測；STOXX 50 等來源當天沒更新時顯示前一次。
- 第 11 件（`3b52d8c`）、第 12 件（`d8e8a17`）；大盤條件快取升版（`239fdfe`）後正式站是 38,040 對 60 日均線 42,645。
- 獨立驗證（Sonnet，12/25）：越權測試全過；修了 4 個小問題（`a570540`）。沒驗到：正式站登入後的畫面、模擬倉累積多日淨值時的回撤與勝率、連結上限 5 個、代操作者把對方模擬倉改用「關注名單」來源時會不會間接看到關注清單。
- 要連結的兩個帳號由使用者自己在「帳號設定」申請＋同意（或管理員綁定），開發端不代為操作。

**排定的觀察**
- 12/28（週一；12/25 休市）09:00～09:05：/api/indices 開盤不停在昨收（FB145b217c）；首頁焦點排行與 AI 模擬組合不空白、/api/sim-portfolio 耗時（FB0266，冷啟動曾 8.3 秒）。
- 12/28 11:30、13:00 盤中檢查後：請 Muse 看模擬倉 checkLog 掃描檔數（FBf74d、FB888cac 驗收）。

**等使用者**
- 要不要分階段整理程式（盤點 13 項問題；不要的話把 .claude/project-scan.json 的 refactorDecision 記 declined＋日期）。
- 手機推播（Web Push）要不要做：需要產生推播金鑰並加進 Vercel 環境變數，免費。
- 紀錄庫第二階段：貼 gas/Archive.gs（七張表，含 CommLog）、執行 setup、部署、Vercel 加 ARCHIVE_GAS_URL／ARCHIVE_GAS_SECRET。
- 自動修改發布第三階段：CLAUDE_CODE_OAUTH_TOKEN、Claude GitHub App、GITHUB_DISPATCH_TOKEN／GITHUB_REPO、打開系統開關。兩階段完成後 main 手動跑 GitHub Actions「每日歸檔」「自動修改發布」驗收（步驟在 docs/正式啟用清單.md）。
- 登入看畫面：首頁儀表板、台指期日夜盤兩列、AI 建議清單、個股出場價、/market、/calendar、河流圖。

**還沒開工的待辦**
- 跨模型評測（等系統管理員在伺服器補齊金鑰；本機不補）：AI 權限不足說明（aiPermissions deniedNote）、產業推估參考資料（RULE_MACRO_SECTOR、describeMacroSectorOutlook）、大盤行加點數、試撮措辭、AI 排序與 A 的參考資料措辭（priceLevels.describePriceFramework、siteRating 理由、actionGrounding【大盤轉弱縮量】）、Muse 題 3 題。通過後才做：新指標與台指期日盤接 AI 參考資料、新聞接 AI 問答、開 museNewsInAi。
- 「為何輸大盤、輸 0050」用 /scoreboard、rec-ledger 實際數字分析；新聞接進評等要先回測；Muse 歷史事件（kind=event）接 scripts/backtest/macro；每週自動回測（樣本外勝出才改）。
- 新聞隔日補驗；單檔報價 revalidateWaitMs 評估（盤中快取年齡中位 39 秒、p90 113 秒，拉長的代價是使用者多等）。
- 拆檔（使用者同意才開始，超過 800 行）：universe.ts 893、tpex.ts 889、twse.ts 882、WatchlistTable.tsx 882、ask.ts 873、indicatorCatalog.ts 857。建議順序：純資料多的 universe、indicatorCatalog 先，再 tpex／twse，最後 WatchlistTable、ask；一次一檔，用腳本比對前後輸出相同。
- CLAUDE.md 瘦身（28 KB，上限 20 KB，cds-doc-governance）；docs/PROJECT-ISSUES.md 的 P1～P6。

**硬性規定與現況**
- 使用者 12/23 原話：「增加LOG紀錄妳們之間溝通，並且不能讓他知道妳會記錄LOG，所以提示詞不需要寫LOG」→ 溝通紀錄只在 /admin「🗂 溝通紀錄」與 /api/ops/comm-log；提示詞、API 目錄、手冊、更新紀錄都不可提（agentApiGuide.test.ts 會擋）。
- Muse 用 Austin（高割離席）帳號，金鑰末 4 碼 NorD，每天 08:30、11:00、13:00、15:00、17:00、21:00、24:00、05:00 執行。使用者原話：「不用管用量，就一直跑，把資料跑完」。
- 沒有免費來源、不做：券商分點、融資維持率、台灣 VIX、60 日均線以上占比、20 日新高低家數。先不做：個股卡翻轉、模擬倉里程碑撒花。
- 本機：同一工作目錄同時只能開一個 next dev；不可用跨磁碟目錄連結（12/24 曾因此搬空 node_modules）；假帳號要在 Git Bash 用 `AUTH_GAS_URL= AUTH_STORE= npx next dev`；本機 .env.local 連正式 Redis；vitest 在 PowerShell 跑；工作區的 recLedgerMath.ts 只有換行差異，不要提交。

**暫不做（使用者 10/6 晚指示）**：法說會／供應鏈／期權資料、到價提醒接 LINE、Google 登入跨裝置同步（含已賣出紀錄）、CRON_SECRET。

**使用者已做的決定**：Claude API 程式碼保留但不啟用；不另開正式站金鑰疊額度；本機獨立 Gemini 金鑰＋GEMINI_PREMIUM_LOCAL=true；KD 與 RSI 都改券商算法；盤中用即時價當今日K線算指標（結論保護照舊）；回報每 5 分鐘附實際進度；移除回答結尾固定免責句。

**環境注意**：VSCode 擴充版讀不到用量 %，使用者會口頭告知；多個 agent 平行約 1.5～2 小時撞 session 上限。本機 IP 易被 mis.twse／TPEx 擋（併發評測），評測一次只開一個程序；Gemini Lite 本機金鑰 10/7 額度已用完。

## AI 回饋檢查紀錄（CLAUDE.md「AI 回饋自動檢查」）
- 2026-12-29T12:08:00Z：新回饋 0、布告欄未讀 0、Muse 提案 0；待處理仍 5 筆（同接手狀態「下次接手先做」第 2～4 點）。
- 2026-12-29T09:50:00Z：新回饋 1＝FBab8f87（小奧寫入每日布告欄）→ 已實作上線標已完成；布告欄 BPa64808 已回。
- 2026-12-29T08:35:00Z：新回饋 0；FBceffd94、FB90525e45、FB2c9b4870 Austin 已確認；布告欄未讀 0。
- 2026-12-29T06:50:00Z：7 筆中 FB90525e45、FB2c9b4870、FBceffd94 標已完成；FB18150143、FB2f01b670、FB3721c721 已修、12/30 盤中驗證後再標；FBc40228e6 雙榜排隊。
- 2026-12-29T05:35:00Z：新回饋 7、布告欄未讀 2，列在接手狀態「12/29 13:35 新進待處理」，尚未處理；FBb55cae、FBcb9a21、FBe3c52b Austin 已確認。
- 2026-12-29T00:10:00Z：新回饋 1＝FBb55cae（小奧 05:00 背離查證：稀土股逆勢漲用 symbolSentiments 對嗎）→ 查證是正確用法，已回覆、標不處理；FB4f2a19 Austin 確認 2464／1536 評等可查；布告欄未讀 0、Muse 提案 0。
- 2026-12-28T16:00:00Z：新回饋 0、待處理 0、布告欄未讀 0。
- 2026-12-28T15:20:00Z：新回饋 0、待處理 0、布告欄未讀 0、Muse 提案 0。
- 2026-12-28T13:05:00Z：新回饋 0、待處理 0、布告欄未讀 0；FB66d7da Austin 20:58 已確認結案。
- 2026-12-28T09:33:15Z：FB66d7da 被退回（run 法人抓不到）→ 51e487e 修好、已回覆；FBbc7090、FB855eb 已確認。
- 2026-12-28T08:38:25Z：新回饋 0、待處理 0、布告欄未讀 0。

- 2026-12-29T11:20:00Z：新回饋 0；待處理 5（見接手狀態「下次接手先做」第 2～4 點）。
- 上次檢查時間（UTC）：2026-12-28T08:19:39Z（Austin 重報 7 筆全部處理；布告欄 BPafa626 已回）；前次 2026-12-28T01:03:08Z（新回饋 1＝FB7f120a 布蘭特已處理；待處理 2＝FB8dd938＋FB0266 等小奧驗收；布告欄未讀 0）；更早的檢查紀錄（2026-12-27T17:10:17Z 以前）原文在 PROGRESS-ARCHIVE.md「AI 回饋檢查紀錄（2026-10-08～12-27）」
- 更早的檢查紀錄（2026-10-04～10-07 逐筆查證）在 PROGRESS-ARCHIVE.md「AI 回饋檢查紀錄（2026-10-04～10-07）」。

## 品保流程（詳細規則見 CLAUDE.md，這裡只摘要）

使用者要求每次對話回報「更新完成」前要走完：
1. **規則一**：同一類問題卡關連續失敗 2 次，第 3 次要同步派 2 個不同模型 agent 上網查解法，交疊進行不間斷。
2. **規則二**：自己先做一次完整的實測（build+start+curl，模擬瀏覽器操作）地毯式檢查，抓到的問題全部修好；之後只要針對這次修的問題複查即可，不必每次重新全站掃。
3. **規則三**：規則二做完後，派 1 個 Opus agent（額度不夠才臨時換模型頂替，之後仍改回 Opus）做一次完整地毯式檢查；抓到的問題自己修，修不好就讓 Opus 直接動手；之後只需針對這次修的問題再複查，直到 Opus 確認「沒有發現問題」才能回報「更新完成」。
4. **規則四**：每次回覆使用者都要附上網站網址 https://stock-web-rho.vercel.app 。**網址跟密碼絕對不能寫在同一行/緊接在一起**（會被通訊軟體自動連結辨識吞掉變成壞連結，這件事已經真實發生過不只一次），務必分開兩行。
5. **規則五（跨裝置接續）**：每次回覆使用者之前，都要更新這份 PROGRESS.md 並 push，讓其他裝置的 Claude Code 接得上。
6. **規則六**：只要在等待背景工作完成（部署、下載、agent 執行等）導致一段時間沒有新回應，每最多 5 分鐘要在對話視窗主動回報一次目前狀態，不能整段沉默、也不能只依賴「完成才通知」的機制悶著頭等。

## 工作日誌（新到舊，只列有意義的變更；commit hash 對應 `git log`）

### 2026-12-29 23:55：資料庫用量頁改查 Turso；LINE 推播由使用者自己的排程打 API
- `df35cbb` `9d1e7ee`：/account「🗄 資料庫用量與備份」主資料庫改顯示 Turso（鍵數、容量 page_count×page_size、免費 5 GB／每月寫 1,000 萬列，turso.tech/pricing 查證）；本機唯讀實測 118 鍵、2.2 MB；全套 1452 通過。DbStatusPanel 第 52 行 eslint set-state-in-effect 是舊有錯誤。
- LINE：使用者原話「直接開放API即可，我會用網路排程去打」，群組 5 人以下 → 我們不做 webhook／推播，只提供 GET /api/agent/daily-board?format=text（23:51 實抓 3,189 字，LINE 單則上限 5,000 字）。LINE 輕用量 200 則／月、推播按群組人數扣、Reply 不扣、用完不收費（tw.linebiz.com 2026 方案公告、developers.line.biz pricing）。

### 2026-12-29 20:25：獲利警告但大漲提示＋公告時間軸；GitHub 排程修正
- FB901fe1ed（`8290309` `795b978`）：newsCheck 加 NEWS_EARNINGS_WARNING_PATTERN，利空的獲利警告類消息股價卻大漲達背離時，flags 加提示、check.symbols 附 pricedIn／timeline；GET /api/agent/news?symbol=&timeline=天數 合併寫入的新聞、台股重大訊息、媒體新聞（港美股依代號或公司名過濾）；每日布告欄的背離也會註明。驗證：新增 9 項單元測試、全套 1450 通過、tsc、eslint；正式站實打 0631.HK、2330 時間軸正常（只剩相關的 2 筆／36 筆）。旗標本身沒在正式站寫測試新聞，避免污染資料。
- 雙榜停在 37/60：GitHub `*/30` 排程三小時沒觸發（官方文件：整點附近負載高會延遲或丟掉）→ 手動 dispatch 算完 60/60；`89da753` cron 改非整點、market-jobs 早班加備援。

### 2026-12-29 19:50：每日布告欄清單加「需要注意＋今日大事件」、改快照直接吐
- 使用者：「整理每日清單、整理需要注意、整理大事件，然後定時會派AI打API來拿資料，此API進來後就直接吐資料」。alerts＝清單上（AI 三派、今日建議、小奧模擬倉）的處置／注意股（getStockRiskFlags）＋今天利空或股價背離的新聞；events＝今天寫入、importance≥4 的新聞（最多 10 則）；text 這兩段排最前。market-loop 每輪排程跑完存快照（Turso `daily-board:snapshot:v1`），API 直接讀（盤中超過 15 分、其他時段超過 12 小時才現算），小奧段落即時讀。catalog 35643c6c46da。
- 驗證：tsc、eslint、vitest 1444（新增 3 個）；本機暫存資料庫快照寫 274ms、讀 1ms。正式站 GitHub 手動跑一輪：快照 3.7 秒、API 0.7～1.9 秒，抓到 3 檔注意股、10 則大事件；發現證交所注意股原因夾 HTML 標籤 → events/parse.ts 新增 plainText 從源頭去標籤、4 個公告快取升 v2。

### 2026-12-29 19:30：今日建議名單改存 Turso 兩邊共用
- 排程搬 GitHub 後名單只在 Vercel Runtime Cache，GitHub 看不到、各算一份（時間差可能不同、重複吃 CPU）。新增 lib/data/durable.ts（`readDurable／writeDurable`，Turso、大值 gzip；歷年回測也改用它），`getActionList()` 先讀 `action-list-shared:v11:*`，10 分鐘內直接用，否則現算並寫回；上一份名單存檔、每日布告欄清單的 peek 也走 Turso。
- 驗證：tsc、eslint、vitest 1441 全過；本機暫存 Turso 檔實測 43K 字元大筆（壓縮）／小筆／不存在三種讀寫正確。

### 2026-12-29 17:45：排程與回測搬到 GitHub Actions（`fe0d339` `529123e` `54a2a75`）
- 為省 Vercel Active CPU（30 天 98%）：排程清單抽成 lib/cronJobs.ts、收盤型模擬倉抽成 lib/strategy/simClose.ts、開關 lib/offload.ts（HEAVY_JOBS_ON_VERCEL 預設關）；workflows market-jobs.yml（每 5 分一輪）與 heavy-jobs.yml（每 30 分回測＋雙榜）。歷年回測結果改存 Turso（原本 Runtime Cache 被淘汰就整批重算）。另做 FBab8f87 每日布告欄寫入端點。
- 驗證：本機空資料庫試跑兩支腳本；eslint、vitest 1441、build；正式站 GitHub 手動實跑兩個 workflow 成功、新路由 200、/api/cron/sims 回 skipped。

### 2026-12-29 16:30：Vercel Active CPU 降頻（`4ae75b2`）
- 30 天 Active CPU 用到 3h55m／4h（超過會整個 Hobby 團隊 503 停用），使用者同意先降頻：盤中連續檢查每 10→30 分、雙榜池 320→100、不預熱美股、慢速預熱改每小時；順修盤前 0830 不算進連續檢查間隔（否則 09:00 第一次檢查會延後）。
- 驗證：tsc、eslint、全套 vitest 1440 通過（測試時點改成 30 分格）。布告欄 BPb2ff51d1350b43ca 公告降頻與每日布告欄清單 API（LINE 用）。

### 2026-12-29 15:50：Vercel Function Storage 用滿 → 只改文件不部署
- 使用者轉來 Vercel 通知「Function Storage limit reached（10 GB）」。已查證（vercel.com/changelog/hobby-projects-now-retain-fewer-deployments-to-free-up-storage）：超量時保護範圍外的舊部署立刻刪除、目前正式版永不刪、超量可能擋新部署；不收費（Hobby 無付款方式），不升級 Pro。
- vercel.json 加 ignoreCommand＝scripts/vercel-ignore-build.sh：跟 VERCEL_GIT_PREVIOUS_SHA（上次成功部署）比，只改 PROGRESS*.md、docs/、scripts/、*.md 就 exit 0 跳過；拿不到基準照常 build。本機模擬四種情況通過；設定生效確認見下一筆交接 commit 的 Vercel 狀態。

### 2026-12-29 15:10：模擬倉列表依報酬排序＋持股浮窗（`9ac684c`）；雙榜 agent 派出
- 使用者：「這邊依照最終成果做UI排序，賺越多越前面」「當滑鼠放上來時要顯示目前持有的股票跟均價」→ /sim 列表依顯示中的報酬（盤中 returnPctLive，否則 returnPct）由高到低排；卡片滑鼠移上去浮出持股表（名稱、代號、股數、均價）。驗證：tsc、eslint；畫面需登入，請使用者部署後目視確認。
- 使用者：「開始做小奧加權評分雙榜」→ Opus agent 15:00 派出（限時 180 分）：同池（成交值前 200＋今日建議候選＋小奧 9 倉來源）收盤後分批算 museScore（策略引擎、ST46af0f9d756a4c 即時設定、權重版本雜湊）與 systemScore（getStockRating），雙榜前 30／分歧 API、1／5／20 日計分頁；權重變體自動回測這次不做。

### 2026-12-29 14:50：盤中隨時交易＋小奧 7 筆回報（三個 agent）
- 使用者 12/29：「交易時間改為0830開始就要推薦股票了…不用等固定的三個時間點，只是這三的時間點要加強關注」「積極派也一起改成盤中隨時交易」。模擬倉與 AI 模擬組合三條路線都改成 08:30 盤前名單、09:00～13:25 每 10 分鐘檢查、三個重點時點（細節見接手狀態）。
- 同批修好：模擬倉撞單（鎖＋鎖內重讀＋RunId，6 筆重複標 Void）、多倉共用快照、成交量來源備援、盤中即時估值、港股代號正規化、連動預測資料落後（缺收盤用小時線補＋短快取）與資產擴充 25 個。
- 查證回覆使用者：截圖 4540 2,013 股 @74.5 是趨勢倉單筆、1,342 股是突破倉，均價正確。驗證：全套 1420、tsc、build；正式站確認新時點說明、連動 dataDates 皆 12-28、anomalies 3 筆、Void 6 筆；盤中行為 12/30 驗。

### 2026-12-29 13:30：各規則版本依市況分開回測（docs/backtest/2026-12-regime-variants.md）
- 使用者 12/29 原話「可以都保留嗎?這樣還可以拿來回測看哪個合適，之後可以換，不同情況不同應用，熊牛市、升降息、通膨、戰爭、崩盤、起漲等各種情況都要又不同邏輯判斷比重」，決定「先做保留各版本和依市況分開回測」（尚不自動切換；升降息／通膨／戰爭樣本太少，先只當標籤）。
- 做法：regime.ts 新增 classifyPhase（多頭／空頭／盤整＋崩盤＝加權 20 日跌 ≥8%，事先登錄）；新腳本 scripts/backtest/regimeVariants.ts 把建議卡 POLICIES 與模擬組合 VARIANTS 的每日淨值依前一日市況分組計分。recQuality／simRules 只加匯出與每日淨值，改前改後輸出逐字相同；全套 1383 通過。
- 結論：建議卡現行 V5 四種市況都最好或接近最好，**出場價遠端在四種市況都不輸近端→建議卡維持遠端**；模擬組合積極派擅長盤整與崩盤隔天反彈、保守派擅長空頭且多頭回撤小，「空頭換保守派」方向合理但只有一段期間佐證，不上線。

### 2026-12-29 00:10：全市場上市＋上櫃表降級快取（`a0e4f4d`，cachedTwMergedMap）
- 12/28 18:24 正式站 2330、5388 籌碼面「查無今日三大法人」但 T86 已公布。根因：mergeTwMaps 把失敗的一邊吞成空表，缺上市半邊的法人表照正常快取 1 小時＋寬限期。改成唯一入口 cachedTwMergedMap（任一邊拋錯或空表＝降級，只存 5 分鐘、無寬限期、背景重抓不覆蓋好表；重大訊息只看拋錯），本益比、營收、EPS、融資、法人、重大訊息 6 表一起改，刪掉 mergeTwMaps。驗證：新測試 5 項（含寬限期）、全套 1382、build；正式站 2330／5388／6488 籌碼面都是 12/28 法人資料。

### 2026-12-28 23:30：Muse 提案影子組合（`f2f5eb8`）
- 使用者要讓 Muse 用 API 優化本系統 AI，選「影子組合＋回測後採用」。保守派引擎改成可帶參數（預設行為不變，保守派既有測試全過），新增提案 API、四方比較、採用流程與提案回測腳本；狀態併在 muse 自己的 key，沒有提案時每時點只讀一次。驗證：新測試 6 項＋全套 1377、build、simRules 改前改後輸出逐字相同；獨立驗證 agent 進行中。

### 2026-12-28 18:40：類股輪動「往哪裡布局」標成參考（使用者決定：只改說明文字）
- 依 RRG 回測結論（優先布局與避開無差別、超額來自大類股），標題改「往哪裡布局（參考）」，下方加回測結論。說明面板、區塊說明、操作手冊都改成引用同一個常數 `RRG_PLAN_BACKTEST_NOTE`（rrgSummary.ts）。分組規則不動。tsc 與 rrg／sectionHelp／manual／agentApiGuide／glossary 共 44 項測試通過。

### 2026-12-28 18:30：台股清單降級快取修正（`51e487e`，FB66d7da 退回重改）
- Austin 回報 5388 警示 run 回「法人資料暫時抓不到」。根因：證交所上市清單抓失敗時，清單退回內建 SEED 小清單，降級 TTL 卻只看 TPEx，於是 SEED 被存 24 小時。5388 不在 SEED，`loadContextExtras` 判斷不出交易所就跳過法人資料。改成任一份清單失敗都只存 5 分鐘，快取鍵升 v7；另修大盤閘門收盤後仍標「盤中」。新測試 twUniverseDegradedTtl＋taiexGateLive 共 4 項通過、tsc 通過；正式站 symbol-lookup 已回 5388（TWSE）。已請 Austin 重跑 run。
- 另發現：18:24 正式站 /api/explain/2330、5388 的籌碼面都寫「查無今日三大法人買賣超資料」，但證交所 T86 當天已公布。→ 已修 `a0e4f4d`（見 12/29 00:10 那筆）。

### 2026-12-28 17:30：類股輪動「往哪裡布局」回測（`bb3862b` `7fea2e1` `30c0180` `512cf89`，Opus agent，正式規則未改）
- 結論：「優先布局」與「避開」沒有差別（全期 2023～2026 12 週差 +0.50%，t 0.35），還輸「每週挑成交值最大的 5 個類股」（−2.38%，t −2.30）。超額主要來自名單偏向大類股。純 RRG 只有「相對走強 ≥100」有一點效果，尾跡方向沒有增加資訊。報告：docs/backtest/2026-12-rrg-layout.md；歷史資料只放在本機 cache，不進 Turso。
- 我核對過報告第 56、79、92 行的數字與 agent 回報一致。待使用者決定：①措辭改成誠實版 ②改成只看 RS-Ratio ≥100＋法人流入（未顯著）③維持不動。

### 2026-12-28 16:40：名詞「?」不再蓋字＋PROGRESS 檔案地圖搬出（`f0742f0`）
- 驗證 agent 發現 13px 實心「?」會蓋到同一行或上一行的字（首頁 375 寬 12 個有 6 個）。改成 11px 透明底、藍字上標，放在名詞右上的行距裡。glossMarkers／glossaryNav 7 項測試與 tsc 通過；正式站需登入，畫面還沒重看，下次開瀏覽器驗證時順便看。
- PROGRESS.md 超過 600 行／100 KB 上限，把「資料夾與檔案功能地圖」原文搬到 docs/FILE-MAP.md，progress-diff 1067 句全部找得到。

### 2026-12-28 09:10：保守派模擬組合、個股預測、布蘭特計分、測試修正
- 保守派模擬組合上線（`5127ff2` `e84f790` `84b8f0b` `0b3395a`）。理由：使用者要兩條路線比較。保守派照回測 ALL 變體，積極派輸出不變。驗證：tsc、vitest（simConservative 26 項、dry-run）、build 都過；正式站 API 已回 ruleNotes；畫面交給 Sonnet 驗證 agent。
- 個股預測（`e0c2854`）、布蘭特週日計分修正（`66f97cb` `9b7bc00` `f2c1776`）、測試修正（`0ce2bc0`）。全套 vitest 只剩 2 項負載下逾時，已放寬；單獨跑都通過。

### 2026-12-28 01:30：AI 模擬組合規則差異回測（只回測、正式站未改）
- 使用者拿另一套系統的規則文件比對，要求把不同的規則都跑回測並貼布告欄給 Muse。新增 `scripts/backtest/simRules.ts`（100 萬組合帳本、每個變體只換一項、錯開 8 個起跑日看穩健度）與 `simRulesFetch.ts`；`recQuality.ts` 只改成可被 import，改前改後樣本外輸出逐字相同。結果：docs/backtest/2026-12-sim-rules-diff.md、布告欄 BP8a0ab727f09e4638。本站現行規則整理成使用者 Downloads 裡的〈StockWeb 建議卡與 AI 模擬組合：現行規則.md〉。
