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

```
src/
├─ app/                              Next.js App Router 頁面與 API
│  ├─ page.tsx                       首頁：大盤指數、AI 每日快報、焦點排行、我的關注清單
│  ├─ layout.tsx                     全站 layout；deferred 深色模式偵測 inline script（避免 FOUC）
│  ├─ not-found.tsx                  404 頁
│  ├─ robots.ts / sitemap.ts         SEO：/robots.txt、/sitemap.xml
│  ├─ globals.css                    全站設計 token（CSS 變數）：淺色/深色配色、紅漲綠跌色票
│  ├─ stock/[symbol]/page.tsx        個股頁：報價 + K線 + 技術訊號 + 基本面 + AI問答 + 關注按鈕
│  ├─ search/page.tsx                搜尋/篩選頁（外殼，實際邏輯在 components/SearchClient.tsx）
│  ├─ highlights/page.tsx            每日焦點榜單：漲幅/跌幅/成交量榜 + 技術訊號共振股
│  ├─ news/page.tsx                  重大新聞頁：AI 置頂大消息 + 無限捲動瀏覽近期所有新聞
│  ├─ action/page.tsx                今日建議頁：給沒有股市背景的人看的白話「今天該怎麼做」
│  └─ api/
│     ├─ quote/[symbol]/route.ts     GET 單檔即時報價
│     ├─ chart/[symbol]/route.ts     GET 歷史 K 線（range: 1m/3m/6m/1y）
│     ├─ search/route.ts             GET 篩選/排序股票清單（市場、產業、價格區間、漲跌幅）
│     ├─ sectors/route.ts            GET 指定市場的產業分類選單
│     ├─ indices/route.ts            GET 大盤指數
│     ├─ ask/route.ts                POST AI 問答（支援多輪對話歷史）
│     ├─ daily-brief/route.ts        GET 每日快報，給首頁 DailyBriefCard client-side fetch用，
│     │                              支援 ?refresh=1 強制略過快取重算
│     ├─ news-feed/route.ts          GET 重大新聞分頁用，支援 ?offset=&limit= 分頁、
│     │                              ?refresh=1 強制重算，第一頁才會帶 pinned 陣列
│     ├─ action-brief/route.ts       GET 今日建議，架構同 daily-brief（?refresh=1、
│     │                              client-side fetch）
│     ├─ watchlist/route.ts          GET/PUT 登入後自選股跨裝置同步
│     ├─ auth/[...nextauth]/route.ts NextAuth（Google 登入）
│     ├─ cron/daily-brief/route.ts   Vercel Cron 排程觸發：預先生成當天 AI 快報
│     ├─ cron/warm-cache/route.ts    背景預熱：由 .github/workflows/warm-cache.yml 每 5 分鐘
│     │                              呼叫一次，預先算好 search/highlights/momentum/indices，
│     │                              讓真正訪客幾乎都吃到現成資料
│     └─ momentum/route.ts           GET 技術訊號共振股（給 highlights 頁的 client-side fetch用）
│
├─ components/                       UI 元件（React, 'use client' 除非明確是 server component）
│  ├─ StockChart.tsx                 K 線圖 + 成交量（lightweight-charts），會讀 CSS 變數換色
│  ├─ ChatWidget.tsx                 右下角 AI 問答浮動視窗，多輪對話
│  ├─ AskAboutButton.tsx             個股頁「問AI關於這檔股票」按鈕，會設定聊天視窗的 grounded symbol
│  ├─ MarketTabs.tsx                 台股/美股分頁切換共用元件（全站涉及雙市場的地方都用它，不並排）
│  ├─ StockTable.tsx                 股票清單表格（排行/搜尋結果共用）
│  ├─ MomentumTable.tsx              技術訊號共振股清單
│  ├─ SearchClient.tsx               搜尋頁的篩選邏輯（產業多選、價格區間、debounce）
│  ├─ SignalTags.tsx                 個股頁技術訊號標籤（爆量/創新高低/均線/連漲跌）
│  ├─ FundamentalsCard.tsx           基本面卡片（本益比/股價淨值比/殖利率/市值）
│  ├─ ChipsRatioSummary.tsx          個股頁報價正下方「籌碼比例」摘要（融資使用率/外資持股/大戶持股＋升降），僅台股，Suspense串流
│  ├─ ChipsCard.tsx                  籌碼面卡片（三大法人買賣超/融資融券）+ 近期重大訊息公告，
│  │                                 僅台股頁面渲染（`quote.market === "TW"` 才顯示），美股
│  │                                 沒有對應的公開資料源
│  ├─ LiveQuoteHeader.tsx            個股頁報價 header，盤中每 20 秒自動刷新
│  ├─ LiveIndices.tsx / IndexCard.tsx 首頁大盤指數卡片，同樣有自動刷新
│  ├─ MarketStatusBadge.tsx          「盤中／已收盤」狀態徽章
│  ├─ DailyBriefCard.tsx             首頁 AI 每日快報卡片，client component 掛載後才 fetch
│  │                                 （避免冷快取當天拖慢首頁），預設收合 220px + 「展開全文」，
│  │                                 不依賴 AI 每次都乖乖控制在系統提示詞要求的字數範圍內
│  ├─ NewsFeedList.tsx               重大新聞頁清單：AI 置頂大消息區塊 + 無限捲動主清單，
│  │                                 IntersectionObserver 觸發載入下一頁
│  ├─ WatchlistButton.tsx            加入/移除關注清單的星號按鈕
│  ├─ WatchlistSection.tsx           首頁「我的關注」清單區塊（排序、匯出 CSV）
│  ├─ WatchlistTable.tsx             關注清單表格（取代 StockTable）：可編輯持有股數/平均成本，
│  │                                 即時算損益，寫入用 useSyncExternalStore 要注意快照函式不能
│  │                                 用 .filter()/.map()（見下方工作日誌無限迴圈那次教訓）
│  ├─ WatchlistSync.tsx              登入後把本機 localStorage 清單與雲端清單合併同步
│  ├─ PriceAlertForm.tsx             個股頁「到價提醒」表單：設定/列出/刪除該股的到價提醒
│  ├─ PriceAlertWatcher.tsx          掛在全站 layout，每 30 秒檢查所有未觸發的到價提醒，
│  │                                 觸發時右下角跳提醒（目前只有網頁內顯示，還沒接 LINE 通知）
│  ├─ MarkdownLite.tsx               輕量 Markdown 渲染（粗體/條列），給 AI 回覆/每日快報用，
│  │                                 不是完整解析器，只處理 AI 實際會用到的語法
│  ├─ ThemeToggle.tsx                深色模式手動切換開關，寫 data-theme + localStorage
│  ├─ SiteHeader.tsx                 全站頂部導覽列（含 ThemeToggle、AuthButton）
│  ├─ AuthButton.tsx                 Google 登入/登出按鈕
│  └─ AuthProvider.tsx               NextAuth SessionProvider 包裝
│
└─ lib/
   ├─ data/                          資料層——所有股票資料的唯一進出口
   │  ├─ index.ts                    **2026-09-21 拆分後只剩47行**：純barrel，只做
   │  │                              re-export，對外的匯出項目（getQuote/getChart/getIndices/
   │  │                              searchStocks/getFundamentals/getEarnings/
   │  │                              getMultiSignalStocks/detectMarket/normalizeSymbol…）逐項
   │  │                              完全不變、呼叫端不用改任何 import。實際邏輯搬到下面幾個
   │  │                              新檔案：
   │  │  ├─ symbols.ts                detectMarket/normalizeSymbol/universeFor/resolveTwExchange
   │  │  ├─ quote.ts                  getQuote/getMarketDepth，報價TTL邏輯
   │  │  ├─ chart.ts                  getChart，分時圖
   │  │  ├─ marketIndices.ts          getIndices/getTaifexNightFutures（大盤指數、台指期夜盤）
   │  │  ├─ twMergedMaps.ts           mergeTwMaps（合併TWSE+TPEx兩份Map的共用邏輯）
   │  │  ├─ companyData.ts            getFundamentals/getEarnings/getChips/getMaterialAnnouncements
   │  │  ├─ marketQuoteMap.ts         全市場批次報價快取（給排行榜/篩選頁用）
   │  │  ├─ search.ts                 SearchFilters/searchStocks
   │  │  ├─ degradedCache.ts          cachedListWithDegradedEmptyTtl/cachedWithDegradedNullTtl
   │  │  │                            （失敗結果只給短命TTL，不讓一次上游失敗污染全站到正常
   │  │  │                            TTL滿——2026-09-21修`/api/indices`漏抓TAIEX時新增的
   │  │  │                            單值版本，陣列版本更早就有）
   │  │  ├─ momentum.ts               getMultiSignalStocks（技術訊號共振股）
   │  │  ├─ techScreen.ts             getTechnicalScreen（多重技術指標篩選，全市場逐檔算）
   │  │  ├─ volumeSurge.ts            getVolumeSurgeStocks（價漲量增+連漲天數）
   │  │  ├─ valueScreen.ts            getValueScreen（全市場本益比/殖利率/股價淨值比排行）
   │  │  ├─ chipsRanking.ts           getChipsRanking（三大法人/外資/投信買賣超排行）
   │  │  ├─ chipsRatios.ts            getChipsRatios（融資使用率/外資持股比例/大戶持股比例＋前一期）
   │  │  ├─ foreignHoldings.ts        外資持股（TWSE MI_QFIIS／TPEx qfii，可查指定日算日增減）
   │  │  ├─ majorHolders.ts           集保股權分散表第15級大戶（週資料；週快照＋官網個股查詢補上一週）
   │  │  └─ volumeBackfill.ts         成交量歷史一次性回填（見volumeHistory.ts）
   │  │                              全部「抓不到資料就回 null，絕不產生假資料」的原則不變
   │  ├─ twse.ts                     台股（上市）資料抓取：TWSE 即時報價/K線/OpenAPI 基本面(含P/B)/月營收/
   │  │                              季報EPS/三大法人買賣超(legacy T86)/融資融券(MI_MARGN)/
   │  │                              每日重大訊息(t187ap04_L，注意「主旨 」欄位名尾端有個空格)；
   │  │                              也 export `TW_INDUSTRY_NAMES`（產業代碼→名稱表）給 tpex.ts 共用
   │  ├─ tpex.ts                     **2026-09-14 新增**：台股（上櫃 TPEx）資料抓取，架構與涵蓋範圍
   │  │                              完全比照 twse.ts（報價/K線/基本面/月營收/季報EPS/三大法人/
   │  │                              融資融券/重大訊息/公司清單），見下方工作日誌詳細說明欄位差異
   │  │                              與 TPEx 端點自身的不穩定性（大檔案偶爾回傳中斷，已加重試）。
   │  ├─ emerging.ts                 **2026-09-20 新增**：台股（興櫃 Emerging）資料抓取——報價來自
   │  │                              櫃買中心自己的興櫃即時報價站 mis.tpex.org.tw 的
   │  │                              Quote.asmx/GETQ20（單檔）/GETQ30（全市場一次），公司清單/月營收/
   │  │                              季報EPS 走 openapi，K線走 Yahoo `.TWO`。**興櫃沒有開盤價/收盤價**
   │  │                              （議價交易），漲跌基準是「前日均價」，也沒有漲跌幅限制——檔案
   │  │                              開頭有完整說明，改這個檔案前務必先讀。興櫃刻意不進排行榜/
   │  │                              篩選頁的批次清單（見 universe.ts 的 capUniverse）。
   │  ├─ taifex.ts                   **2026-09-14 新增**：台指期（TX，大台指）夜盤近月合約報價，
   │  │                              資料源是 TAIFEX 官方免費看盤網站 mis.taifex.com.tw/futures/
   │  │                              自己的 getQuoteList API（不需登入/金鑰），見檔案開頭完整研究
   │  │                              記錄跟下方工作日誌；export `describeTaifexNightFutures()`
   │  │                              給 AI 問答/快報組 grounding 文字共用
   │  │                              興櫃不在這個檔案的範圍內，改看上面的 emerging.ts。
   │  ├─ us.ts                       美股資料抓取：Yahoo Finance 報價/K線/基本面(含P/B)/季度財報（皆需 crumb+cookie 認證）
   │  ├─ news.ts                     新聞資料：Google 新聞 RSS 搜尋（zh-TW + en-US 雙版面，美股
   │  │                              相關查詢會混合中英文來源），給 AI 問答「資訊面」用；
   │  │                              也有 fetchNewsFeedPool()（重大新聞頁用，12 個主題關鍵字
   │  │                              合併去重排序）跟 link/來源標籤解析（見下方工作日誌）
   │  ├─ articleExtract.ts           **2026-09-14 新增**：把 news.ts 給的 Google 新聞 RSS 連結
   │  │                              （本身是 Google 導轉頁、不是真正出版商網址）解回真正的
   │  │                              文章網址並擷取內文全文，給 newsfeed.ts 的一般新聞摘要用
   │  │                              （見下方工作日誌「新聞摘要改抓全文」，含真實擷取成功率）
   │  ├─ universe.ts                 股票清單：台股動態抓 TWSE 官方上市清單＋TPEx 官方上櫃清單
   │  │                              ＋興櫃官方清單並合併（`UniverseEntry.exchange` 內部欄位標記
   │  │                              "TWSE"/"TPEx"/"Emerging"，只用於路由到正確的資料源，不影響
   │  │                              對外的 Market="TW"/"US" 型別；**興櫃只進完整清單、不進
   │  │                              capUniverse 那份批次抓報價的清單**，見該函式註解），
   │  │                              各自分開設批次查報價用的清單上限（**2026-09-15調高後**
   │  │                              TWSE 1200／TPEx 900，見下方工作日誌），美股約 171 檔
   │  │                              精選跨產業大型股種子清單（US_UNIVERSE，`universe.ts`）
   │  ├─ cache.ts                    共用 TTL 快取：cached()/cachedMap()/peekCached()/writeCached()，
   │  │                              Redis 優先、記憶體備援、single-flight 去重複、null 值也會被
   │  │                              正確快取（見工作日誌，這層踩過最多坑）
   │  ├─ volumeHistory.ts            **2026-09-14 新增**：searchStocks()「價量關係」推論（價漲/
   │  │                              跌量增，見下方工作日誌）的成交量歷史記錄+均量計算，piggyback
   │  │                              在既有批次報價快取上、零額外上游請求，收盤後才記錄避免污染
   │  │                              歷史，見檔案內註解跟工作日誌完整說明
   │  ├─ kv.ts                       Redis 連線設定（Vercel KV / Upstash）——**2026-09-11 起正式站
   │  │                              已經設定好並連接（Upstash 免費方案），不再是「選用但沒開」
   │  │                              的狀態；程式碼邏輯仍然保留「沒設定就退回記憶體快取」的容錯，
   │  │                              本機開發沒設這兩個環境變數一樣能跑，只是不會有跨伺服器共用
   │  └─ types.ts                    Market / Quote / Chart 等共用型別，含 SearchItem.volumeTrend/
   │                                 volumeRatio（**2026-09-14 新增**，價量關係推論，非真實買賣單資料）
   │
   ├─ ai/                            AI 問答與每日快報
   │  ├─ providerAdapters.ts / openaiCompat.ts / providerHealth.ts / zhTwNormalize.ts(+zhTwCharMap.ts)
   │  │                              各供應商轉接（Gemini/NVIDIA/Groq/Claude）、OpenAI相容呼叫、
   │  │                              熔斷器、輸出繁中把關（簡體/日文新字體一對一轉繁、成段假名判不合格）
   │  ├─ provider.ts                 共用的 Gemini→NVIDIA→Groq→Claude 備援編排（callAiProviders），
   │  │                              處理對話歷史裁切、開頭必須是 user、合併連續同角色 turn
   │  ├─ ask.ts                      **2026-09-22 再次拆分後約120行**：/api/ask 的主要進入點，
   │  │                              組grounding、組出`system`陣列、呼叫callAiProviders，其餘
   │  │                              職責搬到下面幾個新檔案（public API/呼叫端完全不用改）：
   │  │  ├─ askSystemPrompt.ts        **2026-09-22新增**：系統提示詞裡每一條規則各自獨立成一個
   │  │  │                            具名常數（RULE_NO_FABRICATE、RULE_HOLDINGS_LIGHT…），要改
   │  │  │                            哪條AI行為直接grep常數名稱定位，不用在整段密集中文裡
   │  │  │                            找對地方；ask.ts只是把這些常數依序組回`system`陣列
   │  │  ├─ askTypes.ts               對外型別 AskResult／HoldingInput
   │  │  ├─ symbolResolve.ts          從問句解析股票代號/公司名（guessSymbolsFromText）
   │  │  ├─ intent.ts                 全部意圖判斷正則與函式（是不是在問排行榜/技術指標篩選/
   │  │  │                            追問上文股票…）
   │  │  ├─ grounding/stock.ts        單一個股資料組裝（buildStockGrounding）
   │  │  ├─ grounding/movers.ts       排行榜/焦點資料組裝（buildMoversGrounding）
   │  │  ├─ grounding/techScreen.ts   多重技術指標篩選資料組裝
   │  │  ├─ grounding/holdings.ts     關注清單/持股資料組裝（含深度分析版本）
   │  │  ├─ grounding/theme.ts        主題概念股資料組裝
   │  │  ├─ grounding/indicators.ts   技術指標狀態→中文字串（跨上面幾個 grounding 檔共用）
   │  │  └─ askFallback.ts            AI 掛掉時的退路組字＋內部標記過濾（sanitizeLeakedMarkers）
   │  ├─ brief.ts                    每日 AI 快報生成邏輯，以台北時間日期當快取 key，4 段式
   │  │                              （大盤與台美連動/台股焦點/美股焦點/近期重點回顧）
   │  ├─ newsfeed.ts                 重大新聞頁邏輯：getNewsFeed() 抓 fetchNewsFeedPool() 的
   │  │                              新聞後，讓 AI 從最新 60 則裡挑出真正「可能影響大盤」等級
   │  │                              的消息當 pinned（回傳清單編號，不重寫標題，避免 AI 改寫
   │  │                              走樣；沒有夠格的消息就回傳空陣列，不硬湊）；一般項目的
   │  │                              summarizeItems()/summarizeBatch() **2026-09-14 起改抓
   │  │                              articleExtract.ts 擷取的文章全文來摘要**（原本只給標題，
   │  │                              摘要等於換句話重複標題，見下方工作日誌），擷取失敗才退回
   │  │                              原本的標題摘要，NewsFeedItem.summaryKind 標記兩者區別
   │  ├─ gemini.ts                   Gemini API 呼叫封裝（含自動探測可用模型名稱、
   │  │                              finishReason===MAX_TOKENS 截斷偵測）
   │  └─ types.ts                    ChatTurn 等共用型別
   │
   ├─ auth.ts                        NextAuth 設定（Google Provider）
   ├─ fineIndustry.ts                 細分產業排序/查詢邏輯（fineIndustryOf/sortByFineIndustry），
   │                                 純資料（300+組分類）拆到 fineIndustryGroups.ts，這裡只留邏輯
   ├─ fineIndustryGroups.ts           **2026-09-22新增**：細分產業分類表的純資料（FINE_INDUSTRY_
   │                                 GROUPS），跟fineIndustry.ts的邏輯分開，改排序/比對邏輯時
   │                                 不用把這一大串資料也讀進上下文
   ├─ watchlist.ts                   自選股清單邏輯（localStorage），含可選的 costBasis/shares
   │                                 持股成本欄位跟 updateHolding()
   ├─ watchlistStore.ts              登入後自選股的伺服器端 Redis 儲存
   ├─ priceAlerts.ts                 到價提醒的 localStorage CRUD，架構跟 watchlist.ts 一致
   ├─ signals.ts                     客觀技術訊號計算（不是預測，只描述當下數據狀態），含
   │                                 均線/爆量/創新高低/連漲跌，以及 RSI/MACD 黃金死亡交叉
   ├─ marketStatus.ts                判斷台股/美股目前是否為交易時段
   ├─ format.ts                      數字/價格格式化（含台股紅漲綠跌慣例）
   ├─ theme.ts                       深色模式相關輔助（讀 CSS 變數、fallback 色票）
   ├─ chatEvents.ts                  跨元件溝通用的事件（例如 AskAboutButton 通知 ChatWidget 换聚焦股票）
   └─ site.ts                        網站名稱/網址常數（SEO metadata 用）

├─ proxy.ts                          Next.js 16 的 proxy（原 middleware）：全站密碼保護閘門，
│                                     沒有 site_unlocked cookie 一律導去 /unlock，含 API 路由
└─ app/
   ├─ unlock/page.tsx + UnlockForm.tsx  密碼輸入頁
   └─ api/unlock/route.ts               驗證密碼、設定 cookie（預設密碼寫死在這個檔案）

根目錄:
├─ README.md          完整功能說明、環境變數設定、資料來源與限制、專案結構、設計慣例
├─ CLAUDE.md           使用者要求的品保流程規則（每次對話都要照做，見下方摘要）
├─ AGENTS.md            Next.js 版本提醒（這個版本跟訓練資料的 Next.js 可能有差異，寫程式前看 node_modules/next/dist/docs/）
├─ vercel.json          Vercel Cron 排程設定（每天觸發每日快報預生成，注意：這個一天一次的頻率
│                       不夠用來預熱 search/highlights，那個改用下面的 GitHub Actions）
├─ .github/workflows/warm-cache.yml  每 5 分鐘呼叫 /api/cron/warm-cache 預熱快取（見工作日誌）
└─ .env.example         需要的環境變數範例（AI API key、Redis、Google OAuth、SITE_PASSWORD，全部選用；
                        Redis 這幾個雖然程式碼邏輯上是選用，但正式站現在已經設定好了，見下方
                        「重要慣例與限制」）
```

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

