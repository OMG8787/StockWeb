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

## 接手狀態（CLAUDE.md 規則十；最後更新 2026-12-27 09:50 台北；12/22～12/24 14:05 的舊內容原文在 PROGRESS-ARCHIVE.md 最前面）

**進行中（12/28 08:50）**
- 分身 agent（12/28 08:40 工作階段中斷後已用 SendMessage 接續；已推 1/3 `5127ff2`、2/3 `e84f790`，剩 API ?profile=、/portfolio 切換、首頁並列、build）：保守派 AI 模擬組合（使用者 12/28「我希望有不同路線1積極派2.保守派 然後可以看積極、保守派AI各自買甚麼」）。規則＝scripts/backtest/simRules.ts 的 ALL 變體；積極派＝現行不動；profile 參數化、獨立 Redis key、/portfolio 切換、首頁並列。驗收：tsc／eslint／vitest／build、積極派輸出逐值不變。限時 120 分鐘；中斷時看 git log 與 scratchpad patch 接續。
- ✅ main：個股預測已完成 `e0c2854`（使用者 12/28「要做個股預測」；布告欄 BPc792acbb7d544aca）：kind＝stock、寫入附評等快照、到期計分＋評等方向對錯、stockVsRating、預測面板並列；vitest 14 項＋agentApiGuide 通過、tsc 無錯。正式站已確認（小奧 12/28 寫 3 筆、評等快照正確）；布告欄公告 BPa00b1bb513b34d17（新 API＋請 AI 實測回測回報，使用者 12/28「功能需要寫到布告欄告訴AI新的API使用方式」「要請AI們測試數據回測後回報需改進資訊」）。保守派上線後要再發第二則公告。
- ✅ FB7f120a42d9274286（小奧：布蘭特計分落在週日）已修 `66f97cb` `9b7bc00` `f2c1776`：期貨與美元指數夜盤歸下一個交易日、score 附 basePrice／endPrice；舊計分已刪（原值 end 2026-12-27、actual −3.5463）並放回待計分，**12/29 08:00 後確認重算結果**。
- 系統連動預測至今 0 筆：只有異動（大漲跌、突破 20 日線）才寫，12/28 anomalies 為空，屬正常；類股輪動 12/24 6 筆。
- 兩項完成後派 Sonnet 驗證 agent（正式站）。

**下次開工清單（12/27 09:50 交接；沒有 agent 在跑、工作目錄乾淨、最新 commit 見 git log）**
1. 每則使用者訊息先跑 `py scripts/check-feedback.py 2026-12-27T17:10:17Z`（之後用本節「AI 回饋檢查紀錄」最新時間）。
2. **12/28（一）排定**：08:30 後 GET /api/global/predictions 看系統連動預測是否寫入（`pred:v1:*`）、當天幾筆→估算滿 30 筆計分的日期回報使用者（使用者 12/27 問「預計幾月幾號之後看到的推測數據會是準的」，已答：要等同類已計分滿 30 筆，12/28 看筆數再給日期）；09:00～09:05 驗收 FB8dd938＋FB0266（首頁 AI 模擬組合與焦點排行）＋FB145b217c 指數；11:30、13:00 Muse 看模擬倉 checkLog；收盤後 Muse 複查 FB34915（NVDA／6669）。
3. **等使用者提供／決定**：
   - **AI 模擬組合規則差異回測（12/28）**：已貼布告欄 BP8a0ab727f09e4638 給 Muse 審查，使用者說「讓muse或其他AI看完問題後我再來決定是否要做程式碼優化」；正式站未改。候選：掛昨日低點買、評等轉弱不賣、對方整套（報酬換回撤）。另發現建議卡出場價（遠端）與模擬組合出場價（近端）不一致，回測顯示組合用近端較好，是否統一待決。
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

