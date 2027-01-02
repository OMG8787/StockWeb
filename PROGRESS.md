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
- **自動檢查（GitHub Actions）結果跟手動 run（Vercel）不一樣：「成交量歷史還在累積中」、上一次成功排名備援沒作用、上一週大戶持股缺** → cache.ts 通用快取（`writeCached`／`peekCached`）在 Vercel 是 Runtime Cache，GitHub 端只連 Turso 讀不到；只能逐日／逐週累積、不能重算的資料要用 `readDurable`／`writeDurable`（durable.ts）。已搬：成交量歷史、篩選上一次成功排名、大戶週快照（舊資料讀到時合併搬入；讀取失敗不可當成空的寫回）。→ 2026-12-31，FB8ae9fd／FB2f01b670，grep「自動檢查讀不到 Runtime Cache」
- **開盤前（08:30～09:00）報價出現今天的漲跌幅、新聞比對盤前就判背離** → 證交所 MIS 試撮列（ts=1、z="-"、v=0、d=今天）被 rowToQuote 用委買賣中間價當成交價；已改 `isMisPreOpenTrial()`→`preOpenTrial`→`needsDailyBar()` 換前一交易日日行情。收盤集合競價也標 ts=1 但有量，判斷要帶「成交量 0」。→ 2026-12-31，FB55435，`765f7a0`，grep「開盤前試撮不當成交」
- **盤中自動檢查「N 檔都抓不到今天的即時K」、布告欄「以成本估」，但 /api/quote 是新的** → 排程在 GitHub Actions 跑只拿到 Yahoo 延遲價，或 SWR 1.5 秒回了抓取超過 150 秒的舊值被標 stale；已改 GitHub 向正式站轉抓（quoteRelay.ts，要 SERVICE_API_KEY）＋伺服器端報價包 withFreshLiveData。2026-12-30「盤中報價延遲根因修正」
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

## 接手狀態（CLAUDE.md 規則十；最後更新 2026-12-31 17:00 台北；12/22～12/24 14:05 的舊內容原文在 PROGRESS-ARCHIVE.md 最前面）

**▶ 下次接手先做（12/29 20:25 更新）**
000. **12/31 09:55 AI模擬優化倉上線（使用者 12/31 新功能）**：原話「我想新增一個功能叫做AI模擬優化倉，每次AI推薦的股票就在推薦的時機買賣，然後長期來看AI推薦的是否正確，就是沒有金額上限的倉，單純看他買了多少買了甚麼，讓他自己跟其他AI一起檢查該倉是否推薦正確」；使用者選：來源＝今日建議＋AI建議清單；「每支購買一張，另外寫備註，這支股票應該佔總資產多少百分比」；賣出＝照推薦的出場規則；大盤暫停時照買「原本會推薦」的並標示；追加「推薦股票買賣都要放在總布告欄讓其他AI查閱，不需要放在每日建議，每日建議維持現在樣子即可」。
   - 做法：推薦紀錄新增來源 `ai-paused`（暫停時 uncapped 減實際名單）；`buildRecPortfolio()`（recPortfolio/core.ts）每筆推薦買一張、followOutcome 出場；排程「rec portfolio」把新交易貼總布告欄（每天一個主題「AI模擬優化倉 M/D 買賣紀錄」）、交易日 15:00 後且推薦紀錄收盤更新完成後貼收盤自我檢查（lite AI＋程式事實，邀小奧回覆）；頁面 /rec-portfolio（推薦回顧權限）、GET /api/agent/rec-portfolio（catalog a12de0f74d35）。今日建議與 daily-board 沒動。
   - 同時修 FB8ae9fd／FB18150143／FB2f01b670 退回（見 12/31 10:00 工作日誌），已標完成待小奧下一交易日 09:05 驗收；部署後要確認 Turso 出現 `volume-history:TW:v1`（Vercel 第一次讀時搬入）。
   - 12/31 11:20 手機 RWD 全站兩輪已上線（見工作日誌），13:50 驗證 agent 一併用手機尺寸複查。
   - 12/31 17:00 手機版第三、四輪已上線（`31ab044` `eb83a31`）；/admin 要真實登入沒截到圖，請使用者手機看一次。
   - **待查（12/31 19:30 後）**：15:00 收盤自我檢查有貼出，但 AI 失敗（「AI 暫時無法撰寫」改用程式事實）；GitHub workflow 有 GEMINI／GROQ／NVIDIA 金鑰，等 run 52910168637 跑完用 `gh run view 52910168637 --log | grep rec-portfolio` 看失敗原因再修。
   - **1/4 09:30 後**：查 GET /api/agent/action-snapshots?view=list 當天那份 listDate=2027-01-04、missing 空、ai 非 null、prices 有值、notChase 與 /api/action-brief 一致（FBcb7e68 修正 dadb01b）；不符就看 cron 狀態字串（waiting-fresh 原因）。
   - 12/31 13:55 驗證 agent 已完成、回報的三項已修並複查（見工作日誌 14:30）。15:00 後看第一則「收盤自我檢查」貼文。
   - **待做**：①獨立驗證 agent（正式站 /rec-portfolio、API、布告欄第一則貼文）；②新增自我檢查提示詞的跨模型評測沒跑（同 watch 規則，這台沒有 AI 金鑰）；③今天 15:00 後看第一則收盤自我檢查是否貼出、布告欄是否重複貼；④觀察暫停中照買第一批筆數是否合理（uncapped 最多 20 檔）。