## 接手狀態（CLAUDE.md 規則十；最後更新 2026-12-24 09:30 台北；10/7～10/16 舊內容已搬到 PROGRESS-ARCHIVE.md 最前面）

**下次開新對話先做（依序）：** ①跑 `py scripts/check-feedback.py <「AI 回饋檢查紀錄」的上次時間>`；②問使用者 Muse 第一階段做完沒：做完就用 `GET /api/agent/logs?kind=api`（服務金鑰）確認 Muse 有呼叫紀錄，再看 `/api/agent/news?channel=social` 的 corroboration、Muse 回報的 issue 格式；③使用者完成第二、三階段後手動跑 GitHub Actions 驗收。
**12/23 17:20 現況（main，沒有 agent 在跑）：** 今天全部提交並上線（最後 `22b2554`）。使用者決定（原話）：「此帳號交給他操作」→ **Austin（高割離席）帳號歸 Muse**，金鑰末 4 碼 NorD；「不用管用量，就一直跑，把資料跑完」。Muse 依使用者排程每天 08:30、11:00、13:00、15:00、17:00、21:00、24:00、05:00 執行（台美港日新聞＋原物料＋匯率），寫進 /api/agent/news 與 /api/agent/research。
- 硬性規定（使用者 12/23 原話）：「增加LOG紀錄妳們之間溝通，並且不能讓他知道妳會記錄LOG，所以提示詞不需要寫LOG」→ 溝通紀錄只在 /admin「🗂 溝通紀錄」與 /api/ops/comm-log（服務金鑰或管理員；金鑰一律 404／擋）；提示詞、API 目錄、手冊、更新紀錄都不可提（agentApiGuide.test.ts 會擋）。
- ✅ 12/23 18:33 法人資料補齊（樣本外 194／194、樣本內 198／198，快取 scratchpad\A\bt），重跑 recQuality both（`bdce497`）：**結論改變**——現行 C8（近端停損＋弱市最多 2 檔）三段組合模擬都輸 V5（弱市暫停新推薦）與 C9（近端停損＋弱市暫停）：樣本外 C8 −15.3%／−32.1% vs V5 +10.6%／−14.9% vs C9 +2.5%／−16.0%（0050 +39.5%）。詳見 docs/backtest/2026-12-rec-quality.md 第五節。✅ 使用者 12/23 選「都嘗試看看，看哪種勝率最高」→ 照建議操作勝率 A（V5 弱市暫停＋遠端出場）樣本內 44.9%、樣本外 44.4% 最高，已上線（`6296545` `0a5edc0`：WEAK_MARKET_LIST_LIMIT 2→0、ratingPriceFramework 出場價改回遠端、stock-rating v10、action-list v10、暫停時名單空的原因改寫）。全套 921 過；正式站 21:40 今日建議 picks 0、寫「本站暫停新的建議買進（原本 9 檔符合條件）」。⏳ 未驗：需登入的畫面（首頁 AI 建議清單分頁、個股頁出場價），出場價由單元測試保證等於價位框架原值。✅ CLAUDE.md「評等表現」已補名單層級基準（12/24；評等分類未變，評等基準不變）。⏳ 跨模型評測待補。
- 已指派 Muse 任務 FBb246e3…：讀 /api/agent/guide 新功能、驗證 7 筆已處理回報、排查小工具「連不上（網路或跨網域被擋）」——本站 CORS 已實測正常且那次請求沒進站，是 Muse 小工具環境擋連外。
- ⏳ 12/24 09:30 `py scripts/measure-latency.py --rounds 15`（確認隔天盤中不回前一晚報價；22b2554 另加「上一交易時段」下限）；12/24 08:30～09:00 看 Muse 複測今日建議／提醒檢查秒數（FB1712）。
**12/24 10:15 兩個 agent 已完成，獨立驗證 agent 派出中：** 使用者原話：「整體畫面需要優化，現在太制式化了我需要畫面多些動態可愛一些，還要增加主力動向功能，然後各種數據還有各數據的散戶指數、恐懼指數、大盤指數、比較指數、推薦度」「融資融卷使用率等」「功能也要新增操作讓API可以撈到新功能」「不要叫做股情雷達，重新命名AI投資雷達，然後需要生產操作說明」。使用者選：主力動向＝免費資料推估（法人＋集保大戶＋融資券；分點要付費不做）、風格＝糖果圓潤＋吉祥物、指標＝大盤總覽＋每檔個股。共用型別 `src/lib/indicators/types.ts`（`92c6e7e`）。
  - ✅ 資料 agent 完成（`2d44acb` `5c18132` `46e0180` `c2c7cd2` `17d6ae4`；catalogVersion e9a5aa6dad59；全套 966 過；正式站 market／2330／6488／AAPL 200；散戶多空比手算一致 11.69%）。未做：60MA 占比、新高低家數、融資維持率、台灣 VIX。原規格：src/lib/indicators/market.ts、stock.ts、/api/indicators/market、/api/indicators/stock/[symbol]、catalog＋changelog＋gen-docs、測試；patch 存 scratchpad\IND\。驗收：全套測試、本機實測 2330／6488／AAPL、正式站 API 200。
  - ✅ 畫面 agent 完成（`f4d7e6b` `3bf21ab` `3012a01`；964 過、build 過；截圖 scratchpad\UI\*-real.png，全部頁面無橫向捲軸）。未做：模擬倉里程碑撒花、個股卡翻轉、頁首吉祥物接資料。原規格：globals.css 糖果風、RadarMascot 吉祥物、CountUpNumber／GaugeDial／GaugeCard、首頁市場儀表板、個股儀表列；本機假帳號（AUTH_GAS_URL 設空字串）截圖 scratchpad\UI\；build 通過。
  - ✅ 改名 AI投資雷達（`a1a0235`；GAS 協定字串「StockRadar 帳號資料庫運作中」、User-Agent 刻意不改）。
  - ✅ 操作說明新增「📊 市場儀表板與個股儀表」章節（`8e23454`）。⏳ 獨立驗證 agent（Sonnet）驗正式站 API 與本機畫面；AI 參考資料接新指標要先跨模型評測（暫不做）。
  - ✅ 09:52～10:10 正式站證交所即時報價（MIS）大面積失敗（2330／2454／0050／6488 一律 503，疑似伺服器 IP 被限流，10:10 自行恢復）→ 新增 Yahoo 延遲備援（`e8a41ec`：priceNote 明講資料時間與約 20 分鐘延遲、delayedSource＝yahoo；模擬組合／模擬倉成交用 liveQuoteOnly 排除）。
  - ⏳ 資料 agent 發現的既有問題：getMarketHistory 12/23 三大法人合計 −32.0 億（外資 +103.9），證交所 BFI82U 現為 −49.49 億（外資 +104.37），疑似第一次抓到的未定稿數字被長效快取 `mkthist:bfi82u:20261223:v1` 存住（AI 參考資料也用這份）→ main 待查。
  - ✅ 12/24 09:30～09:40 盤中量測 15 輪（scratchpad\B\lat-1224.json）：「隔天盤中回前一晚報價」已消失（報價快取年齡最大 158.7 秒，修正前曾到 14 小時）；但中位數 39.1 秒、p90 113 秒（證交所本身落後中位 52 秒另計）——量測每輪間隔約 40 秒＞TTL 25 秒，每次都打到「過期先回舊值、背景重抓 1.5 秒」，等不到新值就回舊值。⏳ 可評估把單檔報價的 revalidateWaitMs 拉長（代價：使用者多等），先記錄不改。開頭 2 筆 503 發生在 e521b46 上線前。
  - ✅ 12/24 09:30 Muse 錯誤回報修正：換帳號後舊項目 403（`7e3e077`）、0050 MIS 逾時重試同交易所（`e521b46`）、快報試撮寫「收在昨收+0%」＋新增 09:10 重寫（`1816689`）。⏳ FB0266（09:04 首頁焦點排行空白、AI 模擬組合一直灰色載入）：09:35 已正常（漲跌榜 167 檔），模擬組合 API 冷啟動 8.3 秒、暖機後 3 秒；12/25 09:00～09:05 觀察開盤時漲跌榜與 /api/sim-portfolio 耗時，再決定是否改（疑似開盤 MIS 全市場表失敗）。
  - ⏳ 待儀表板 agent 完成後一起標完成的 Muse 回報：FBd10a8799（可愛畫面）、FBce481e17（指數儀表板）、FBcf827489（主力動向）、FB2b5fd7d7（大盤籌碼儀表板）、FB6ba71952（寬度＋恐懼貪婪）、FB171f1bf1（吉祥物播報）。資料 agent 回報：融資維持率、60MA／20 日新高低家數沒有免費不需大量請求的來源，不做。
  - ⏳ Muse 09:13 研究多站後的新功能建議（使用者董峻宏要求「參考別站補齊、目標正確且收益為正的判斷」，逐條、依 Muse 優先序）：①FBae83709e 事件行事曆（除權息、法說、財報／月營收期限）＋注意／處置股起訖標記於個股／建議／模擬倉、推薦處置股要警示；②FBb765c66f 類股輪動熱力圖 Treemap＋RRG 相對強度四象限；③FBd39e6308 三大法人買賣超雙榜＋連買天數、選股器加法人連買／大戶增減／融資變化／PE 殖利率百分位／月營收年增／相對強度、可存 preset；④FB1c68f117 伺服器端警示推播（價格／均線／RSI／法人連買／融資暴增／停損）＋本益比殖利率河流圖＋ETF 溢價>2% 警示；⑤FB6ca6454c 回測補交易成本、漲跌停無法成交、樣本外、vs0050 超額與資訊比率＋個股當沖比與借券賣出餘額警示。另「個股卡翻轉看 AI 理由」先不做。排在兩個 agent 完成後（catalog.ts／頁面會衝突）。
  - ✅ 加權指數開盤頭幾秒停在昨收（Muse FB145b217c）→ `c3da7c0`；⏳ 12/25 09:00～09:05 打 /api/indices 實際驗證。