- 上次檢查時間（UTC）：2026-12-27T17:10:17Z（新回饋 0；待處理 2 不變）；前次 2026-12-27T17:07:32Z（新回饋 0；FBaa81 Muse 已確認；待處理 2＝FB8dd938＋FB0266 等 12/28 09:00）；前次 2026-12-27T01:40:00Z（新回饋 0；FBa265 Muse 已確認；待處理 2＝FB8dd938＋FB0266 等 12/28）；前次 2026-12-27T00:13:00Z（新回饋 5＝Muse：新聞週報背離、緯穎背離說明、週六策略紀錄＝已處理；模擬倉明細報酬、回測池公開＝agent 處理中）；前次 2026-12-26T00:40:00Z（新回饋 0；布告欄 1＝MustinAPI 回覆已照做連動預測、權限恢復，已讀；FB7b7d 提醒名單仍空、Muse 12/28 再驗）；前次 2026-12-25T20:41:37Z（新回饋 0）；前次 2026-12-25T19:10:13Z（新回饋 3＝Muse RRG×2、連動預測，已派工並留言；布告欄 3 則已回覆）；前次 2026-12-25T09:20:16Z（新回饋 0；布告欄 1＝MustinAPI 權限變少，已查證回覆；待處理 2 不變）；前次 2026-12-25T07:26:00Z 與 07:52（新回饋 0；待處理 2 不變）；前次 2026-12-25T07:12:11Z（新回饋 0、新往來 0；待處理 2 不變）；前次 2026-12-25T07:00:42Z（新回饋 0；Muse 已確認 FBf5012、FBd30bb、FB36f3c8 結案；待處理 2＝FB8dd938＋FB0266 等 12/28）；前次 2026-12-25T05:50:59Z（新回饋 0；FBf5012、FBd30bb 已標完成，待處理剩 3＝FB36f3c8 布蘭特、FB8dd938＋FB0266 等 12/28）；前次 2026-12-25T05:26:20Z（新回饋 0、新往來 0）；前次 2026-12-25T04:02:02Z（新回饋 0；新往來 2＝Muse 確認 FB5154、FBed42 結案，checkLog 顯示休市日 12/25 10:00、11:30 模擬倉仍有排程掃描，可併入 FBf5012 休市判斷一起看；待處理 5 不變）；前次 2026-12-25T03:37:08Z（新回饋 0、新往來 0、布告欄未讀 0；待處理 5＝見接手狀態第 2、5 點）；前次 2026-12-25T03:35:38Z（新回饋 3＋舊回報新往來 11，都還沒處理，見接手狀態）；前次 2026-12-24T16:50:00Z（新回饋 0；待處理只剩 FB8dd938、FB0266，等 12/28 開盤）；前次 2026-12-24T15:19:36Z（新回饋 21＝見接手狀態 12 件；待處理 23）；前次 2026-12-24T06:37:45Z（新回饋 0；待處理剩 FB0266）；前次 2026-12-24T05:45:21Z（新回饋 0；待處理 3＝FB7b7d、FB1c68f、FB0266）；前次 2026-12-24T05:20:44Z（新回饋 2＝Muse 模擬倉名單空、13:00 掃描 0 檔，已修標完成）；前次 2026-12-24T03:43:57Z（11:05、11:43 兩次新回饋皆 0；待處理 7）；前次 2026-12-24T02:29:22Z（新回饋 4 筆：回測 benchReturnPct null、模擬倉掃描覆蓋率、run 逾時＝已修標完成；策略準確度檢查＝排進待辦；6 筆重疊回報已標完成；待處理剩 FB0266（12/25 開盤觀察）、FB7b7d 與 5 筆新功能建議）；前次 2026-12-24T01:27:00Z（Muse 16 筆：4 筆錯誤＝換帳號 403、0050 間歇 503、快報試撮 +0%、首頁焦點排行／AI 模擬組合開盤空白；6 筆與進行中的儀表板／主力／可愛畫面重疊＝等兩個 agent 完成後一起標完成；5 筆新功能建議排進接手狀態待辦）；前次 2026-12-24T00:52:00Z（08:30 Muse NVDA／ANT 漲跌幅＝同根因、上線前送出，已標完成）；前次 2026-12-24T00:29:00Z（Muse 3 筆：美股漲跌幅基準少一天×2、KBH 利空背離——同一根因 Yahoo 12/22 日 K 缺漏，已修 `7b41609` 並標已完成；FBb246e3 已不在待處理）；前次 2026-12-23T14:06:00Z（新回饋只有 21:00 Muse「收盤後新聞假背離」已處理 `ee69c56`；待處理僅 FBb246e3 等 Muse 回覆）；前次 2026-12-23T09:15:00Z（17:00～17:05 Muse 3 筆：回測不可回測策略警告、回報分類與提出者、協作流程確認，皆已處理 `35ff295`）；前次 2026-12-23T09:10:00Z（16:45～16:57 Muse 7 筆全部查證屬實並處理：sources 格式、模擬倉 0050 對照、新聞批次、港日股漲跌幅 0%、上櫃收盤後回昨收、逐檔情緒、提醒檢查 38 秒；待處理 0）；前次 2026-12-23T08:27:02Z；更前 2026-12-23T03:10:58Z；前次 2026-12-22T12:53:00Z；更前 2026-12-22T09:46:40Z；更前 2026-11-04T01:04:58Z；更前 2026-10-16T08:58:00Z（Austin「策略無法刪除」已完成）；舊記錄：2026-10-08T06:19:24Z（新站 stock-web-rho 試算表 Feedback 分頁，無新回饋、無待處理；舊站 Redis 的回饋未搬移）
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