00. **12/30 14:20 狀態（12/30 回報全部處理完、標已完成，等小奧 12/31 盤中驗收）**：
   - 已標已完成待驗收：FBc66dde、FB18150143（兩筆原為退回重改）、FB8ae9fd、FBc6bf1c、FBba4bc6、FB7e4c93、FBcb7e68、FB2f01b670、FB3721c721；布告欄 BP81a6、BPa3908bbc8fae41ef 已回覆並標讀。
   - **12/31 盤中要看**：Yahoo 奇摩即時備援（quote realtimeSource=yahoo-tw）、持股無即時K仍檢查停損、手動 run 9 秒回 pending＋runId、布告欄模擬倉段 ≤2 分鐘新鮮、09:05 後 GET /api/agent/action-snapshots 有第一份存檔（12/30 班次 14:13 才換新程式，今天沒存到）、daily-board text 持倉比例有數字與 AI推薦有雙榜前 10。
   - ✅ **12/31 02:40 已做完並 push（`255d35a` `b6dbf29` `7575dcf`，全套 1486 通過，catalog 26fffa2c3c4b）**：原本剩下的 BP81a6／FBcb7e68／FB7e4c93 項目：①布告欄「■ 預測重點」段；②買賣建議整理補「先不要買／不建議追與理由、撰寫模型」；③雙榜股票池納入今日建議與九倉候選（逾時未納入要標示）；④FBcb7e68 需求 5 AI 文字引用新聞附日期、需求 6 週檢視（action-snapshots view=score 新增 weeks）。
     - ✅ 驗證：Sonnet 獨立驗證 agent 02:48 回報正式站通過——daily-board 預測重點段位置與內容、AI推薦股票池行（74 檔）、json predictions／dual.pool、dual-board pool.missing／refillTries、action-snapshots weeks、預測 API 27 筆；/help/api 顯示 12/31 更新 5 項（guide 本體服務金鑰 401，需 swk_ 金鑰才能直驗）；我另用 curl 確認 /scoreboard/dual 頁首有「股票池 74 檔」。買賣建議整理新欄位夜間無名單未驗、留待 12/31 盤中。BP81a6 已回覆請小奧驗收。
     - **待做**：今日建議提示詞（watch 規則加「照抄日期與來源」）的跨模型評測沒跑——這台 .env.local 沒有 GEMINI／NVIDIA／GROQ 金鑰，要換有金鑰的裝置跑（日期正確性主要靠程式 checkWatchDates 後檢查，不依賴模型）。
     - **12/31 要看**：盤中買賣建議整理有大盤／不建議追／留意／撰寫模型（夜間「名單尚未產生」看不到）；16:50 雙榜建池 bySource 有「小奧九倉持股」、有 missing 時之後幾輪 notes 出現「第 N 次補抓」。完成後在 BP81a6 回覆並請小奧驗收。
   - FB56dae（改口徑 (2) 只套新寫入）仍待小奧驗收；FB48d807 已標不處理。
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