- ⏳ 台指期日盤（`38cd3ca`）：首頁畫面待使用者登入確認；AI 參考資料（marketOverview.describeTaifexNightFutures）加日盤要等跨模型評測。
- ✅ 12/23 22:07 使用者同意（「請完成」）→ main 用 gh 把 SERVICE_API_KEY（值取自 .env.local、未顯示）存進 GitHub OMG8787/StockWeb Secrets；手動觸發「每日歸檔」回 200 `configured:false`（紀錄庫還沒設，屬預期）、「版本紀錄」回 200 `added:true`。12/22 晚～12/23 21:40 的版本紀錄因當時沒有金鑰沒寫進去（只補了 ee69c56）。
- ⏳ 紀錄庫要永久保存溝通紀錄：使用者需完成正式啟用清單第二階段並重貼新版 gas/Archive.gs（七張表，含 CommLog）。
- ⏳ 之後：Muse 的歷史事件（kind=event）累積後接進 scripts/backtest/macro 當因子；每週自動回測（評分規則樣本外勝出才改）；跨模型評測待補（大盤行加點數、A 的措辭、Muse 題）。
**12/23 上午（main）：** 盤中即時性量測完成並修快取核心（`1e63890`）；密碼欄可顯示（`5746eab`）；API 開放跨網域＋「建立小工具」提示詞（`b37c5b2`）。使用者正在做正式啟用清單第一階段（建 muse 帳號、產生 swk_ 金鑰、貼提示詞，含新的「建立小工具」段），11:20 查 API 使用紀錄仍 0 筆。
- 工作區留著 src/app/api/ask/route.ts、src/lib/ai/recLedgerMath.ts 兩個「修改」：只有換行字元（CRLF）不同、內容沒變，不是誰的未完成工作，不要提交。
- 12/22 SessionStart hook 提醒但因額度沒做（之後空檔再做）：cds-project-audit 盤點索引、CLAUDE.md 27 KB 瘦身（上限 20 KB，cds-doc-governance）、cds-verify-app 驗證 skill。