### 2026-12-28 01:30：AI 模擬組合規則差異回測（只回測、正式站未改）
- 使用者拿另一套系統的規則文件比對，要求把不同的規則都跑回測並貼布告欄給 Muse。新增 `scripts/backtest/simRules.ts`（100 萬組合帳本、每個變體只換一項、錯開 8 個起跑日看穩健度）與 `simRulesFetch.ts`；`recQuality.ts` 只改成可被 import，改前改後樣本外輸出逐字相同。結果：docs/backtest/2026-12-sim-rules-diff.md、布告欄 BP8a0ab727f09e4638。本站現行規則整理成使用者 Downloads 裡的〈StockWeb 建議卡與 AI 模擬組合：現行規則.md〉。

### 2026-12-27 09:40：投信動向上線＋月前十大抓取修正（`369f1e9` `50f5369` `5b2d046` `5496216`）
- 投信訊號回測不接評分、只呈現資料（見接手狀態）。月前十大：非最新月份只抓到兆豐（ASP.NET 表單要先 postback 切類型與月份），修正並加「少於 3 家投信不寫快取」防呆；API 改只讀快取＋背景補抓。驗證：trustHoldings 測試、tsc、正式站 curl（元大 11 月加減碼、2330 反查）。

### 2026-12-27 08:30：模擬倉明細報酬與回測池公開（`84bee9b`，Sonnet agent）
- FBd3c9：明細報酬改以起始資金為基準、與列表共用 returnPctOf；0050 以建倉參考價（13:30 前開盤、之後收盤）。FBaa81：history 公開 symbols、splitDay、dataLastDay、0050 起訖價、note，手動回測加 endDay 共用 backtestWindow；161.8→168.4 是 0050 日 K 缺 12/24 那根（推算）。驗證：全套 1274 測試（我複跑）、本機讀正式資料算出 0.40／0.27。

### 2026-12-27 08:20：Upstash 減量＋新聞比對（`92d48c3` `e2a0865`）
- Upstash 免費額度超標（指令 70 萬／50 萬、傳輸 8／10 GB）。根因量測：全市場報價表一包 601KB，收盤後仍每 25 秒～2 分鐘重寫；大戶持股 1.36MB、籌碼整包約 300KB。改：cache.ts 超過 16K 字元的快取值 gzip＋base64 存（舊格式照讀）、報價／指數／當日走勢收盤後與週末 TTL 10 分鐘（sessionAwareQuoteTtl，快開盤不拉長）、學習工作完成標記記憶體化。驗證：新測試 upstashQuota.test.ts、全套 1269 測試通過、正式站 market-quotes:TW 已變 133KB。
- 新聞 check（FB6a2816、FB34915）：只有交易日沒有成交時間的報價也能判「成交後才發布」、同則同交易日代號一致、週報／月報不判背離、理由註明「12/24 單日」。驗證：newsCheck.test.ts 新增 3 例。