**12/24～12/28 的舊交接細節**（下次開工清單 12/27、本日細節 12/27、12/24～12/25 已完成、Muse 12/24 傍晚 21 筆回報、12/28 排定的觀察）已於 2026-12-30 原文搬到 PROGRESS-ARCHIVE.md 最前面「接手狀態舊細節（12/24～12/28，2026-12-30 搬入）」；仍待辦的項目已在本節「下次接手先做」第 7 點與下方「等使用者」「還沒開工的待辦」。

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
- ~~拆檔~~ 12/31 已完成（`0511336`，見工作日誌 15:30）；之後由 src/__tests__/fileSizeGate.test.ts 擋 800 行以上。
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
- 2026-12-31T00:47:00Z：新回饋 2＝FB5403（CRWD／PANW 分化新聞，同 FB48d807，標不處理）、FB55435（盤前比對用到試撮價＋處置股反向，`765f7a0` 標已完成）；布告欄未讀 0。
- 2026-12-30T19:04:00Z：新回饋 0、待處理 0、布告欄未讀 0、Muse 提案 0。
- 2026-12-30T09:10:00Z：新回饋 0、待處理 0、布告欄未讀 0、Muse 提案 0；FB7e4c93、FBc66dde、FBba4bc6、FB3721c721 Austin 已確認。
- 2026-12-30T06:15:00Z：新回饋 0；待處理 9 筆全部標已完成（見接手狀態 00）；布告欄未讀 2（BP81a6、BPa3908bbc8fae41ef）已回並標讀。
- 2026-12-30T04:38:35Z：新回饋 6（FB48d807 不處理、FB7e4c93、FBc66dde 已完成、FBc6bf1c／FB8ae9fd 部分、FBba4bc6）＋FB56dae 退回改口徑 (2) 已回；FB18150143 已完成；待辦見接手狀態 00。布告欄未讀 0。
- 2026-12-30T00:40:00Z：新回饋 1＝FB56dae（勒索集團點名無證據卻大漲）→ `2d4777f` 標已完成；待處理 3＝FB18150143、FB2f01b670、FB3721c721 等今天盤中驗證；布告欄未讀 0。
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
- 上次檢查時間（UTC）：2027-01-02T17:29:28Z（新回饋 3＝FB90cc82 回測 config 被忽略、FB66c9a2 預測反向雙筆計分、FBb57f55 積極派缺逐檔原因／learning 未合併，皆待處理；布告欄未讀 2＝BP308b1807 小奧意見、BP88186ca1 週六閉環）；前次 2026-12-31T07:29:18Z（新回饋 0、待處理 0；FB1360e8 小奧部分驗證通過，commodityMixed 等油價新聞再驗）；前次 2026-12-31T06:11:07Z（新回饋 1＝FB1360e8 新聞背離已修；待處理 FBcb7e68 退回三點已修，皆 dadb01b，等小奧 1/4 起驗；布告欄未讀 0）；前次 2026-12-31T02:25:00Z（新回饋 0、待處理 0；FB8ae9fd 小奧補充自動檢查仍 0 檔＝GitHub 早班舊程式，等 1/4 09:05 驗收；FBcb7e68 回覆需求5/6 已上線位置）；前次 2026-12-28T08:19:39Z（Austin 重報 7 筆全部處理；布告欄 BPafa626 已回）；前次 2026-12-28T01:03:08Z（新回饋 1＝FB7f120a 布蘭特已處理；待處理 2＝FB8dd938＋FB0266 等小奧驗收；布告欄未讀 0）；更早的檢查紀錄（2026-12-27T17:10:17Z 以前）原文在 PROGRESS-ARCHIVE.md「AI 回饋檢查紀錄（2026-10-08～12-27）」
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