**12/22 17:30 現況：四個 agent（A～D）與追加需求 8、10 全部完成並上線，沒有 agent 在跑。** main 在乾淨 HEAD（`9eabcf5`）跑全套 vitest 104 檔 874 個通過；正式站確認今日建議縮量說明（38,667 跌破 60 日線 42,993，16→2 檔）與近端出場價（新潤 30.7／出場 29.75）已生效。
**還沒做／排定（逐條）：**
- ✅ 12/22 21:15 獨立驗證 agent 完成（正式站只讀，證據在 scratchpad\verify）：今日建議縮量 2 檔、出場差 3.1%／8.0%（8% 是上限、含等號，非 bug）、新聞牆與 2330／6488／AAPL 相關新聞、data-check、/help/api 都通過。發現 AAPL 相關新聞混入報價頁／債券頁／ETF 績效頁 → 已修（`88d8b38` `71b34f7` 加 TradingView 那筆一起提交；newsExtras.isNonNewsTitle 只過濾頁面，AI 新聞池未動）。「原本 13／14 檔」是 agent 在不同時間看畫面與打 API（名單重算），同一回應內同源，非 bug。/help/changelog 空白＝等使用者設好 GitHub Actions（正式啟用清單第三階段）。⏳ 未驗：首頁「AI 建議清單」分頁 ⚠️ 縮量說明、帳號設定三個面板、/admin「🤖 AI 排序」（需一般／管理員登入，請使用者登入時看一眼）。⏳ AI 參考資料的 Google 新聞池也有同類報價頁，要過濾需先跑跨模型評測。
- ✅ 12/23 11:10～11:30 盤中即時性量測（scratchpad\B\lat-1223.json）：根因是快取寬限期與多 instance，不是 TTL，所以 **TTL 不調**（調成 10 秒只會多打證交所、增加被封 IP 風險）；已修快取核心（見工作日誌 12/23）。上游 MIS 本身落後（upstreamLag 6～86 秒交替）已有 retryStale 防護，不動。部署後補量 10 輪（lat-1223-after.json）：報價 cacheAgeSec 中位數 39.2→約 0 秒、p90 158.7→40.4 秒、最大 14 小時→80 秒（樣本 30 筆；剛部署的 instance 記憶體是空的，可能讓結果偏好）。⏳ 12/24 09:30 再跑一次 `py scripts/measure-latency.py --rounds 15` 確認「隔天盤中回前一晚報價」真的消失（這個只有過夜才測得到）。
- ⏳ 跨模型評測（AI 排序、A 的參考資料措辭：priceLevels.describePriceFramework、siteRating 理由與 describeSiteRating、actionGrounding【大盤轉弱縮量】；B 的 Muse 題 3 題）→ 等系統管理員在伺服器補齊金鑰（使用者 12/22 決定本機不補）；之後才考慮開 museNewsInAi。
- ⏳ A 的回測資料沒抓齊（樣本外 40／194、樣本內 149／198 檔，FinMind 免金鑰每小時約 300 次）：續傳方法見 docs/backtest/2026-12-rec-quality.md；補齊後重跑 `recQuality.ts both` 確認 C8 結論。
- ⏳ Muse 寫入社群貼文的正式站實測：等使用者照 docs/正式啟用清單.md 第一階段建 Muse 帳號與 swk_ 金鑰。
- ⏳ 使用者照 docs/正式啟用清單.md 完成第二、三階段（紀錄庫、自動修改發布）後，main 手動跑 GitHub Actions「每日歸檔」「自動修改發布」確認。
- ⏳ 之後再做：管理頁直接輸入 LLM 金鑰（需求 9）；AI 問答大盤段接 Muse 項目；新聞接進評等要先回測；「為何輸 0050」用 /scoreboard 實際數字分析（A 已有部分：多頭期選股組合仍遠落後 0050 同期 +141%）。

**12/22 使用者新需求（逐條，原話節錄；全部是累加）：**
1. ✅（`afef20a`；正式站煙霧測試 12/22 16:25 通過：壞金鑰 401、範本 10 個、新聞與回報看板 API 正常、說明頁未登入會轉登入頁）「加入 muse 建立帳號操作，一邊操作一邊回報問題……將功能都開放成 API，muse 要串接，他直接將問題寫回系統，然後他會排程查詢新聞資料寫入資料庫，然後資料庫也要比對資料，做出判斷……現在先把 API 完成，我先複製給 MUSE 讓他自動登入」＋「需要有操作手冊跟 API 使用，請參考 FonegleWeb」＋「API 要可以操作網頁，尤其是模擬策略那邊」。**待使用者做**：右上角「👥 帳號與權限」建 Muse 帳號（勾「API 串接」＋行情、AI 問答、今日建議、AI 模擬組合、評等看板、模擬倉與策略）→「⚙️ 帳號設定 → 🔌 API 與 AI 串接」選 Muse 產生金鑰 → 複製提示詞給 Muse。Muse 第一次呼叫成功後＝正式站金鑰流程驗證完成（本機已全流程實測）。
2. ✅（D，見 7 下方）「回去跑 20-30 年前數據一路跑來，然後看新聞、市場型態、市場心情等各種指數、黃金、債券、各國國債、加密貨幣、石油、原物料、那斯達克等各種指數，需要做出數據跟比對，然後依照這些去判斷推測風波」。零花費限制：資料源只能用免費的（FRED 已有免費金鑰、Yahoo 歷史日 K、Stooq 等，開工前查證）。
3. ✅（C `5c6d2c8`）「參考 FonegleWeb 建立一個試算表程式碼，存進歷史數據跟回饋資料，API 進入後可以抓這些資料，系統本身也可以因為這樣觸發 Claude 重新修改專案後發布 git……每版優化都需要有紀錄 LOG，然後 API 使用等紀錄也需要，API 沒有刪除功能所以不能刪除紀錄，另外資料庫也要參考 FonegleWeb 要有紀錄資料庫用量、備份等能力」。規劃：Redis 仍是主資料庫（10/08 使用者嫌試算表太慢才換掉），試算表當「只增不刪」的紀錄庫（歷史數據、回饋、API 呼叫紀錄、版本紀錄）＋用量統計＋定期備份到雲端硬碟（照 FonegleWeb 的 dbStatus_／dbBackup_）。自動修改發布：GitHub Actions＋claude-code-action 用訂閱的 CLAUDE_CODE_OAUTH_TOKEN（已查證可行，不需付費 API 金鑰，但會用到使用者的訂閱額度）。**使用者 12/22 決定：「回報觸發＋每日巡檢」**（Muse 回報→網站通知 GitHub 啟動 Claude 修，多筆合併一次；另每天固定巡一次補漏；測試沒過不推送）。需要使用者執行 `claude setup-token` 並把憑證存進 GitHub Secrets（做好 workflow 時再請他做）。下一步就做這項＋試算表紀錄庫。
使用者 12/22 總結方向（原話）：「結論就是要做一份自我優化雙 AGENT 互相監督 muse 操作，Claude 修改 git 的橋樑製成的網站」——第 1 項是橋的第一段，第 3 項是自動觸發 Claude 修改發布的那段。
5. ✅（`880be17`）「此功能我希望可以在設定頁面中開關（唯獨系統管理員可以）」→ 帳號設定頁「🛠 系統開關」：暫停整個 AI 代理 API、自動修改發布（預設關）。
6. ✅（B `9de52d5` `fb88998` `e09e65b` `bc20469`；A `9eabcf5`）「請開始大改操作流程，目前是因為我數據常常不穩定，AI 抓的資料也是會錯誤，所以我需要多方比對，自我訓練，另外參考 FonegleWeb 專案中的 AI 排序」＋「預測資料非常不準確，即時資料超級不及時並且推薦清單感覺是推薦超多，成功率不高，就 1-2 個成功暴漲，但是其他賠很慘，導致總數依然非常不准」＋「請統整我今天需求一次做優化修改」。
   - **診斷（12/22 16:15，rec-ledger 648 筆，10/15～12/22）**：20 日勝率 AI 22.7%（平均 −9.57%）、共振 30.4%（−8.67%）；同期 0050 約 −15%，相對 0050 超額僅 +0.9～+1.2%；最差單筆 −45～−52%（停損沒落實，只有 57% 紀錄有停損價）；去掉最好 5% 後平均 −12%；AI 名單每天新增平均 7.7 檔、最多 38 檔；大盤下跌時仍推買進。
   - **12/22 16:20 派工（四個平行，每個只動自己的檔案，都不改 PROGRESS.md，由 main 彙整）**：
     - A（Opus high）推薦品質：少而精、停損落實、大盤轉弱降檔、自我訓練；先回測（樣本內＋2022～2024 樣本外＋rec-ledger）證明比現行好才上線，改提示詞要跑跨模型評測。
     - B（Opus medium）資料多方比對＋即時性量測＋AI 排序（照 FonegleWeb：多組／多金鑰／多模型排序、當日額度用完自動跳過到重置、每把測試、依實測表現自動排序；管理頁新分頁）；AI 流程改動要跑跨模型評測。
     - C（Sonnet medium）紀錄庫（新的試算表 Apps Script，只增不刪：API 呼叫紀錄、版本紀錄、歷史數據與回饋備份；API 只能讀不能刪）＋資料庫用量與備份（照 FonegleWeb dbStatus_／dbBackup_）＋自動修改發布 workflow（回報觸發＋每日巡檢、依系統開關、測試沒過不推送）。需要使用者：建新試算表並部署 Apps Script、`claude setup-token` 存 GitHub Secrets、Vercel 加 GitHub dispatch token。
     - D（Sonnet medium）20～30 年總經／跨資產歷史資料（只用免費來源）＋對台股的比對與風險預測回測報告。
     - 四個都在 16:25 前派出，時限 150 分（約 18:55 前回報）；main 用 Monitor 每 5 分心跳。agent 沒回報時先 SendMessage 詢問，10 分鐘沒回應就停掉、只重派未完成項目。各自未完成的 patch 在 scratchpad\A～D\。
     - B 16:22 回報：這台裝置的 .env.local 沒有 GEMINI／NVIDIA／GROQ 金鑰，跨模型評測本機跑不了 → 排序設計成「沒有自訂、沒有統計時順序與現在逐項相同」，評測延後。**待使用者**：提供 AI 金鑰到這台的 .env.local（或用 vercel env pull），才能補跑評測（A 若改提示詞也需要）。