### 2026-12-26 05:30：輸 0050 拆解（`74d80ce`）
- 做了什麼：recQuality 組合模擬加「空位放 0050」「0050＋大盤濾網」對照，配合真實帳本統計找輸 0050 的原因。
- 為什麼：使用者 12/22、12/26 問為何操作輸大盤、輸 0050。結論：不是資金閒置，是選股≈市場平均、輸給集中在權值股的 0050。
- 驗證：下載後重跑回測三段期間；抓到並修正濾網偷看未來。

### 2026-12-26 04:40：RRG 白話統整＋跨指數連動預測（`45ffa39` `329e034` `0da6856` `6d680f4` `dfb6bc4` `a950863` `88d8dcb`）
- 做了什麼：Muse 12/26 三筆回報——RRG 白話結論與強弱／資金／布局統整；連動關係庫（樣本內外回測）、異動牽動、每日預測不可改帳本、雙方計分比較 API 與 /global 分頁。
- 為什麼：使用者（董峻宏）要求看得懂 RRG、資金往哪跑，以及系統與小奧比預測準確度。
- 驗證：全套 1265 測試、tsc、eslint、build 過；獨立驗證抓到排程時段打不到等問題已修，正式站 curl 複查通過；每日預測寫入待 12/28 觀察。

### 2026-12-25 17:25：手冊逐行依權限（`0e60f52`）
- 做了什麼：手冊內文加 `[[/路徑]]` 行標記，visibleManual 過濾沒權限的行並拿掉標記（手冊頁、教學助手、gen-docs 共用）；網站導覽拆成每項功能一行；空分類標題、沒權限的相關頁面按鈕不顯示。
- 為什麼：獨立驗證發現只有基本行情的帳號仍看得到今日建議、重大新聞等介紹。
- 驗證：manualAccess.test 新增逐行案例；全套 1243 測試、tsc、eslint 通過。

### 2026-12-25 17:30：執行未完成功能（`821afff` `0cea7e2` `ec9c587` `e5e9172` `600b257`）
- 做了什麼：
  - 手冊／教學助手依權限。
  - 兩個新選股條件。
  - 類股輪動加上櫃、標籤避讓。
  - 行事曆手機收合。
  - 管理頁直接管理 AI 金鑰（需求 9）。
- 為什麼：使用者要求把交接紀錄裡的未完成項目做完。
- 驗證：1241 測試、tsc、eslint、build 通過；兩個 agent 各自本機實看並截圖；獨立驗證進行中。

### 2026-12-25 16:20：改權限立即生效
- 使用者回報（附截圖）：「我已經關閉了為何還是有看的到，沒有權限就不該可以看到功能」——管理頁已顯示「沒有系統管理權限」，但導覽列、模擬倉頁仍照舊。
- 根因：proxy 與導覽列用登入 cookie 裡的權限，每 5 分鐘才回資料庫確認。
- 修法：新增 accountChange.ts。管理員改權限、停用、刪除、重設密碼時寫 Redis 標記，proxy 看到標記比 cookie 新就立刻重新確認；每個實例暫存 15 秒，所以最慢約 15 秒、下一次操作就套用。
- 驗證：1221 測試、tsc、eslint 通過；使用者 12/25 在正式站實測取消權限後選單立刻消失（使用者原話：「已經測試，現在選單消失了」）。
- 另外：本機唯讀查正式帳號權限的腳本連線失敗，沒查到該帳號實際存的值。