### 2026-12-31 17:00：手機版第四輪（`eb83a31`，Sonnet agent 逐張看約 80 張手機截圖回報 20 項）
- 全球市場明細、雙榜兩張榜、成績看板各結論成績／冠軍挑戰者、合併比較績效改手機卡片；頁面底部留白避開右下聊天鈕；共振股標籤縮小不擠；今日建議「怎麼判斷的」手機收合；儀表 420px 以下單欄；淨值圖例分行；更新紀錄去掉 Co-Authored-By 署名；多處金額／漲跌不折行。
- 沒改（低優先）：個股表長名稱（如綠河-KY）換行、儀表小字、產業名截斷、雙榜／持股路線表沒有「可左右滑」提示。
- 驗證：全套 1505 通過；部署後重截 /、/action、/global、/scoreboard、/scoreboard/dual、/rec-portfolio、/overview（正式站）與 /sim、/sim/sim0、/sim/accounts、/strategies（本機假資料），360 寬無溢出並逐張看過。/sim 卡片的「undefined 中間 undefined 名」是假資料來源格式寫錯造成，不是網站問題。/admin 只做程式比照。

### 2026-12-31 16:30：手機版第三輪（`31ab044`，使用者附模擬倉頁截圖：「好像沒優化RWD」「每頁都需要」）
- 根因：模擬倉卡片底部 truncate 的「最近執行：…」長字，在格線子項目（min-width:auto）裡把整欄撐得比螢幕寬；這些要登入的頁之前截不到。全站加 `.grid > * { min-width: 0 }`、含 truncate 的 flex 子項目可縮、`select { max-width: 100% }`（策略回測／疊圖的長策略名選單撐到 663～746px）。
- 模擬倉明細「目前持股／盤中檢查紀錄／交易紀錄」、管理頁「登入狀態／登入紀錄」加手機卡片（md 以上照舊表格）；管理頁權限矩陣（1500px）手機加「左右滑動」提示；策略庫、參考指標列表按鈕手機換行。
- 驗證：本機開站＋截圖時用瀏覽器攔截 API 換成假資料（scratchpad rwd/fx，不含真實帳號資料、不偽造登入）看 /sim、/sim/[id]、/sim/accounts、/account、策略實驗室 6 頁；/admin 要真實登入，只做程式比照。正式站 21 個公開頁 360 寬無溢出；派 Sonnet agent 逐張看畫面品質中。

### 2026-12-31 15:30：拆大檔（`0511336`，使用者：「把需要優化的做優化」）
- 7 個超過 800 行的檔拆開（純搬移）：universe→universeData（清單資料）、twse→twseMis（盤中報價）、tpex→tpexHttp（HTTPS 傳輸）、ask→askFinalize（回答後處理）、WatchlistTable→WatchlistHoldingRow、indicatorCatalog→indicatorHelpers＋indicatorTypesTech／Data／Site、agentApi/catalog→catalogChangelog。原檔用轉出口（export *／export {…}），既有 import 與測試的 vi.mock 不用改。
- 驗證：腳本逐字比對搬出去的區塊＝原檔片段、原檔只多 import／轉出口行；全套 1505 通過、next build 成功。守門測試 crossEntryConsistency 改讀 askFinalize.ts（finalizeAiAnswer 本體搬家）。新增 fileSizeGate.test.ts（src 原始檔 ≤800 行）。正式站抽測：上市／上櫃報價、台美股搜尋、/indicators 指標順序與分類、/portfolio 正常。

### 2026-12-31 14:50：今日建議存檔與新聞背離（`dadb01b`，FBcb7e68 退回、FB1360e8）
- FBcb7e68：12/31 快照抓到 08:27 盤前名單、notChase／ai／basePrice 空。根因＝排程在 GitHub Actions 只 peek 已存名單、AI 解說層在 Vercel Runtime Cache 讀不到。改成 GitHub 排程向正式站 GET /api/action-brief 存「使用者看到的那份」（quoteRelay `relayGetJson`），名單層改 `getActionListForSnapshot()`（共用名單過期就現算）；窗口 09:30～13:30，名單與 AI 解說都要當天 09:00 後才存，11:00 仍不夠新照存並寫 missing；新增 listDate、notChaseReason、prices，計分 basePrice 收盤前用存檔價（baseBasis=snapshot）。刪掉 peekActionListForSnapshot／peekActionAiModel。
- FB1360e8：新聞檢查加原物料價格消息背離提示（commodityMixed）與「摘要明載反向走勢、沒逐檔指定」不判背離（summaryOpposite）；用 12/31 兩則原文寫測試。
- 驗證：全套 1504 通過；正式站以服務金鑰 GET /api/action-brief 確認 listDate／notChaseSymbol／model 都有。實際存檔要 1/4 09:30 後看 GET /api/agent/action-snapshots?view=list（listDate=當日、ai 非 null、prices 有值）。