7. ✅（`2b2ad68` docs/正式啟用清單.md）使用者 12/22 16:27：「完成之後要告訴我該如何處理我該入哪些，要串接哪些才能正式開始」→ 四個 agent 全部完成、驗證後，main 要寫一份 docs/正式啟用清單.md（照順序、每一步在哪個畫面、要填什麼、做完怎麼確認），並在回覆裡給精簡版。已知項目：Muse 帳號與金鑰、AI 金鑰補到這台 .env.local（評測用）、claude setup-token→GitHub Secrets（CLAUDE_CODE_OAUTH_TOKEN、SERVICE_API_KEY、CRON_SECRET）、GitHub fine-grained token→Vercel（GITHUB_DISPATCH_TOKEN、GITHUB_REPO）、新試算表＋Archive.gs 部署→Vercel（ARCHIVE_GAS_URL、ARCHIVE_GAS_SECRET）、帳號設定頁打開「自動修改發布」；C 的報告會補齊。
   - D ✅ 已完成（`11e3212`、`39f943e`）：1997 起 27 序列免費資料；跨資產預測力小（27 特徵 logistic 測試 AUC 0.536 過擬合）；有效的是加權跌破 200 日線降級（2016～2026 減碼 50%：回撤 −33.8%→−25.3%、夏普 1.06→1.15）與 20 日波動 ≥ 訓練期 80 分位（約 29%）減量；12/22 濾網全亮。已轉給 A 驗證。
8. ✅ B 完成（`8271418`；全套 vitest 876 個、build 通過；main 抽查正式站 /api/news-feed 第一頁已有鉅亨網、Yahoo股市來源；寫入社群貼文的正式站驗證待使用者建 Muse 的 swk_ 金鑰後，用 GET /api/agent/news?channel=social 確認 corroboration 欄位；AI 問答大盤段尚未接 Muse 項目；mops t05sr01_1 回 302 不接）：使用者 12/22 17:00「然後網路資料不只有現有的，應該多去開發搜尋，另外要能夠讓muse寫入，因為她可以更快看到meta資料，寫入後就可以一起參考新聞」（main 解讀「meta資料」＝Meta 平台社群貼文）。內容：①多來源新聞轉接層（觀測站重大訊息、鉅亨、Yahoo RSS、Finnhub；只用免費免金鑰）；②AgentNews 加 channel／platform／author，社群去重，程式判斷是否有佐證；③新聞頁標示 Muse 寫入；AI grounding 接 AgentNews 用系統開關 museNewsInAi 預設關（本機無 AI 金鑰，跑完跨模型評測才開）；新聞不進評等分數。
   - 進度：A 2/5（停損改近端移動：AI 名單平均 −7.17%→−3.38%；只取前 5 名 20 日 −8.5%→−3.0%）；B 已推 `fb88998`（AI 排序回歸修正：以 isConfigured 為準）、`e09e65b`（多方比對、/api/agent/data-check）；main 推 `2b2ad68`（docs/正式啟用清單.md，PAT 只需 Contents 讀寫已查證）。
   - 17:20 B 第一輪完成（`9de52d5` `fb88998` `e09e65b` `bc20469`；main 抽查正式站 data-check 2330 一致）；17:22 喚醒 B 開工需求 8（時限 120 分）。**排定：12/23 09:30～10:00 main 跑** `py scripts/measure-latency.py --symbols 2330,2317,6488 --rounds 30 --interval 40`，cacheAgeSec 中位數＞10 秒就把台股盤中單檔報價 TTL 25→10 秒（quote.ts）；upstreamLagSec 大則不調。待補跑：跨模型評測（docs/eval/2026-12-ai-order-plan.md，等使用者補 AI 金鑰）。B 建議雷區（MIS 收盤後 tlong=14:30、tpex 首抓 20 秒、isConfigured 為準）收尾時補進索引。
9. 使用者 12/22 17:40 決定（原話）：「API就先留空，讓系統管理員建立，現在應該只有右下角機器人會使用LLM，之後再新增跟順序等」「目前應該有填一把放在伺服器上了」→ 本機 .env.local 不補 AI 金鑰、不用 vercel env pull；跨模型評測延後到管理員補齊金鑰（正式站目前一把 Gemini）；museNewsInAi 維持關閉。main 已告知：LLM 實際用在 AI 問答（ask.ts）、今日建議／明日操作說明（actionBrief）、每日快報（brief）、新聞摘要（newsfeed）、教學助手（helpAnswer）、AI 模擬組合檢討（simPortfolio/review）。⏳ 之後再做（使用者說之後再新增）：管理頁讓系統管理員直接輸入／新增 LLM 金鑰並排序（參考 FonegleWeb 瘋菓管理系統/js/pages/api-keys.js；目前「🤖 AI 排序」只能排序與測試環境變數裡的金鑰，不能在頁面輸入金鑰）。
10. ✅（`b5987de`）使用者 12/22：「個股頁也加新聞區塊」→ 個股頁「相關新聞」（newsExtras.getStockNewsItems：多來源＋Muse 寫入該檔，5 分鐘快取，Suspense 串流；來源標示抽成 NewsOriginBadges 與新聞牆共用）。驗證：tsc、eslint、newsSources＋crossEntry 測試 32 個通過；正式站 /stock/2330 出現鉅亨網、Yahoo股市、官方重大訊息，/stock/AAPL 有新聞。
4. ⏳ 未開工：新聞接進 AI 問答／評等（要先跑跨模型評測與回測）；「為何操作還是輸大盤、輸 0050」要用 /scoreboard、rec-ledger 實際數字分析（這次沒分析）。


**暫不做（使用者 10/6 晚指示）**：法說會／供應鏈／期權資料、到價提醒接 LINE、Google 登入跨裝置同步（含已賣出紀錄）、CRON_SECRET。

**使用者已做的決定**：Claude API 程式碼保留但不啟用；不另開正式站金鑰疊額度；本機獨立 Gemini 金鑰＋GEMINI_PREMIUM_LOCAL=true；KD 與 RSI 都改券商算法；盤中用即時價當今日K線算指標（結論保護照舊）；回報每 5 分鐘附實際進度；移除回答結尾固定免責句。

**環境注意**：VSCode 擴充版讀不到用量 %，使用者會口頭告知；多個 agent 平行約 1.5～2 小時撞 session 上限。本機 IP 易被 mis.twse／TPEx 擋（併發評測），評測一次只開一個程序；Gemini Lite 本機金鑰 10/7 額度已用完。

## AI 回饋檢查紀錄（CLAUDE.md「AI 回饋自動檢查」）