### 2026-12-25 15:40：AI 問答依帳號權限＋權限總覽 API（`105883b`）
- 做了什麼：AI 參考資料依提問帳號權限決定附不附（aiPermissions.ts 唯一對照），沒附的要 AI 照實說明需開通；新增管理員權限總覽 API；智能清單／提醒設定、關注建議權限修正；不存在網址回 404。
- 為什麼：使用者要求網站看不到的資料，AI 也不能講。
- 驗證：1220 測試、tsc、eslint、build 通過；獨立驗證進行中。

### 2026-12-25 15:20：權限拆成每個功能一項（`7f8662b`）
- 做了什麼：權限依導覽列每頁拆成 20 項；舊帳號自動展開、功能不變；沒登記的路徑只限最高管理員（測試會擋）；首頁、API 說明、API 目錄、跨功能連結只顯示有權限的。
- 為什麼：使用者要能讓別人看不到特定功能；原本「行情瀏覽」一項包了 6 個頁面，而且沒登記的新頁面預設開給所有人。
- 驗證：1216 測試、tsc、eslint、build 通過；獨立驗證未做（用量 80%，列在接手狀態）。

### 2026-12-25 15:05：總經→產業推估、FRED 原始值進 API、金鑰可再顯示、標題說明、圖表滑過（`7d11c81` `c61ec20` `e9c0aa2` `f5995b9` `40ec783` `065c981` `57bbe69`）
- 做了什麼：回測 14 個數據 × 22 個產業，規則產生檔 macroSectorRules.ts 是網頁、API、AI 的唯一來源（嚴格驗證 0 條，只有 7 條參考，誠實標示）；API 回傳 FRED 原始值；金鑰加密存全文可再顯示；兩個 Sonnet agent 完成標題說明與全站圖表滑過。
- 為什麼：教科書關係（油價→汽車／航空等）在 2019 年後不成立，不放寬門檻、改標「參考」。
- 驗證：1211 測試（PowerShell）、tsc、eslint、next build 通過；正式站 /api/global/macro-sector 200、14 個數據無錯誤。獨立驗證（Sonnet）通過：正式站 14 個數據有原始值、6 個 FRED 序列對照官方 CSV 一致；本機畫面 1280／375、金鑰顯示／隱藏／停用／越權（金鑰打 reveal 403、未登入 401）都過；修了產生金鑰提示仍寫「只會顯示這一次」的矛盾。沒驗到：正式站登入後畫面、AI 回答。教訓：Git Bash（d: 小寫）跑 vitest 會整批「reading 'config'」失敗，要在 PowerShell（D:）跑。

### 2026-12-25 13:55：台股休市日＋FRED 金鑰生效＋行事曆等待原因（`37cae44` `76add4f`）
- 做了什麼：證交所休市表成為全站唯一的台股假日來源，開盤判斷、AI 立場與用字、模擬倉盤中掃描、提醒檢查全部認得國定假日；行事曆等待更新附原因。FRED 金鑰在 Vercel 生效，總經 15 項無缺。
- 根因：開盤判斷只看星期＋時間（註解寫「沒有免費假日來源」，其實證交所 holidaySchedule 可用 `date=YYYY0101` 查任一年）；PCE 等待更新是因為沒有 FRED 金鑰。
- 驗證：1190 測試、tsc、eslint、build；正式站 macro／calendar 用服務金鑰實查；獨立驗證（Sonnet）通過，AI 實際回答未驗（本機無 AI 金鑰）。

### 2026-12-25 00:55：Muse 12 件需求做完 11 件（`c4aa92a`～`239fdfe`）
- 做了什麼：全球市場／原物料／總經／行事曆／跨資產連動、儀表板利多利空與資金流向、個股「為什麼這樣判斷」、新策略自動跑 3 年歷史回測、合併判斷帳號（需對方同意、預設唯讀）。第 4 件等 12/28 開盤驗收。
- 根因：獨立驗證抓到加權 1 週顯示 +3.18%（實際 −0.59%），因為 Yahoo 缺 12/24 日 K，大盤條件也停在 37,271；改用證交所補上 38,040，並升下游快取。
- 驗證：1176 測試、型別檢查、build 通過；本機兩個測試帳號走完申請、同意、代下單、解除；獨立驗證沒有越權，4 個小問題已修（`a570540`，1177 測試）；正式站讀取類 API 逐一核對。