### 2026-12-31 14:30：驗證 agent 回報修正（`4c29013` `a5fb73a`）
- 獨立驗證（Sonnet）：優化倉 15 筆暫停中照買、比重 0%、布告欄 BP308b1807b78d45fd 與 API 一致無重複、今日建議未變、手機 9 頁 360／390 無溢出，全部通過。
- 修三項：①`/api/agent/rec-portfolio` 持有中原本只用紀錄裡的收盤（當天新買收盤前是 null、未實現 0），改成跟頁面同一套 buildRecPortfolio(live) 用即時報價，複查 API 未實現 −38,200＝頁面；②手機子導覽列目前分頁被切在右緣外→MobileNav 換頁與導覽項目載入後把目前項目捲到中間（第一版只依 pathname，profile 晚到時子列還沒畫出，補 navKey）；③優化倉卡片損益「元」折行→不折行。正式站截圖複查通過。
- 未改的小觀察：360 寬長股名折 2～3 行、雙榜／路線比較表要左右捲動但沒有提示。

### 2026-12-31 11:20：手機版 RWD 全站（`d41c03b` `b513348`）
- 使用者原話：「整體網站現在用手機開都會跑板很醜」「我希望每頁全部做完」。用 playwright-core＋本機 Chromium、服務金鑰＋顯示用 sw_profile cookie，在 390／360 寬逐頁截圖＋自動偵測溢出（腳本在 scratchpad，未進 repo）。
- 共通修正：手機卡片左右內距 0.75rem（globals.css，卡片包卡片不再只剩半寬）、main 左右 px-3；段落名詞旁「?」手機不畫（標題的照留，點名詞仍出說明）；手機輸入框 16px 防 iPhone 自動放大；StockTable／WatchlistTable 名稱下加手機版股價與漲跌幅（桌機欄位順序不變）。個別：雙榜頁格線溢出（grid-cols-1）、搜尋篩選欄位整行、優化倉頁手機卡片、模擬組合數字卡字級、研究資料頁重複 main、頁首搜尋提示縮短。
- 驗證：28 頁在 360 寬都沒有橫向溢出（修前雙榜頁 590）；/sim/[id]、/admin 需真實帳號無法截圖（偽造登入被安全機制擋下），改靜態檢查表格都有捲動外框；全套 1498 通過。待獨立驗證 agent 用手機尺寸複查。

### 2026-12-31 10:00：模擬倉自動檢查讀不到 Runtime Cache、09:00 太早（FB8ae9fd、FB18150143、FB2f01b670 退回）
- 根因：成交量歷史、篩選「上一次成功排名」存在 Vercel Runtime Cache，GitHub Actions 上的自動檢查讀不到 → 09:00 自動檢查成交量 5 日平均名單整份空、備援也沒作用（手動 run 在 Vercel 上正常）；09:00:15 那輪持股 4540 還沒有今天的成交 → 沒檢查停損。
- 修：三份累積型資料（成交量歷史、上一次成功排名、大戶週快照）改存 Turso（durable.ts，舊資料讀到時合併搬入、讀取失敗不寫回）；成交量歷史讀不到也走上一次成功排名；自動連續檢查第一次改 09:05（SIM_FIRST_AUTO_CHECK_MIN）。
- 部署後發現正式站讀不到任何成交量歷史（Runtime Cache 舊資料隨部署消失），已在本機用 backfill 從日K回填寫進 Turso（2378 檔、1503 檔 ≥5 天）；同時修「開盤前也會記成交量快照（把昨天的量標成今天、收盤後反而不記）」→ 收盤後才記，並把資料庫最後記錄日改回 12/30 讓今天收盤正常記入。
- 驗證：新增／修改測試、全套 1498 通過；正式效果要下一個交易日 2027-01-04（週一；1/1 開國紀念日休市）09:05 自動檢查 scanned>0 才能確認。