- 上次檢查時間（UTC）：2026-12-24T01:27:00Z（Muse 16 筆：4 筆錯誤＝換帳號 403、0050 間歇 503、快報試撮 +0%、首頁焦點排行／AI 模擬組合開盤空白；6 筆與進行中的儀表板／主力／可愛畫面重疊＝等兩個 agent 完成後一起標完成；5 筆新功能建議排進接手狀態待辦）；前次 2026-12-24T00:52:00Z（08:30 Muse NVDA／ANT 漲跌幅＝同根因、上線前送出，已標完成）；前次 2026-12-24T00:29:00Z（Muse 3 筆：美股漲跌幅基準少一天×2、KBH 利空背離——同一根因 Yahoo 12/22 日 K 缺漏，已修 `7b41609` 並標已完成；FBb246e3 已不在待處理）；前次 2026-12-23T14:06:00Z（新回饋只有 21:00 Muse「收盤後新聞假背離」已處理 `ee69c56`；待處理僅 FBb246e3 等 Muse 回覆）；前次 2026-12-23T09:15:00Z（17:00～17:05 Muse 3 筆：回測不可回測策略警告、回報分類與提出者、協作流程確認，皆已處理 `35ff295`）；前次 2026-12-23T09:10:00Z（16:45～16:57 Muse 7 筆全部查證屬實並處理：sources 格式、模擬倉 0050 對照、新聞批次、港日股漲跌幅 0%、上櫃收盤後回昨收、逐檔情緒、提醒檢查 38 秒；待處理 0）；前次 2026-12-23T08:27:02Z；更前 2026-12-23T03:10:58Z；前次 2026-12-22T12:53:00Z；更前 2026-12-22T09:46:40Z；更前 2026-11-04T01:04:58Z；更前 2026-10-16T08:58:00Z（Austin「策略無法刪除」已完成）；舊記錄：2026-10-08T06:19:24Z（新站 stock-web-rho 試算表 Feedback 分頁，無新回饋、無待處理；舊站 Redis 的回饋未搬移）
- 2026-10-07 09:37～13:05（台北）17 筆（6 則 👍）：①09:37「緯穎昨天建議買、今天要我賣」查證：10/6 09:08 先不要買→09:20 建議買進（確認機制上線前的盤中翻轉）；10/6 盤後法人轉賣超，而確認機制 10/6 晚上線時緯穎沒有前一日狀態，所以 10/7 直接改判減碼（上線首日的特例，之後會走連 2 日確認）。②09:41 買進日期自動帶今天不要標「估」→小修 agent。③10:38 三大法人當天買賣超也要參考→盤中無官方法人資料（約 15:00 後公布），照實說明。④11:27「兩種線快線都快超過慢線的嗎」→MACD＋KD 同時即將交叉篩選待加。⑤11:30 RSI 前說 83 後說 65、且只答台表科→待查（RSI 期間或盤中／收盤值不一致、名單範圍）。⑥11:40 宏璟出現死亡交叉還建議買→待查技術面判定與說明。⑦11:45 法人與大戶可能騙人→待評估（法人買超但股價跌的背離、大戶集中度變化等反向訊號）。⑧11:47／13:04 用歷史資料做消融實驗（訓練／驗證／測試、不可偷看未來）優化各變數權重→排 Opus 系統化做。⑨12:38 營收月增→小修 agent。⑩13:03 盤中每 30 秒記錄買賣數量（內外盤）當判斷依據→先開始記錄累積資料，有足夠樣本才回測是否計分。⑪13:05 模擬組合加 0050 正 2（00631L）對照→小修 agent。
- 10/7 盤中正式站驗證（Sonnet）7 項全過：報價資料年齡中位 37→33 秒（最大 81／71 秒）、自動刷新、四入口現價、模擬組合 09:30 用最佳買價成交與決策紀錄、已賣出分組（電腦＋手機）、盤中跌破 0 案例、名單盤中正常變動。
- 2026-10-07 01:12～02:18（台北）5 筆，查證屬實：「抗壓性強且有上漲趨勢的股票」三次分別被套上文啟碁、答成大盤、NVIDIA 編造股價（台積電 600）；「台指期收盤會漲還是跌」被答成上文個股 AMD 的「建議先不要買」；🛠「回答過於死板、與問題無關，要找根本原因全面改」→ 派 Opus 全面查根因（單一問題類型分類、決策卡／補述只在個股判斷題套用、概念篩選、編造數字防線）。
- 盤前名單（10/7 08:10）：picks 6285／2313／4720／9904／1608，與 00:00 名單一致（actionStability 有效）；凌晨評等紀錄另有力成、榮剛、晟德等是候選評等，不是名單變動。
- 2026-10-07 00:59～01:04（台北）4 筆：👍「明天盤中建議買入哪些」；📝「有把握程度高的推薦名單嗎」照實答無高、列中（使用者：好，但真有高的要列，不要隱瞞——現行程式分級會列）；📝「MACD 與 KD 都黃金交叉」台股無、美股 PG 先不要買——查證 PG 10/6 DIF 0.21＞DEA 0.202、K 50.8＞D 44.7（券商版 KD）屬實；🛠 結尾固定句「本站評等的回測未顯示穩定超越大盤…」是什麼意思 → 已移除該固定句、今日建議頁首改寫最新回測摘要（`d8762d1`）。
- 2026-10-06 20:46（台北）🛠 /stock/2324「無法顯示出MACD與KD,J線性圖圖表」：查證屬實——指標藏在「⚙ 技術線」、MACD／KD 缺暖機資料只畫最後約 10 根且與量能重疊、沒有 J 線 → 派 Sonnet 修（暖機、獨立副圖、KDJ、開關好找）。
- **漏查兩筆（10/6 晚盤點全部 68 筆時發現）**：09:42 🛠「昨天推薦的波若威和宏璟今天似乎都不太樂觀，要確認是誤判還是要放著等幾天」、09:47 📝「分析關注名單建議買的很多，但直接問又說沒有建議買的」。根因：我把「上次檢查時間」記成比實際檢查晚的時間（01:50Z），中間 01:42Z／01:47Z 的回報被跳過。**改正：上次檢查時間一律記腳本實際執行當下的 UTC（用 `date -u` 取），不可四捨五入往後記。** 09:47 已由 2174d26／8bb1c0f／e169654 處理（名單≠評等、評等讀不到不當成沒有）；09:42 以評等紀錄說明（1 日結果是雜訊，看 5／20 日；把握程度上線後兩檔皆為中）。
- 2026-10-06 11:43～13:28（台北）8 筆：👍鴻華先進先不要買；📝「只建議買0050嗎」與上則一致、「這3檔」有接上文（使用者稱讚）；問題：①「這3檔分別建議買還是不買」AI 以「沒列入建議買進名單」推成先不要買，但個股按鈕顯示昇達科、鼎元、勤誠皆建議買進（查證屬實：名單≠評等）；②「今天最推薦買哪幾檔」答「沒有任何建議買進」（今日建議當時有 5 檔，待查是否評等批次逾時被當成沒有）；③關注清單分析漏旺矽；④問把握高卻回把握中。①③④交評等穩定化 agent C 項，②併查。
- 2026-10-06 09:29（台北，盤中）📝「關注清單每一檔分析」：使用者說「昨天建議我賣我才賣、建議我買我才買，今天又不一樣」。查證屬實（評等紀錄）：聯發科 10/5 先不要買／減碼→10/6 建議買進／續抱，陽明、長榮 續抱→減碼，聯電 續抱→減碼，多由單日三大法人買賣超翻向造成；另 AI 把程式的「減碼」寫成「停損／全部賣出」、虧損寫「獲利已吐回」、沒說明為何與昨天不同。→派 Opus：評等遲滯／確認機制（須回測超額不變差且翻轉次數下降才上線）、持有建議逐字一致、多檔回答附評等變動說明。另：使用者決定停用的 Claude 程式碼先保留。
- 2026-10-06 08:35～08:46（台北，盤前）使用者 3 筆：兩則 👍（宏璟建議買進、巨虹先不要買，內容與二分評等一致）；🛠「為什麼都看到 Gemini Flash Lite；較強模型今日額度用完」→查證屬實：08:30 今日建議由 Lite 退回撰寫。實測 gemini-flash-latest、3.5-flash 已 429（太平洋日配額被本機 agent 測試共用金鑰吃掉），3-flash-preview 可用但思考模型原時限只剩約 16 秒→本機一律不用非 lite＋時限放寬（`4d0d4ed`）。
- 2026-10-05 19:02～19:18（台北，盤後）使用者 9 筆，查證：①多則「太保守、優柔寡斷、都沒有建議買的」（實際模型為 Gemini Flash Lite；評等大量落在等回檔，擴大回測顯示等回檔組不比建議買進差）→評等改二分果斷結論、等回檔併入建議買進並附一個更好的參考買點；②Gemini 自動挑到 gemini-flash-lite-latest（最弱）→改模型偏好順序；③「那有MACD與KD都黃金交叉的嗎」被答成加權指數→篩選題優先於追問解析；④「建鼎呢?」錯字直接說查無→名稱近似比對、先猜並問「你是指健鼎嗎」；⑤快報太簡短抓不到重點、要前因後果並當學習資料→快報改因果結構＋存檔；⑥想讓 AI 記得所有裝置的過往對話→列待辦（伺服器端對話記憶）；⑦AI 自己操作 100 萬模擬投資組合、自己學習→列待辦；⑧手機版關注清單固定表頭（對話中提出）。①～⑤⑧已派 agent。
- 2026-10-06 00:11～01:01（台北）使用者 5 筆，查證屬實：①手機關注清單產業顯示不完整、上下滑會帶動左右；籌碼四欄要一鍵收合（關注／焦點／篩選，電腦手機，隱藏後重排不留白）；②焦點、搜尋也要凍結表頭與名稱欄→派 Sonnet 表格 UI；③「明天要買什麼」推南亞建議買進但昨天說不追高、同一則回答「建議買進」下一行「AI看法：調降一級（先不要買）把握高」並引用 RSI≥75 教訓→AI 判斷層暫不顯示（照樣記錄）、教訓依擴大回測更新、評等與前一日不同時要說明原因（交原 agent）；④「美國伊朗新聞」答沒有→查證 Google 新聞近 2 天 100 則，屬未收錄→新增主題新聞搜尋＋國際新聞池（派 Sonnet）。
- **評等紀錄檢查** 2026-10-06 09:00：自上次 17 筆，無值得檢討案例、尚無滿 1 日結果；發現盤前今日建議名單 07:51／08:05／08:35 三次都換股（輸入理應不變）→派 Sonnet 查根因。
- **評等紀錄檢查**（scripts/check-rating-log.py）：2026-10-05 首次，11 筆（今日建議 8 檔全等回檔、技術篩選 2 檔等回檔、2330 先不要買），尚無滿 1 日的結果。
- 2026-10-05 10:08～11:51（台北，盤中）使用者 8 筆，查證屬實，處理：①「這幾檔有你特別看好的嗎」指代錯成台積電→intent 指代改解析上一則清單全部股票；②想找「現在走勢像和益一個月前」的股→新功能「走勢相似度搜尋」（列待辦，等一致性改版後做）；③④健鼎名單說建議買、個股頁說觀望／每次答案不同→建立程式算的唯一「本站綜合評等」，今日建議／AI問答／個股按鈕共用、AI 只解釋不推翻、降 temperature；⑤13:30～14:30 以盤後定價立場、14:30 後以明日開盤立場回答；⑥14:30 後今日建議改「明日開盤建議」且內容對應。③～⑥派 Opus 處理中。
- 2026-10-04 22:25～22:39（台北，週日休市）使用者 7 筆，全部查證屬實，2026-10-05 派 agent 修：①「快黃金交叉」本站無此掃描→新增即將交叉清單；②③台光電／旺矽買進區間與停損矛盾、未持有卻叫停損、區間上緣等於收盤未解釋→改個股分析規則；④全市場推薦只列數據沒講為什麼買→改規則；⑤問 2330 卻扯進台灣精材（symbolResolve 只解析到 2330，屬模型扯入新聞裡的公司）→加規則；⑥問完 2330 再問「建議買嗎?」被判成全市場推薦（已重現：wantsMarketWideBuyIdea 太寬）→改 intent.ts；⑦🛠 台股個股頁「市值／EPS較市場預期／下次公布財報日期」全暫缺（這三項只有美股來源）→補台股市值、法定財報期限，台股不顯示市場預期。
- 2026-10-04 22:05（台北）🛠「券資比就是融券嗎？為什麼用券資比」：屬於提問、非錯誤，已在對話中解釋；使用者之後決定把「券資比」改成跟融資使用率對應的「融券使用率」（融券餘額÷融券限額），改版中。同時段另一筆為驗證 agent 測試，略過。
- 2026-10-04 21:50～21:55（台北）3 筆皆為驗證 agent／我自己的測試回報（「驗證用測試回報，請忽略」與一筆👍），略過。使用者表示有送回報但資料庫沒有→查出原本送出失敗也顯示「已收到」，已改成失敗會提示並保留內容。
- 2026-10-04 21:42（台北，週日休市）📝回報「明天可以買華航嗎」：使用者指出油價已經下跌、AI 沒跟上。查證屬實：本站油價只有 FRED（約每週更新、落後一週），且個股資料沒有產業外部因子。已修：新增近即時油價（Yahoo WTI／Brent 期貨）與「產業關鍵外部因子」區塊＋規則（`a6fc681`）。
- **上市個股「三大法人」常顯示資料暫缺、AI 只拿得到全市場法人合計**：T86 含權證版約 2.4MB、下載約 7 秒，撞 8 秒逾時變空表且被快取 1 小時；改抓不含權證版（約 190KB）。→ 工作日誌 2026-10-05（續），搜尋「T86」。
- **AI 給的買進區間與出場價互相矛盾、說「已在區間內」實際不在**：模型自編價位不守規則；改由程式先算支撐壓力與自洽框架（`grounding/priceLevels.ts`）。→ 工作日誌 2026-10-05（續），搜尋「priceLevels」。
- **本站推薦的股票買了就跌、勝率低**：舊技術面評分把 RSI 超買只「不加分」不扣分，急漲股照樣湊滿支持；回測 5日超額為負（跑贏率約 30～36%），追高是主因。→ 工作日誌 2026-10-05（檢討），搜尋「負向選股」。
- **AI 問答說「沒有某公司的資料」但個股頁查得到**：台股官方簡稱帶「*」或「-KY」（國巨*、臻鼎-KY），名稱比對沒有去掉標記。→ 工作日誌 2026-10-05（續4），搜尋「國巨」。
- **Gemini 回答被截斷、或突然都變成 NVIDIA 回答、或回 429**：免費層非 lite 模型每模型每天只有 20 次、3.x 非 lite 是思考模型（思考 token 吃 maxOutputTokens），2.5-flash 對新金鑰 404；問答主力用 flash-lite，思考模型要加 thinkingConfig 與思考預算並做每日配額。→ 工作日誌 2026-10-05（續7），搜尋「Gemini 分級」。
- **首頁卡片一直標示「Gemini Flash Lite；較強模型今日額度用完」**：本機 agent 測試與正式站共用同一把金鑰，吃掉非 lite 每日 20 次配額；且思考模型時限太短逾時。本機已強制只用 lite（premiumAllowedHere）。→ 工作日誌 2026-10-06（續3），搜尋「premiumAllowedHere」。
- **今日建議名單在資料沒變時（盤前／深夜）反覆換股**：上游失敗被吞成空清單且殘缺結果照常快取。凍結時段保留上一份名單（actionStability.ts）。→ 工作日誌 2026-10-06（續3），搜尋「盤前名單跳動」。
- **正式站 AI 問答用股名問卻答成大盤、resolvedTargets 為空**：先檢查是不是測試端編碼——Git Bash 的 curl 送中文 JSON 會變亂碼，改用 Python urllib（UTF-8）送。→ 工作日誌 2026-10-06（續3），搜尋「誤報」。
- **同一檔評等短時間內翻來翻去（早上建議買進、傍晚先不要買）**：除了單日法人雜訊（已用連 2 日確認），還有上游偶發抓不到日K／法人表時，缺資料算出的評等被當正常結果快取 10 分鐘並寫紀錄。已改：重抓一次、仍缺回 null（`461ef02` isCoreInputMissing）。
- **盤中報價落後 30～100 秒、怎麼重打都一樣舊**：MIS 後端依 ex_ch 字串共用快照，`_` 時間戳／header／cookie 都無效；在 ex_ch 末端加隨機不存在代號才會拿新快照（twse.ts withUniqueMisKey）。→ 工作日誌 2026-10-07，搜尋「withUniqueMisKey」。
- **刪 git worktree 資料夾時把主 repo 的 node_modules 一起刪掉**：worktree 裡的 node_modules 是指向主 repo 的 junction，`rm -rf`／`Remove-Item -Recurse` 會刪到目標內容；先 `cmd /c rmdir <worktree>
ode_modules`（只刪連結）再刪資料夾。→ 2026-10-06 刪 Stock-web-baseline。
- **盤中畫面報價落後 30 秒～2 分鐘**：TTL＜輪詢間隔＋SWR 只等 1.5 秒回舊值、MIS 同網址回上游快取。→ 工作日誌 2026-10-06（續3），搜尋「x-live-poll」。