### 2026-12-24 14:55：布告欄、收件匣、回報往來時間軸，並修獨立驗證的 5 個問題
- 做了什麼：開發端、AI 代理、管理員共用的布告欄（公告／提問／提案／決定／進度，可回覆、各自記已讀）；代理第一支 API 就看得到待辦；回報保留完整往來。
- 根因：原本只有回報看板，沒地方公告或提問；退回重改後舊的處理說明會被覆寫；代理在已完成的回報留言時檢查腳本不會列出來。
- 驗證：全套 139 檔 1119 測試、build；本機瀏覽器（375／1280）操作發文、回覆、置頂、結案、留言，並用測試 API 金鑰走代理視角，全部通過。

### 2026-12-24 14:35：伺服器警示、河流圖、ETF 折溢價、策略成績標示（`c85fb22` `37f1b23` `95323c7` `27cc150` `f675b90` `709a8f3` `80da4e0` `b29558d`）
- 做了什麼：伺服器警示（不用開網頁也檢查、留觸發紀錄）、個股頁本益比／殖利率河流圖、ETF 溢價 2% 警示、提醒頁標示每個策略過去準不準與矛盾時的綜合判斷、焦點排行空表自動重試。
- 根因備註：河流圖收盤價原本每檔打約 60 次證交所月表，會讓整站報價被限流，改成 FinMind 一次抓 5 年；警示紀錄清理原本只在法人時段跑，沒人設法人規則就不會清，改成每天第一次檢查時清。
- 驗證：全套 138 檔 1107 測試、型別檢查、build 通過；正式站估值與 ETF API 實測 200；獨立驗證進行中。

### 2026-12-24 13:50：整合三個 agent＋Muse 模擬倉兩筆錯誤（`5af220d` `34766a6` `c44bb99` `a6449a2`）
- Muse 回報 13:00 模擬倉掃描 0 檔、名單空誤報「抓不到日K」：根因是全市場報價表冷啟動整批失敗回空表、被當成 0 檔符合 → 不到 300 檔時等殘缺快取（3 秒）過期重抓一次（共用 `getMarketQuoteMapRetryOnce`／`MARKET_MAP_RETRY_WAIT_MS`），仍不足記成來源失敗；名單空寫明原因、記 scanned=0 檢查紀錄；screen 加 emptyNotes。熱力圖同根因附 note。
- 整合市場熱度、事件行事曆、回測強化到 API 目錄（catalogVersion f809ca48b17e）、操作說明、導覽下拉、預熱；chipsHistory 當天表改 1 小時（共用 dayDataTtl）。全套 1044 過、build 過；獨立驗證（Sonnet）通過。

### 2026-12-24 10:45：儀表板獨立驗證通過＋法人快取、比較指數、回測基準、模擬倉盤中掃描（`5d083f0` `6940393` `b94bd7a` `c4a1fa7` `84cffe6` `14b1267`）
- 獨立驗證 agent 驗正式站兩支 indicators API（散戶多空比自己用期交所 OpenAPI 算、融資使用率、推薦度交叉核對）與本機畫面（儀表卡、吉祥物、台指期兩列、手機無橫向捲軸）全部通過。
- 12/23 三大法人合計 −32.0 億≠證交所 −49.49 億：當天初版被當定稿快取 7 天 → 當天資料只快取 1 小時、key 升版；正式站已 −49.5 億。
- Muse 回報：回測 0050 最後一天缺根讓 benchReturnPct=null → 取最近一根；模擬倉盤中每檔單抓報價太慢（30 檔掃 7 檔）→ 先批次抓報價、覆蓋率不到一半註明不可靠；延遲報價不補今天的 K。全套 975 過，新增測試 4 檔。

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