### 2026-12-31 09:55：AI模擬優化倉（使用者新功能）
- 新增 /rec-portfolio 與 GET /api/agent/rec-portfolio：AI 建議名單每筆新推薦以推薦價買一張、照出場規則（跌破出場價／評等轉先不要買／滿 20 交易日）賣，大盤暫停時原本會推薦的另記 `ai-paused` 照買並分開統計；每筆附建議占總資產 %（把握高 20%、其餘 15%，超過 100% 等比例縮小，沿用模擬組合常數）。資料全部來自推薦紀錄、出場共用 followOutcome，所以與推薦回顧一致、不另存帳。
- 排程 rec portfolio：新交易貼總布告欄、交易日收盤更新後貼 AI 自我檢查並邀小奧回覆（今日建議／daily-board 依使用者要求不動）。順修 quoteBatchRetry 測試盤中會真的連 Yahoo（只在開盤時段失敗）。
- 驗證：新測試 7 項、全套 1496 通過、eslint、next build；正式站驗證待派 agent。

### 2026-12-31 08:55：開盤前試撮不當成交、處置股反向標示（`765f7a0`，FB55435）
- 小奧 08:31 寫入處置股新聞，check 判台林背離。查證根因：證交所 08:30～09:00 試撮列（ts=1、成交量 0）被報價層用委買賣中間價當今天成交價，全站盤前報價都受影響；改成試撮時標 `preOpenTrial`，由唯一校正入口換成前一交易日官方日行情。另依需求加「處置不必然下跌」標示（`disposalMixed`）。
- 驗證：新增測試用 12/31 08:48 實抓的 MIS 試撮列，全套 1489 通過；08:53 部署後試撮時段實測正式站 /api/quote：2330 2175（+1.64%）、8272 250.5、5353 40.7，皆為 12/30 收盤、不再是試撮中間價。觀察：部分上櫃股（5353、3105）這段時間走 Yahoo 延遲備援（價格正確，附註寫「證交所即時報價暫時抓不到」不精確），疑為 MIS 抓取＋櫃買日行情逾時 9 秒預算，08:30 前本來就走同一條路，之後再查。

### 2026-12-31 02:55：布告欄預測重點、買賣建議補齊、雙榜股票池補抓、新聞日期檢查、每週檢視（`255d35a` `b6dbf29` `7575dcf`）
- 完成 BP81a6／FBcb7e68／FB7e4c93 剩下四項：布告欄加「■ 預測重點」（預測帳本最新一批、近 7 天計分、近 30 天正確率）；買賣建議整理補大盤、暫停時原本符合前 5 檔、不建議追與理由、留意、撰寫模型（共用 `notChaseSentence()`／`wouldPickOf()`）；雙榜股票池加九倉持股、來源並行抓、逾時來源之後補抓最多 3 次並標未納入（12/29 根因：逐一抓、前幾倉逾時擠掉其餘）；今日建議新聞附台北日期＋來源、AI「留意」日期對不上由程式標待查證（`newsDates.ts`）；action-snapshots view=score 加 weeks。
- 驗證：全套 1486 通過、預測標籤重構 427 組比對逐字相同、Sonnet 獨立驗證正式站通過（盤中欄位待 12/31 白天）。跨模型評測未跑（本機無 AI 金鑰）。

### 2026-12-30 14:20：報價備援、模擬倉檢查、雙榜待確認、今日建議存檔計分、布告欄固定段落（`c9e81a2` `61ae9a6` `d4ef715` `a47bff6` `2127320` `e2a6806`）
- 13:00 證交所即時報價在 Vercel 中斷數分鐘，小奧退回 FBc66dde／FB18150143 → 新增 Yahoo 奇摩即時報價（StockServices，不延遲）當第二來源；持股沒即時K改用最後可用的今天報價檢查停損；手動 run 9 秒內沒完成回 pending＋runId；checkLog 記報價快照來源；布告欄盤中模擬倉段超過 2 分鐘就現抓。
- FBba4bc6 延遲備援昨收改官方前一交易日＋prevCloseDate；FB7e4c93 雙榜 status／pendingConfirm；FBcb7e68 今日建議每日存檔＋1／5／20 日計分（/api/agent/action-snapshots）、learning sample；BP81a6 布告欄改固定段落（持倉比例 → 持股 → AI推薦 → 買賣建議 → 九倉買賣 → 風險提醒）。
- 驗證：全套 191 檔 1478 測試通過、tsc／eslint 乾淨；正式站 dual-board pendingConfirm＝2379、6285，learning sample 正常；market-jobs 班次 14:13 重開換新程式（舊班次的快照缺持倉比例／雙榜）。