## 品保流程（詳細規則見 CLAUDE.md，這裡只摘要）

使用者要求每次對話回報「更新完成」前要走完：
1. **規則一**：同一類問題卡關連續失敗 2 次，第 3 次要同步派 2 個不同模型 agent 上網查解法，交疊進行不間斷。
2. **規則二**：自己先做一次完整的實測（build+start+curl，模擬瀏覽器操作）地毯式檢查，抓到的問題全部修好；之後只要針對這次修的問題複查即可，不必每次重新全站掃。
3. **規則三**：規則二做完後，派 1 個 Opus agent（額度不夠才臨時換模型頂替，之後仍改回 Opus）做一次完整地毯式檢查；抓到的問題自己修，修不好就讓 Opus 直接動手；之後只需針對這次修的問題再複查，直到 Opus 確認「沒有發現問題」才能回報「更新完成」。
4. **規則四**：每次回覆使用者都要附上網站網址 https://stock-web-rho.vercel.app 。**網址跟密碼絕對不能寫在同一行/緊接在一起**（會被通訊軟體自動連結辨識吞掉變成壞連結，這件事已經真實發生過不只一次），務必分開兩行。
5. **規則五（跨裝置接續）**：每次回覆使用者之前，都要更新這份 PROGRESS.md 並 push，讓其他裝置的 Claude Code 接得上。
6. **規則六**：只要在等待背景工作完成（部署、下載、agent 執行等）導致一段時間沒有新回應，每最多 5 分鐘要在對話視窗主動回報一次目前狀態，不能整段沉默、也不能只依賴「完成才通知」的機制悶著頭等。

## 工作日誌（新到舊，只列有意義的變更；commit hash 對應 `git log`）

### 2026-12-24 09:30：Muse 錯誤回報（`7e3e077` `1816689` `e521b46`）
- Muse 換帳號（Austin→AustinMuse）後舊回報 403 → 有 API 串接權限的代理帳號可 confirm／rework／comment 任何代理回報。
- 快報 08:31 試撮產生寫「加權收在 37271.13（+0%）」並掛到 10:30 → 試撮時大盤行明講尚未開盤（formatIndexLineAt）、新增 09:10 重寫時點、快取 v12；⏳ AI 措辭變動的跨模型評測待補。
- 0050 盤中間歇 503（重現：MIS 4 秒逾時後白試上櫃／興櫃）→ 已知上市櫃失敗再試同交易所一次（retryListedOnce）。全套 946 過。

### 2026-12-24 上午：加權指數開盤佔位值、改名 AI投資雷達（`c3da7c0` `a1a0235`）
- Muse 09:03 回報加權指數仍是昨收：開盤頭幾秒 MIS 指數 z＝"-"、拿昨收頂上並寫進快取，SWR 最多回 5 分鐘 → 盤中遇到沒有成交價就當抓取失敗（Quote.noTradeYet），試撮照舊；新測試 taiexOpenPlaceholder、全套 930 過。
- 使用者要求改名「AI投資雷達」：站名常數、頁首、登入、提示詞、文件、Archive.gs 備份檔名；GAS 協定字串與 User-Agent 不改（程式靠它判斷回應）。

### 2026-12-24 早上：台指期加日盤（`38cd3ca`）
- 使用者：「需要加上夜盤」（附首頁截圖：台指期卡只有一列、08:5x 顯示前一晚夜盤收盤）→ 原本只抓交易所 MarketType 1（夜盤），開盤時看不到日盤。改成日盤（MarketType 0）／夜盤共用 fetchTaifexFutures＋getTaifexFutures（各自快取與 last-known），卡片兩列、台股盤中也輪詢；/api/taifex-futures 回 day／night（quote 保留＝夜盤），API 更新紀錄 catalogVersion 71607208782c。
- 驗證：新增 taifexSessions 測試、全套 928 過；正式站 API 09:00 日盤 37,811 交易中、夜盤 38,162 已收盤。⏳ 首頁畫面需登入，請使用者看一眼；AI 參考資料仍只帶夜盤（加日盤要先跑跨模型評測）。

### 2026-12-24 早上：Yahoo 日 K 缺漏補值（`7b41609`）
- Muse 回報美股 changePercent 基準停在 12/21：查到 Yahoo 所有美股 12/22 日 K 整根 null（小時線證實有交易），fetchUsQuote 往回拿 12/21 當昨收。fetchYahooChart（日 K 唯一入口）偵測近 28 天整根空的日 K，抓小時線補開高低收量，報價與歷史 K 線一起修好。
- 驗證：新增 yahooEmptyBar 測試、全套 926 過；正式站 NVDA 昨收 134.93（+4.36%）、AVGO 388.94、KBH 38.70，與 Muse 查證一致。另補 API 更新紀錄、CLAUDE.md 名單層級基準。

### 2026-12-23 晚上：推薦規則改 A、排程金鑰、Muse 回報（`35ff295` `d131d0d` `6296545` `0a5edc0` `ee69c56`）
- 法人資料補齊後重跑回測，使用者選「勝率最高」→ 弱市（大盤跌破季線）暫停新推薦＋出場價改回遠端支撐（照建議操作勝率樣本內 44.9%／樣本外 44.4%，舊規則 33.1%／34.1%）；正式站今日建議已顯示暫停原因。
- 正式站沒設 CRON_SECRET（設了會擋 cron-job.org）→ 歸檔與版本紀錄 API 改成也接受服務金鑰；22:07 經使用者同意把 SERVICE_API_KEY 存進 GitHub Secrets，手動觸發兩個排程皆 HTTP 200（歸檔回 configured:false 等紀錄庫設定）。
- Muse 回報：回報加分類／提出者、回測不可靠警告、收盤後才發布的新聞改判「無法比對」不再假背離。全套 923 過。

### 2026-12-23 傍晚：Muse 串接後第一批回報全部修完＋/api/agent/guide（`2a85dd2` `0981e7e` `22b2554`）
- 新增研究資料 API／頁（/api/agent/research、/research）、每日八時段與歷史研究提示詞、管理員溝通紀錄（使用者硬性規定，不對 Muse 公開）。
- 使用者要「打一個 API 拿到全 API 用法」→ GET /api/agent/guide（catalogVersion＋API_CHANGELOG；改 API 不補更新紀錄測試會擋），加「API 更新檢查」「學習成果實戰倉」提示詞。
- Muse 7 筆回報：港日股漲跌幅 0%（根因：日 K 時間戳換美東變前一天→改交易所當地日期）、上櫃 5274 收盤後回昨收（根因：前晚快取寬限 3 天→加「最近一次開盤」下限 staleFloorMs）、模擬倉 nav 附 0050、新聞 runId／slot／symbolSentiments、sources 完整格式。全套 vitest 917 過、build 過；正式站複查 0700.HK +4.64%、6857.T −5.99%、5274 10620。

### 2026-12-23 下午：API 全面盤點＋報價總時限＋全功能測試提示詞（`b794a35` `9aa997a`）
用服務金鑰循序打正式站 38 個讀取類 API：27 個 200、10 個回「未登入」（模擬倉／策略／關注清單等綁帳號的，服務金鑰沒有帳號，屬正常，Muse 的 swk_ 金鑰才測得到）、1 個是腳本少帶參數；寫入類要等 Muse 金鑰才能在正式站測。13:55 曾有 2330／2317 報價請求卡到逾時（之後重測 12 檔都 0.6～1.3 秒、無法重現）：查到 fetchWithTimeout 只管到收到標頭、讀內容沒上限，上午改成「超過寬限期就當場重抓」後卡住會變成使用者在等 → getQuote 加 9 秒總時限（quoteBudget 測試）。另外 API 目錄補「🛠 回報網站」(ask-feedback rating=site) 寫法、新增「全功能測試」提示詞（測試下單用 0050，台積電 1000 股會超過 100 萬）。全套 107 檔 885 個通過。

### 2026-12-23：盤中即時性量測→修快取核心；密碼可顯示；API 跨網域＋建立小工具提示詞（`1e63890` `5746eab` `b37c5b2`）
量測（2330／2317／6488，30 輪）發現兩個根因：①收盤後寫入的即時報價寬限期 3 天，隔天盤中照樣被當舊值回（11:10 回前一晚報價約 2.5 分鐘）→ 寬限期改在讀取當下用 min(寫入時寬限期, 過期＋現在寬限期)；②多台 instance 中抓證交所失敗的那台連續 200 秒回自己的舊值 → 重抓失敗時改用 Redis 裡較新的好值（cache.ts adoptNewerShared）。新增 swrStaleCap 測試（修正前 2 項失敗、修正後全過），全套 105 檔 879 個通過；TTL 25 秒不調（理由見接手狀態）。另外：登入／註冊／改密碼的密碼欄加「👁 顯示」切換（共用 PasswordInput）；使用者要 Muse 在自己應用裡建可點擊的小工具 → /api/* 對帶金鑰的請求開 CORS（不送 Allow-Credentials，cookie 不能跨網域用；lib/auth/apiCors.ts），prompts.ts 新增「建立小工具」提示詞（帳號設定頁自動填網址與金鑰），全套 106 檔 883 個通過。

### 2026-12-22：個股頁「相關新聞」＋正式啟用清單＋系統開關（`b5987de` `2b2ad68` `880be17`）
個股頁加「相關新聞」：多來源加上 Muse 寫入的該檔新聞，放在 Suspense 裡串流，來源標示抽成 NewsOriginBadges 跟新聞牆共用（使用者：「個股頁也加新聞區塊」）。docs/正式啟用清單.md 分三階段列出使用者要做的設定；PAT 只需 Contents 讀寫，已查 GitHub 官方權限表。帳號設定頁新增「🛠 系統開關」（只限系統管理員）。驗證：tsc、eslint、相關測試；正式站 /stock/2330、/stock/AAPL 都有新聞。

### 2026-12-22：推薦品質——近端停損＋大盤跌破季線名單縮成 2 檔＋模擬組合停損固定（A，`9eabcf5`）
根因有三：停損價平均離推薦價 13.9%（最遠 60%）、名單第 11～20 名 20 日 −14%、大盤空頭照推；另外 AI 模擬組合的停損價會跟著跌價往下移。改法：評等出場價改成近端停損（ratingCore.ratingPriceFramework→computeHoldingStop，最多 8%）；加權跌破 60 日線時名單只留前 2 檔並寫明原因（actionPicks.capListForWeakMarket）；模擬組合停損在買進時固定（keepEntryStop）；快取鍵 stock-rating v9、action-list v9。回測（docs/backtest/2026-12-rec-quality.md）：樣本外組合 +3.2%／−21.6% → +13.2%／−14.5%，rec-ledger 重播停損後最差 −41% → −16%；t 值都小於 2，確定的好處是虧損尾巴變小。MA200、移動停損、自我訓練排序都比較過，沒有上線。驗證：全套 vitest 874、crossEntryConsistency、build；正式站確認縮量說明與出場價已生效。跨模型評測尚未執行。

### 2026-12-22：多來源新聞＋Muse 寫入社群貼文（B，`8271418`）
新聞來源轉接層 src/lib/data/newsSources/：Google、鉅亨網、Yahoo 股市、證交所／櫃買重大訊息、Finnhub，用 allSettled 並設 6 秒逾時，去重時保留權威等級高的。/api/agent/news 加 channel／platform／author／engagement；社群貼文沒有網址時用平台＋作者＋標題去重；寫入時用關鍵詞重疊判斷有沒有官方或媒體佐證（newsCorroborate.ts）。新聞牆標示「Muse 寫入／平台／未經證實或已有佐證」。AI 參考由系統開關 museNewsInAi 控制（預設關），規則 RULE_SOCIAL_UNVERIFIED 只在有該區塊時才組入；評測 3 題已加入題庫、尚未執行。驗證：全套 vitest、build；正式站新聞牆已出現新來源。

### 2026-12-22：AI 排序（照 FonegleWeb）＋資料多方比對＋即時性量測（B，`9de52d5` `fb88998` `e09e65b` `bc20469`）
AI 排序支援多金鑰、今日額度用完就跳到重置時間、依近 7 天表現自動排序，/admin 新增「🤖 AI 排序」；沒有自訂、沒有統計時順序跟原本逐項相同（有單元測試）。回歸修正：建嘗試清單改以轉接層 isConfigured() 為準。多方比對 consensus.ts：官方即時＞盤後日行情＞Yahoo，差異寫 Redis `data:discrepancy:v1:<日期>`，新增 /api/agent/data-check（main 抽查正式站 2330 一致）。新增 scripts/measure-latency.py，盤中實測排在 12/23。

### 2026-12-22：紀錄庫（只增不刪的試算表）、API 使用紀錄、版本紀錄、資料庫用量與備份、自動修改發布（C，`5c6d2c8`）
gas/Archive.gs 只有 append／read／status／backup／setup，共六張表；proxy 每次 API 金鑰呼叫都寫 Redis（保留 14 天），每天歸檔進試算表；新增 /help/changelog、DbStatusPanel；.github/workflows 的 auto-fix（claude-code-action＋CLAUDE_CODE_OAUTH_TOKEN）、version-log、archive。全站沒有刪除紀錄的 API。設定步驟見 docs/自動修改發布設定.md；要等使用者設好金鑰才會啟用（自動修改開關預設關）。

### 2026-12-22：20～30 年總經／跨資產回測（D，`11e3212` `39f943e`）
從 1997 年起抓 27 條免費序列。跨資產的預測力很小（logistic 測試 AUC 0.536，過擬合）；有效的是台股自身趨勢：加權跌破 200 日線時減碼，最大回撤 −33.8% → −25.3%。報告在 docs/backtest/2026-12-macro-regime.md。A 拿去用推薦名單驗證時，MA200 不如 MA60，所以推薦名單改用 MA60。

### 2026-12-22：AI 代理 API（給 Muse 自動登入操作）＋操作手冊與 API 使用說明（`afef20a`）
- 做了：`swk_` API 金鑰（只存雜湊、可停用、可讀可寫／只能讀取；新權限 37「API 串接」），proxy 驗證後把 cookie 換成該帳號身分，所以既有 59 個 API（含模擬倉與策略全部操作）不用改就能用；`/api/agent` 目錄、`/api/agent/issues` 回報看板（Muse 回報→開發者修→Muse confirm／rework，開發者可用 `scripts/agent-task.py` 指派任務）、`/api/agent/news` 新聞寫入（代號、背離 ±3%、舊聞由程式比對）；帳號設定頁產生金鑰並複製已填好的提示詞；`/help/api`；`docs/API使用說明.md`、`docs/網站操作手冊.md` 由 `scripts/gen-docs.ts` 產生。做法照 FonegleWeb。
- 驗證：tsc、build、全套 794 測試（新增 12 個）；本機（`.env.local` 暫時改名，只用 `.cache` 模擬資料庫）用 curl 實測 18 項：目錄、壞金鑰 401、禁止路徑 403、唯讀金鑰寫入 403、無權限 403、範本建策略、建模擬倉、下單成交、回報與留言、新聞比對與去重、說明頁、未登入 401。順修 actionListLog 測試寫死 10 月日期造成的時間炸彈。

（2026-10-16 以前的工作日誌已在 2026-12-22 搬到 PROGRESS-ARCHIVE.md 最前面。）