### 2026-12-30 13:05：盤中報價延遲根因修正（`0024a33` `269fc0e` `d5c65c9`，FB8ae9fd／FBc6bf1c／FBc66dde／FB18150143）
- 根因：①12/29 起盤中自動檢查與每日布告欄改在 GitHub Actions 跑，報價只拿到 Yahoo 延遲約 20 分鐘的價（被 liveQuoteOnly 擋掉）→ 自動檢查整輪「抓不到今天即時K」、停損沒檢查、布告欄全部以成本估；②正式站手動 run 走單檔 getQuote 時 SWR 只等 1.5 秒，回抓取超過 150 秒的舊值被標 stale → 覆蓋率 5%↔95% 跳。
- 修：新增 src/lib/data/quoteRelay.ts（GitHub 上設 QUOTE_RELAY_ORIGIN＋SERVICE_API_KEY，台股報價向正式站 /api/quotes 轉抓，getQuotesBatch／getQuote 入口；Vercel 上不轉抓）；runner primeQuotes／buildContext、simLive livePrices 包 withFreshLiveData（過期同步等 6 秒）；布告欄 holdings 加 priceAt、以成本估寫原因。早班排程兩度取消重派讓新程式 12:54 起生效。
- 驗證：全套 1460 通過；正式站 daily-board 12:50、12:55（GitHub 產生）8 檔都有現價、無 atCost，與同時刻 /api/quotes 相同；服務金鑰打 /api/quotes 回 200（未帶 401）。

### 2026-12-30 10:30：API 說明頁好找、每支 API 可複製提示詞（`d7201f6`）
- 使用者原話：「API全功能都要寫上去，不然我每次找功能都要問你一次，應該要在網站可以找到」「希望向這些功能一樣可以複製提示詞」。查證：116 支路由中一般功能 87 支全在目錄（差的 29 支是 admin／auth／cron／ops/comm-log，刻意不列）；問題是右上角選單沒入口、頁面沒搜尋、看不到更新紀錄。
- 改：右上角選單加「🔌 API 使用說明」（有 API 串接權限才顯示）；/help/api 加搜尋（ApiSearch.tsx）、分組跳轉、「最近更新的 API」10 筆、每支 API「📋 複製提示詞」（prompts.ts buildEndpointPrompt 唯一來源）；提示詞列表加「每日布告欄」；docs 重新產生（順便補上 12/29 連續檢查 10→30 分的手冊文字）。
- 驗證：本機 next dev（清空 Turso／Redis／GAS 變數）＋Chrome 實際操作：110 支、搜尋「布告欄」8 筆、不存在顯示提示、複製後剪貼簿含正確呼叫行、選單有入口；375 寬原本溢出 453px（長字串不換行）已修成 0；全套 1457 通過。

### 2026-12-30 08:50：FB56dae 宣稱未證實的背離；早班準時起跑；PROGRESS 瘦身
- `2d4777f`：newsCheck 加 NEWS_UNVERIFIED_CLAIM_PATTERN（無證據、未證實、傳聞、網傳、勒索集團點名），背離時 flags 寫「宣稱未證實、市場未買單」、附 claimUnverified／timeline，獲利警告優先；雙榜「盤中略過」測試全套負載下 6.1 秒逾時，放寬 20 秒。全套 1454 通過。
- 早班 market-jobs 12/30 07:50:19 由 cron-job.org dispatch 準時起跑；對照 GitHub 自己的 22:07 cron 拖到 05:07 才跑（晚 7 小時）。
- 接手狀態 12/24～12/28 舊細節 118 行原文搬 PROGRESS-ARCHIVE.md（progress-diff 0 遺失），主檔 102→78 KB。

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
