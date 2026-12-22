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

## 接手狀態（CLAUDE.md 規則十；最後更新 2026-12-22 17:05 台北）

**12/22 使用者新需求（逐條，原話節錄；全部是累加）：**
1. ✅（`afef20a`；正式站煙霧測試 12/22 16:25 通過：壞金鑰 401、範本 10 個、新聞與回報看板 API 正常、說明頁未登入會轉登入頁）「加入 muse 建立帳號操作，一邊操作一邊回報問題……將功能都開放成 API，muse 要串接，他直接將問題寫回系統，然後他會排程查詢新聞資料寫入資料庫，然後資料庫也要比對資料，做出判斷……現在先把 API 完成，我先複製給 MUSE 讓他自動登入」＋「需要有操作手冊跟 API 使用，請參考 FonegleWeb」＋「API 要可以操作網頁，尤其是模擬策略那邊」。**待使用者做**：右上角「👥 帳號與權限」建 Muse 帳號（勾「API 串接」＋行情、AI 問答、今日建議、AI 模擬組合、評等看板、模擬倉與策略）→「⚙️ 帳號設定 → 🔌 API 與 AI 串接」選 Muse 產生金鑰 → 複製提示詞給 Muse。Muse 第一次呼叫成功後＝正式站金鑰流程驗證完成（本機已全流程實測）。
2. ⏳ 未開工：「回去跑 20-30 年前數據一路跑來，然後看新聞、市場型態、市場心情等各種指數、黃金、債券、各國國債、加密貨幣、石油、原物料、那斯達克等各種指數，需要做出數據跟比對，然後依照這些去判斷推測風波」。零花費限制：資料源只能用免費的（FRED 已有免費金鑰、Yahoo 歷史日 K、Stooq 等，開工前查證）。
3. ⏳ 未開工：「參考 FonegleWeb 建立一個試算表程式碼，存進歷史數據跟回饋資料，API 進入後可以抓這些資料，系統本身也可以因為這樣觸發 Claude 重新修改專案後發布 git……每版優化都需要有紀錄 LOG，然後 API 使用等紀錄也需要，API 沒有刪除功能所以不能刪除紀錄，另外資料庫也要參考 FonegleWeb 要有紀錄資料庫用量、備份等能力」。規劃：Redis 仍是主資料庫（10/08 使用者嫌試算表太慢才換掉），試算表當「只增不刪」的紀錄庫（歷史數據、回饋、API 呼叫紀錄、版本紀錄）＋用量統計＋定期備份到雲端硬碟（照 FonegleWeb 的 dbStatus_／dbBackup_）。自動修改發布：GitHub Actions＋claude-code-action 用訂閱的 CLAUDE_CODE_OAUTH_TOKEN（已查證可行，不需付費 API 金鑰，但會用到使用者的訂閱額度）。**使用者 12/22 決定：「回報觸發＋每日巡檢」**（Muse 回報→網站通知 GitHub 啟動 Claude 修，多筆合併一次；另每天固定巡一次補漏；測試沒過不推送）。需要使用者執行 `claude setup-token` 並把憑證存進 GitHub Secrets（做好 workflow 時再請他做）。下一步就做這項＋試算表紀錄庫。
使用者 12/22 總結方向（原話）：「結論就是要做一份自我優化雙 AGENT 互相監督 muse 操作，Claude 修改 git 的橋樑製成的網站」——第 1 項是橋的第一段，第 3 項是自動觸發 Claude 修改發布的那段。
5. ✅（`880be17`）「此功能我希望可以在設定頁面中開關（唯獨系統管理員可以）」→ 帳號設定頁「🛠 系統開關」：暫停整個 AI 代理 API、自動修改發布（預設關）。
6. 「請開始大改操作流程，目前是因為我數據常常不穩定，AI 抓的資料也是會錯誤，所以我需要多方比對，自我訓練，另外參考 FonegleWeb 專案中的 AI 排序」＋「預測資料非常不準確，即時資料超級不及時並且推薦清單感覺是推薦超多，成功率不高，就 1-2 個成功暴漲，但是其他賠很慘，導致總數依然非常不准」＋「請統整我今天需求一次做優化修改」。
   - **診斷（12/22 16:15，rec-ledger 648 筆，10/15～12/22）**：20 日勝率 AI 22.7%（平均 −9.57%）、共振 30.4%（−8.67%）；同期 0050 約 −15%，相對 0050 超額僅 +0.9～+1.2%；最差單筆 −45～−52%（停損沒落實，只有 57% 紀錄有停損價）；去掉最好 5% 後平均 −12%；AI 名單每天新增平均 7.7 檔、最多 38 檔；大盤下跌時仍推買進。
   - **12/22 16:20 派工（四個平行，每個只動自己的檔案，都不改 PROGRESS.md，由 main 彙整）**：
     - A（Opus high）推薦品質：少而精、停損落實、大盤轉弱降檔、自我訓練；先回測（樣本內＋2022～2024 樣本外＋rec-ledger）證明比現行好才上線，改提示詞要跑跨模型評測。
     - B（Opus medium）資料多方比對＋即時性量測＋AI 排序（照 FonegleWeb：多組／多金鑰／多模型排序、當日額度用完自動跳過到重置、每把測試、依實測表現自動排序；管理頁新分頁）；AI 流程改動要跑跨模型評測。
     - C（Sonnet medium）紀錄庫（新的試算表 Apps Script，只增不刪：API 呼叫紀錄、版本紀錄、歷史數據與回饋備份；API 只能讀不能刪）＋資料庫用量與備份（照 FonegleWeb dbStatus_／dbBackup_）＋自動修改發布 workflow（回報觸發＋每日巡檢、依系統開關、測試沒過不推送）。需要使用者：建新試算表並部署 Apps Script、`claude setup-token` 存 GitHub Secrets、Vercel 加 GitHub dispatch token。
     - D（Sonnet medium）20～30 年總經／跨資產歷史資料（只用免費來源）＋對台股的比對與風險預測回測報告。
     - 四個都在 16:25 前派出，時限 150 分（約 18:55 前回報）；main 用 Monitor 每 5 分心跳。agent 沒回報時先 SendMessage 詢問，10 分鐘沒回應就停掉、只重派未完成項目。各自未完成的 patch 在 scratchpad\A～D\。
     - B 16:22 回報：這台裝置的 .env.local 沒有 GEMINI／NVIDIA／GROQ 金鑰，跨模型評測本機跑不了 → 排序設計成「沒有自訂、沒有統計時順序與現在逐項相同」，評測延後。**待使用者**：提供 AI 金鑰到這台的 .env.local（或用 vercel env pull），才能補跑評測（A 若改提示詞也需要）。
7. 使用者 12/22 16:27：「完成之後要告訴我該如何處理我該入哪些，要串接哪些才能正式開始」→ 四個 agent 全部完成、驗證後，main 要寫一份 docs/正式啟用清單.md（照順序、每一步在哪個畫面、要填什麼、做完怎麼確認），並在回覆裡給精簡版。已知項目：Muse 帳號與金鑰、AI 金鑰補到這台 .env.local（評測用）、claude setup-token→GitHub Secrets（CLAUDE_CODE_OAUTH_TOKEN、SERVICE_API_KEY、CRON_SECRET）、GitHub fine-grained token→Vercel（GITHUB_DISPATCH_TOKEN、GITHUB_REPO）、新試算表＋Archive.gs 部署→Vercel（ARCHIVE_GAS_URL、ARCHIVE_GAS_SECRET）、帳號設定頁打開「自動修改發布」；C 的報告會補齊。
   - D ✅ 已完成（`11e3212`、`39f943e`）：1997 起 27 序列免費資料；跨資產預測力小（27 特徵 logistic 測試 AUC 0.536 過擬合）；有效的是加權跌破 200 日線降級（2016～2026 減碼 50%：回撤 −33.8%→−25.3%、夏普 1.06→1.15）與 20 日波動 ≥ 訓練期 80 分位（約 29%）減量；12/22 濾網全亮。已轉給 A 驗證。
8. ✅ B 完成（`8271418`；全套 vitest 876 個、build 通過；main 抽查正式站 /api/news-feed 第一頁已有鉅亨網、Yahoo股市來源；寫入社群貼文的正式站驗證待使用者建 Muse 的 swk_ 金鑰後，用 GET /api/agent/news?channel=social 確認 corroboration 欄位；AI 問答大盤段尚未接 Muse 項目；mops t05sr01_1 回 302 不接）：使用者 12/22 17:00「然後網路資料不只有現有的，應該多去開發搜尋，另外要能夠讓muse寫入，因為她可以更快看到meta資料，寫入後就可以一起參考新聞」（main 解讀「meta資料」＝Meta 平台社群貼文）。內容：①多來源新聞轉接層（觀測站重大訊息、鉅亨、Yahoo RSS、Finnhub；只用免費免金鑰）；②AgentNews 加 channel／platform／author，社群去重，程式判斷是否有佐證；③新聞頁標示 Muse 寫入；AI grounding 接 AgentNews 用系統開關 museNewsInAi 預設關（本機無 AI 金鑰，跑完跨模型評測才開）；新聞不進評等分數。
   - 進度：A 2/5（停損改近端移動：AI 名單平均 −7.17%→−3.38%；只取前 5 名 20 日 −8.5%→−3.0%）；B 已推 `fb88998`（AI 排序回歸修正：以 isConfigured 為準）、`e09e65b`（多方比對、/api/agent/data-check）；main 推 `2b2ad68`（docs/正式啟用清單.md，PAT 只需 Contents 讀寫已查證）。
   - 17:20 B 第一輪完成（`9de52d5` `fb88998` `e09e65b` `bc20469`；main 抽查正式站 data-check 2330 一致）；17:22 喚醒 B 開工需求 8（時限 120 分）。**排定：12/23 09:30～10:00 main 跑** `py scripts/measure-latency.py --symbols 2330,2317,6488 --rounds 30 --interval 40`，cacheAgeSec 中位數＞10 秒就把台股盤中單檔報價 TTL 25→10 秒（quote.ts）；upstreamLagSec 大則不調。待補跑：跨模型評測（docs/eval/2026-12-ai-order-plan.md，等使用者補 AI 金鑰）。B 建議雷區（MIS 收盤後 tlong=14:30、tpex 首抓 20 秒、isConfigured 為準）收尾時補進索引。
9. 使用者 12/22 17:40 決定（原話）：「API就先留空，讓系統管理員建立，現在應該只有右下角機器人會使用LLM，之後再新增跟順序等」「目前應該有填一把放在伺服器上了」→ 本機 .env.local 不補 AI 金鑰、不用 vercel env pull；跨模型評測延後到管理員補齊金鑰（正式站目前一把 Gemini）；museNewsInAi 維持關閉。main 已告知：LLM 實際用在 AI 問答（ask.ts）、今日建議／明日操作說明（actionBrief）、每日快報（brief）、新聞摘要（newsfeed）、教學助手（helpAnswer）、AI 模擬組合檢討（simPortfolio/review）。⏳ 之後再做（使用者說之後再新增）：管理頁讓系統管理員直接輸入／新增 LLM 金鑰並排序（參考 FonegleWeb 瘋菓管理系統/js/pages/api-keys.js；目前「🤖 AI 排序」只能排序與測試環境變數裡的金鑰，不能在頁面輸入金鑰）。
10. ✅（`b5987de`）使用者 12/22：「個股頁也加新聞區塊」→ 個股頁「相關新聞」（newsExtras.getStockNewsItems：多來源＋Muse 寫入該檔，5 分鐘快取，Suspense 串流；來源標示抽成 NewsOriginBadges 與新聞牆共用）。驗證：tsc、eslint、newsSources＋crossEntry 測試 32 個通過；正式站 /stock/2330 出現鉅亨網、Yahoo股市、官方重大訊息，/stock/AAPL 有新聞。
4. ⏳ 未開工：新聞接進 AI 問答／評等（要先跑跨模型評測與回測）；「為何操作還是輸大盤、輸 0050」要用 /scoreboard、rec-ledger 實際數字分析（這次沒分析）。

**10/16 17:00：使用者需求全部完成（含策略搜尋第一版策略、教學助手、Austin「策略無法刪除」修正 `821f622`）。排定觀察已確認（17:05 查 Redis）：14:40 推薦紀錄每日排程有跑（`done:2026-10-16`、當日新增 19 筆、持有中 共振 14／AI 48）；Austin 智能清單 10:00、12:30 兩輪都有自動跑（掃 299／311 檔、清單 196 檔）。剩下：第一版策略範本（`c1fd65c`）正式站外觀尚未另行驗證。**

**10/15 進行中（使用者原話：「我希望增加一個統一、一次看本次推薦等，不然要依直切來切去很困擾，而且容易看不懂；另外要增加一個歷史回顧圖表，請記住現在推薦的買點、價格等資料然後我會定期檢查看是否照建議操作會賺錢。另外開一個模擬，用策略回顧之前的功能，看能回顧多少，拉到1-3年前查看是否照策略會賺，然後要寫一個指標策略，我之後就可以直接取用，因為也不知道現在AI推薦適用甚麼策略推薦」）。四件，依序做、各自 commit＋push：**
1. ✅（10/15 正式站驗證通過；共振股與每日收盤價待 14:40 後排程確認）推薦紀錄＋歷史回顧：記錄每次進入推薦名單的股票（來源、日期、推薦價、買點區間、停損、評等字樣），收盤後每日記錄收盤價路徑；/review 頁顯示明細、勝率／平均報酬／對照 0050、累積走勢圖。
2. ✅（10/15 正式站驗證通過）「本次推薦總覽」頁：一次看 AI 建議名單、技術訊號共振股、提醒訊號股、AI 持股，每檔標來源徽章，可依來源篩選。
3. ✅（程式完成、待正式站驗證）策略回測（1～3 年）：用日K逐日跑策略，只有日K類指標誠實（籌碼／基本面／本站評等無歷史→標示資料不足），隔日開盤成交，對照 0050，顯示報酬／回撤／勝率／交易明細。
4. ✅（程式完成、待正式站驗證）策略範本庫：把 GPT 建議的 6 套基礎策略＋「AI 推薦風格」近似策略做成範本，使用者按鈕一鍵建立到自己帳號（含需要的參考指標）。
每完成一件就更新此節。
**10/16 01:00 狀態：10/15 使用者的全部需求（推薦紀錄／回顧、推薦總覽、策略回測、策略範本、ETF、AI 策略、智能清單、推薦主從說明、RWD、全站檢查修正）都已完成並在正式站複查通過，已回覆使用者「更新完成」。**
- 只剩白天的排定觀察（程式已有測試，實際運作要白天確認）：①10/16 14:40 推薦紀錄每日排程（共振只記多方前 10、AI 紀錄補收盤價、被擠出的不出場）——看 /api/rec-ledger 或 Redis `rec-ledger:v1:done:2026-10-16`；②盤中型模擬倉 11:30／13:00 兩輪（目前沒有使用者開盤中型模擬倉就不會跑）；③智能清單排程要有帳號開啟才會跑（使用者自行設定）。
- 下面是 10/15 20:58 的舊重點（待做①②已完成）。

**10/15 20:58 接手重點（5 小時用量 98%，00:10 重置；重置後從這裡接）**
- 全部需求程式都已完成並 push（最後 f528430）：推薦紀錄／推薦回顧、推薦總覽、策略回測、策略範本、ETF、AI 策略、智能清單、推薦主從說明、手機卡片版面、全站檢查回報的 12 項修正。
- **待做（重置後依序）**：①派 1 個 Sonnet 複查 f528430 的修正（正式站）：/overview 共振只剩多方、提醒徽章「轉弱」、「買＊」說明；/highlights 成交量榜不再全是 ETF；/search 產業 ETF 仍可用；/portfolio 桌機 1280 不溢出；手機 390 策略分頁只剩一排、展開按鈕不擠；/strategies/smart 有本站建議欄、同時勾 AI 策略＋均線多頭排列時符合數接近只勾均線的結果且訊息寫「這次算 60 檔、其餘下次輪到」；/sim 建立模擬倉有「🧠 我的智能清單」來源；策略測試結果用語。暫時帳號用完要刪（不可動 Austin、Andy1118、zzverify3、Vivi）。②複查通過後回覆使用者「更新完成」並附網址。
- **排定觀察**：10/16 10:00 與 13:40 智能清單排程是否自動更新（warm-cache 紀錄 `smart lists`）；10/16 14:40 推薦紀錄每日排程（共振只記多方前 10、AI 紀錄補收盤價、被擠出的不再出場）；盤中型模擬倉 11:30／13:00 兩輪。
- 使用者決定：AI 模擬組合下單時點 09:30／11:00／12:30（不做每 20 分鐘）；推薦紀錄保存一年。

**10/15 14:12 使用者新增（累加，不取代；原話：「等等3、4跑完之後幫我增加策略庫的功能，AI策略，把AI的策略都顯示，然後可以自己加減，這樣就可以真正優化策略成為自己的。然後另外新增一個功能如圖在通知提醒的地方增加清單『我的智能清單』的選項。我的智能清單是依照策略選股，此區是找全市場符合的條件，一天更新2次(自訂時間)，可以一直增加名單，但是如果不符合策略條件也先不刪除，但是需要備註指標不在策略中，然後一周內都沒有排回名單中就刪除這檔標的，這麼鬆散的原因是可以擴大可能的名單資料，然後再用提醒通知來做塞選真正需要的提醒。讓此系統更全面更完整，推薦得更有依據更準確還可以回顧驗證。另外還發現ETF似乎都沒抓到，剛剛搜尋00406A，發現抓不到?請檢察。完成後請檢察整個網站是否有不合理的地方，像是現在推薦股票就散落各地，然後推薦的還都沒有重複，不知道到底以誰為主。順便檢查全功能BUG並優化修改」）：**
5. 驗證 3、4：範本、回測 1／3 年、警告、錯誤代號已通過（agent 14:25 回報；之後撞額度中斷，暫時帳號已由主 agent 清除）；14:40 推薦紀錄排程已確認有跑（0050 收盤、AI 紀錄 30/34 有當日收盤）；手機寬度與 /review 共振股篩選待補驗。
6. ✅（已修，待正式站確認）ETF 抓不到（搜尋 00406A）：查搜尋／代號判斷／股票清單是否漏 ETF（含 A／B／L／R／U 結尾代號），修好並驗證。
7. ✅（程式完成、待正式站驗證）策略庫「AI 策略」：把本站綜合評等的完整判斷拆成可見的條件（各面向、價位框架、追高防護…），可一鍵複製成自己的策略再自行加減條件。
8. ✅（程式完成、待正式站驗證）「我的智能清單」：選策略、全市場（流動性足夠的台股）掃描、一天 2 次自訂時間更新；符合就加入、不符合先保留並註明哪些條件不成立、7 天內沒再符合就移除；即時提醒「追蹤哪些股票」新增此選項。
9. ✅（21:00 檢查回報、問題已修，待複查）全站檢查（使用者明確要求）：推薦來源散落各處、彼此不重疊、不知道以誰為主→釐清主從並在畫面標示；全功能找 BUG 並修正優化（派 agent 分區檢查，回報後修）。
**10/15 11:20 狀態：四件程式全部完成並 push（486c04f、da1d46b、3b2057a、434a491）；1、2 已正式站驗證通過。5 小時用量 87%（14:10 重置），所以 3、4 的驗證排到重置後、且等 14:40 推薦紀錄每日排程跑完一起驗：**
- 待派 1 個 Sonnet 驗證（14:45 後）：①/strategies 的「📚 策略範本」一鍵建立 AI 推薦風格・技術版＋MACD 趨勢轉強，策略與指標正確、重建不重複指標；②/strategies/backtest 用 AI 推薦風格・技術版跑 10 檔（預設名單）1 年與 3 年，回報總報酬、0050、年化、回撤、勝率、耗時（冷／熱）；含籌碼範本時顯示「沒有歷史資料」警告；③GET /api/rec-ledger 有 source=momentum 紀錄、AI 紀錄的 path 有 2026-10-15 收盤；warm-cache 紀錄 `rec ledger daily` 為「已更新…」；④手機 390px 兩頁不溢出。
- 其他待驗證：盤中型模擬倉 11:30／13:00 兩輪（10/14 只驗到 10:00）。

（以下為 10/8 的舊內容，保留供查）

**10/8 晚**：第二輪 Sonnet 補驗（策略／模擬倉／疊圖／提醒完整流程＋名詞修正複驗）進行中，中斷就重派。
**10/8 傍晚**：來源複選、提醒鬧鐘、即時五檔、疊圖十字線皆已驗證上線。待辦：①盤中確認五檔每 5 秒刷新與 5 秒提醒實際運作（10/9 開盤後）；②刪除臨時帳號 zzverify3（UserId 在 scratchpaderify3.json；帳號內還有驗證留下的指標「收盤價站上 20 日線」IN2d0f702fd04e4a、策略「驗證疊圖用」ST3479f7004d4b46，驗證 agent 刪除時被權限擋下，待使用者同意後整個帳號一起刪）。之後刪 zzverify3（UserId 在 scratchpaderify3.json）。

**待辦（2026-10-08 下午）**
1. 使用者要再部署一次 Apps Script（readKeys／upsert／deleteWhere；即時提醒存設定與永久紀錄寫入都需要），部署後複查：即時提醒存設定、RatingLog 等分頁有寫入。
2. 收盤後（14:30 以後）跑 /api/cron/backfill-volume-history?market=TW 分頁回填成交量歷史（盤中跑有讓 Vercel IP 被 TWSE 限流的風險），讓 5 日均量／當週／當月篩選可用。
3. cron-job.org 預熱網址改 stock-web-rho（選做）。

**新方向（2026-10-07 下午，使用者在新裝置／新 GitHub 帳號 OMG8787 接手）：重構整個框架**
- 使用者原話：「我需要重構整個框架」「幫我先去讀取 D:\claude\FonegleWeb 框架，我要將網站改成這樣，可以自由選擇登入。管理員可以看到登入狀態，不同使用者有不同權限、策略、功能等。先幫我把網頁改成這種框架，之後會再開一個試算表」「發布的部分可以先暫緩，我要先改好程式碼」。
- 使用者決定：混合式（股票功能留 Next.js＋Vercel，帳號／權限／登入紀錄改用 Google 試算表＋Apps Script）；**一定要登入才能用**；**只有管理員能開帳號**；先寫好 Apps Script，試算表之後使用者自己建。
- 第一階段（帳號制框架）已完成，見工作日誌 2026-10-07（晚）～（深夜）。試算表已建好並驗證。**10/7 23:50 已完成**：Apps Script 新版已部署、Vercel 已補 AUTH_GAS_URL／AUTH_GAS_SECRET 並重新部署，正式站 stock-web-rho 回應「需建立第一個管理員」。**待使用者**：⓪把新版 gas/Code.gs（策略相關新表、通用表名）貼進 Apps Script 並部署新版本；①用 ADMIN_SETUP_CODE 建第一個管理員；補舊專案的 AI／Redis／資料 API 金鑰（Redis 未設時登入確認是同步的、會卡）；舊站停用與否待決定（值在 .env.local）與舊專案的 AI／Redis／資料 API 金鑰，Redeploy，用 ADMIN_SETUP_CODE 建第一個管理員；新正式站網址待使用者提供（CLAUDE.md 規則三的網址要跟著換）；②決定「投資策略」各選項要怎麼影響 AI 建議（目前只記錄與顯示）；③發布：GitHub 改用 OMG8787/StockWeb 後 Vercel 未連動（舊專案綁 hj110b13-Andy/Stock-web），使用者說先暫緩。
- **安全待辦**：OMG8787/StockWeb 是 public repo（金鑰掃描全部歷史未發現外洩），建議改 Private；舊正式站的預設密碼與 `site_unlocked=granted` 偽造 cookie 漏洞會在新版部署後消失。
- 本機開發：沒設 AUTH_GAS_URL 時用 .cache/auth-dev-store.json 當假資料庫；這台電腦沒有 .env.local（check-feedback.py 等腳本目前無法執行；新版腳本改用 SERVICE_API_KEY，舊正式站不認這把金鑰）。

**進行中（舊，10/7 14:25 前）**
1. 消融實驗與權重最佳化（Opus，`0fb5360` 工具已提交）：切分 A＝訓練 2024-10～2025-06／驗證 2025-08～2026-01／測試 2026-03～2026-08；B＝訓練 2022～2023／驗證 2024-02～2025-06／測試 2025-08～2026-08；樣本外 2022～2024 最終測試。結果至今：A、B 門檻版搜尋在驗證集都選回「現行」（A 訓練好、驗證變差；B 弱市段買進占比 6% 低於事先定的 8%）。事先登錄假設 H1「大盤 60 日<0% 不買」待測試段一次評估。本益比／殖利率歷史下載中（FinMind，約 1.5 小時），之後做加權版。中間結果 scratchpad\ablation\，報告 docs/backtest/2026-10-ablation.md（可能仍是草稿）。**若被中斷：用 SendMessage 接續同一 agent，或照報告與 scratchpad 接手。不改正式程式，除非通過事先寫死的上線條件。**

**今天（10/7）已完成上線**
- AI 問答根因全面修（classifyQuestion 單一題型、概念篩選、編價防線）；四入口現價；盤中跌破先警示；MIS 報價唯一快取鍵（中位 21 秒，剩餘為來源本身）；三項小修（買進日不標估、營收月增率、00631L 對照）；回報待查 A（RSI 條件名單、MACD＋KD 同時即將交叉、死亡交叉說明、法人日期註記、法人表 15:00～17:30 快取 10 分）；**RSI 改券商 Wilder 版**（`0877639`）；**盤中用即時價補今日K線算指標**（`fb94f6c`、`034ac57`，getChartLive 單一入口，價位框架／追高／翻轉確認日／量能比排除盤中那根）。

**排隊中（依序；用量重置後再派，一次 1～2 個 agent）**
1. 確認機制首日特例：沒有前一交易日狀態時，用當天較早的評等紀錄當前狀態（緯穎案例）。
2. 盤中內外盤（買賣數量）每 30 秒記錄（使用者 13:03），累積資料後才回測是否計分；先估 Redis 指令數。
3. 籌碼可能被操作的反向／背離訊號評估（使用者 11:45），回測有效才納入。
4. 評測兩個固定失敗項改成程式檢查：技術篩選推了沒評等的股、「這幾檔」一檔結論與評等不符。
5. 伺服器端對話記憶（跨裝置、「你之前不是這樣說的」回推與勝率評分、納入學習）。
6. 走勢相似度搜尋。
7. 從使用者 👍 的回答挑 few-shot 範例。
8. /portfolio 成效區多兩格後排列略不齊（小瑕疵）。
9. ~~action-brief-ai 版號~~：使用者 10/7 決定不升版，等定時重寫自然更新。

**排定的觀察／檢查**
- 每則使用者訊息：check-feedback.py＋check-rating-log.py；上次檢查時間記腳本實際執行當下的 UTC。
- 2026-10-07 15:00 後：法人表是否換成當天資料（chipsPublishWindow）；14:35 模擬組合盤後結算。
- 2026-10-08 盤中：①台積電 KD／RSI 與券商 App 對照（scratchpad\indep.py 2330 用 /api/chart 末根 live 獨立算）；②報價資料年齡開盤時段再量（今天收盤前中位 21 秒）；③模擬組合五檔成交／漲跌停；④冷快取第一問「算不出名單」是否還出現。
- 2026-10-06～10-10：首頁是否還標「較強模型額度用完」。
- 每週：評等成績對照 CLAUDE.md 基準（RSI 換版後 20 日 +1.07% t 1.93）。
- 仁寶(2324) 一年日K 2026/3 底缺口待查。

**暫不做（使用者 10/6 晚指示）**：法說會／供應鏈／期權資料、到價提醒接 LINE、Google 登入跨裝置同步（含已賣出紀錄）、CRON_SECRET。

**使用者已做的決定**：Claude API 程式碼保留但不啟用；不另開正式站金鑰疊額度；本機獨立 Gemini 金鑰＋GEMINI_PREMIUM_LOCAL=true；KD 與 RSI 都改券商算法；盤中用即時價當今日K線算指標（結論保護照舊）；回報每 5 分鐘附實際進度；移除回答結尾固定免責句。

**環境注意**：VSCode 擴充版讀不到用量 %，使用者會口頭告知；多個 agent 平行約 1.5～2 小時撞 session 上限。本機 IP 易被 mis.twse／TPEx 擋（併發評測），評測一次只開一個程序；Gemini Lite 本機金鑰 10/7 額度已用完。

## AI 回饋檢查紀錄（CLAUDE.md「AI 回饋自動檢查」）

- 上次檢查時間（UTC）：2026-12-22T08:27:06Z（0 新／0 待處理）；前次 2026-11-04T01:04:58Z；更前 2026-10-16T08:58:00Z（Austin「策略無法刪除」已完成）；舊記錄：2026-10-08T06:19:24Z（新站 stock-web-rho 試算表 Feedback 分頁，無新回饋、無待處理；舊站 Redis 的回饋未搬移）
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

### 2026-12-22：AI 代理 API（給 Muse 自動登入操作）＋操作手冊與 API 使用說明（`afef20a`）
- 做了：`swk_` API 金鑰（只存雜湊、可停用、可讀可寫／只能讀取；新權限 37「API 串接」），proxy 驗證後把 cookie 換成該帳號身分，所以既有 59 個 API（含模擬倉與策略全部操作）不用改就能用；`/api/agent` 目錄、`/api/agent/issues` 回報看板（Muse 回報→開發者修→Muse confirm／rework，開發者可用 `scripts/agent-task.py` 指派任務）、`/api/agent/news` 新聞寫入（代號、背離 ±3%、舊聞由程式比對）；帳號設定頁產生金鑰並複製已填好的提示詞；`/help/api`；`docs/API使用說明.md`、`docs/網站操作手冊.md` 由 `scripts/gen-docs.ts` 產生。做法照 FonegleWeb。
- 驗證：tsc、build、全套 794 測試（新增 12 個）；本機（`.env.local` 暫時改名，只用 `.cache` 模擬資料庫）用 curl 實測 18 項：目錄、壞金鑰 401、禁止路徑 403、唯讀金鑰寫入 403、無權限 403、範本建策略、建模擬倉、下單成交、回報與留言、新聞比對與去重、說明頁、未登入 401。順修 actionListLog 測試寫死 10 月日期造成的時間炸彈。

### 2026-10-16：策略刪除錯誤訊息改顯示在卡片下（Austin 回報「策略無法刪除」）
- 查證：Austin 要刪的策略還被模擬倉使用，伺服器刻意擋下（409），但錯誤只顯示在長頁面最上方，按刪除的位置看不到，像沒反應。改成在該策略卡片下顯示原因＋「前往模擬倉」連結；刪除成功時同步從即時提醒追蹤策略與智能清單策略移除（清單沒剩策略就關閉）（`821f622`）。驗證：tsc、vitest 782 全過、build 通過（小修正自驗）。同時把 10/08 以前的工作日誌搬進 archive，並補 5 條雷區索引。

### 2026-10-16（凌晨）：策略搜尋完成——第一版策略

正式站排序規則（成立條件數、同分依代號）重跑後的最終結果（docs/backtest/2026-10-strategy-search.md，scripts/strategy-search/run.ts）：**第一版＝收盤創 60 日新高＋成交量 ≥ 20 日均量 1.5 倍就買；收盤跌破 60 日線賣；停損 8%、不設停利**。訓練 2023-10～2025-10：+101%（回撤 −19%）vs 同批買進持有 +55%（回撤 −34%）；測試 2025-10～2026-10（沒看過）：+178%（回撤 −20%）vs +114%（回撤 −31%）。分層：大型、中型回撤約減半（中型報酬也較高；大型測試期報酬低於買進持有），小型沒有優勢。條件平均效果：突破新高、KD 黃金交叉＋量增、跌破 60 日線出場、不設停利較好；RSI 超賣、KD 低檔、MACD／均線黃金交叉、跌破 10 日線出場較差。現有範本多數回測不理想（AI 推薦風格・技術版 訓練 −3%、回撤 −38%）——範本卡片已加「📊 回測」實測數字，並新增範本「第一版策略・放量突破 60 日新高」（6927af8 寫的突破 20 日版本已改為這版）。限制：倖存者偏差、只用日K、不含股息、測試期一年大多頭。待辦：用模擬倉／智能清單實際追蹤第一版。

### 2026-10-16（凌晨）：策略搜尋（第一版策略）進行中＋教學助手修正

使用者：「讓 AI 推斷策略、用各種策略操作比對歷史資料驗證……我想先看第一版策略，到底要用哪些指標」——之前只做了工具（回測、範本、AI 策略拆解），**沒有做過系統性的策略搜尋**。新增 `scripts/strategy-search/run.ts`：198 檔（大／中／小型分層抽樣、排除 ETF）Yahoo 5 年日K，1,536 個組合（進場 8 × 過濾 0～2 個 × 出場 4 × 風控 3），全部用正式站 evaluateIndicator（最近 250 根）＋runSimDay，訓練 2023-10～2025-10 挑、測試 2025-10～2026-10 驗證，報告 docs/backtest/2026-10-strategy-search.md。結果：訓練期第 1 名＝突破 20 日新高、跌破 60 日線出場、停損 8%、不設停利（全體：訓練 +127% vs 同批買進持有 +55%、測試 +143% vs +114%）；平均效果：突破新高、KD 黃金交叉＋量增最好，RSI 超賣、KD 低檔、MACD／均線黃金交叉差；出場跌破 60 日線最好、10 日線最差；不設停利較好。**但分層檢查顯示在同一市值層內策略≈該層買進持有，超額主要來自偏向大型股（且模擬名額排序用了成交值、跟正式站依代號不同）**——正在用正式站排序規則＋買進持有回撤重跑，之後更正範本「第一版策略」的回測說明（6927af8 寫的「兩段都贏買進持有」需改）。現有範本回測多數不理想（AI 推薦風格・技術版 訓練 −3%、回撤 −38%）。教學助手驗證（Sonnet）9 項全過，修正空白捲到底、切分頁保留對話、功能名稱程式更正（智慧清單→智能清單）、沒權限的手冊連結改說明（6927af8）。

### 2026-10-16：教學助手＋操作手冊；推薦總覽 AI 持有改用持有中角度

使用者：「增加一個教學助手，在右下角聊天那邊增加功能，讓使用者可以提問系統問題，也有使用操作手冊可以自己看」；另問「為何會有 AI 建議不買卻持有」（查證：「不買」是未持有角度，持有中只有破底才出場、不支持≥2 才減碼，其餘續抱觀察——推薦總覽對 AI 持有的股票改用持有中角度判斷，並在說明與手冊寫清楚，93b5bbd）。教學助手：`lib/help/manual.ts`（唯一手冊內容，21 章 5 類，數字讀程式常數）、`lib/help/search.ts`（程式分詞挑章節，20 個常見問題測試都找得到）、`lib/help/helpAnswer.ts`（找不到章節直接回說明不呼叫 AI；找到才交 AI 依章節白話回答；AI 失敗顯示章節程式版）、API /api/help-ask（登入即可，不需 AI 問答權限）；聊天視窗新增「💬 股票問答／🎓 教學助手」分頁（沒有 AI 問答權限的帳號只看到教學助手），教學助手內有「❓ 問問題／📖 操作手冊」，回答附章節按鈕可跳到手冊；/help 整頁手冊、頭像選單「📖 操作手冊」。驗證：tsc、eslint、vitest 781（helpSearch、helpAnswer）、build；正式站待驗證。

### 2026-10-16（凌晨）：全站修正複查＋最後幾項修正

使用者：「完成工作並且驗證檢查」。Sonnet 複查 f528430 等修正（正式站 18 頁、桌機＋手機）：10 項 9 項通過（推薦總覽 AI 名單排最前、共振全多方、ETF 不洗版、手機分頁一排、範本改名、智能清單兩策略同勾時均線結果 179＝只勾均線 179、評等複查輪流有效、模擬倉可選智能清單、推薦回顧已出場只剩評等轉弱的 3 筆、全站 console／HTTP 錯誤 0）。另修：手機頁首搜尋框只露「代號或」→ 手機只留 SR 標誌、縮小間距（17c5a56，複查 390px 寬 205px、提示完整）；/portfolio 桌機仍溢出（原因是 ≥1280px 時 sticky-scroll 不捲動、持股表 13 欄比頁寬）→ 持股表外包橫向捲動（cfa459e）；共振方向判斷改跟本站評等技術面完全一致（超買、布林上緣不算多方，619d599），並清掉 10/15 推薦紀錄 4 筆非多方共振；首頁 360px 溢出 13px、策略測試買賣同時成立只寫買進、智能清單掃描檔數口徑不一、本站建議只算前 60 列 → 1fc7199（卡片 min-w-0、兩個都寫、掃描檔數＝實際抓到日K判斷的檔數、清單分頁每頁 50 檔＋最近更新說明）；智能清單排程加測試（4a2bde0）。最後一輪複查（cfa459e、1fc7199，Sonnet）5 項全過：/portfolio 1280 scrollWidth 1280、首頁 360／390 不溢出、策略測試買賣同時成立字樣正確、智能清單兩次掃描都 299 檔、分頁 179 檔 4 頁且第 2 頁本站建議 10 秒內 50/50 有標籤、console／HTTP 錯誤 0；暫時帳號已刪。複查的兩個小觀察也修了：策略測試同時成立時理由列出買進與賣出兩邊；智能清單訊息註明「N 檔日K不足 30 天或抓不到、先略過」（加總對得上）——小修，tsc／eslint／vitest 773／build 驗證。

### 2026-10-15（晚）：全站檢查回報的問題修正

Sonnet 全站檢查（18 頁桌機＋手機，console／HTTP 無錯誤）回報後修正：①智能清單同時選 AI 策略與技術策略時只算 40 檔、技術策略結果遺失 → 第一階段先記下已判斷的策略，評等複查每次 60 檔、清單內優先、其餘用 cursor 輪流（59ede75）；②共振榜混有空方共振 → 新增 `lib/momentumTone.ts`，推薦總覽與推薦紀錄只收多方共振，共振榜空方的標「空方訊號」；③推薦紀錄 AI 名單被排名擠出就算出場（第一天 17 筆出場）→ `recordRecommendations` 新增 keepOpen（評等仍建議買進就繼續持有），回到名單不重記；10/15 的 17 筆用評等紀錄核對後 14 筆重新打開、3 筆評等轉弱維持出場；④成交量榜被 ETF 洗版 → /api/search 只有帶 etf=1（搜尋頁）才含 ETF；⑤推薦總覽「提醒 賣」→「轉弱」並說明；⑥/portfolio 桌機橫向溢出 36px → 持股表最小寬 1240→1180；⑦手機上策略分頁列重複兩排 → LabTabs 在手機隱藏（頁首導覽已有）；展開按鈕不再擠成三行；⑧智能清單加「本站建議」欄、耗時說明改 10～60 秒；⑨策略測試結果「不動作（買進、賣出條件都沒成立）」、條件改「成立／未成立／資料不足」；⑩範本「AI 推薦風格・本站評等」改名「簡易版」並說明與 AI 策略・完整版的差別；⑪推薦主從說明補「AI 模擬組合持股為何跟今天名單不同」、推薦總覽補「買＊」說明；⑫模擬倉股票來源新增「🧠 我的智能清單」。驗證：tsc、vitest 771、build；正式站待複查。

### 2026-10-15（晚）：推薦「以誰為主」說明＋手機卡片版面

使用者：「推薦股票散落各地、推薦的都沒有重複，不知道到底以誰為主」「UI 優化，需要 RWD」。新增 `RecommendationGuide`（推薦總覽頂端完整版：唯一結論＝本站建議（綜合評等）、推薦名單＝AI 建議名單、AI 模擬組合＝照名單操作的示範、共振／焦點排行／漲跌榜＝候選或市場資訊不是推薦、智能清單與提醒＝自己的策略）；技術訊號共振股標「技術面候選，不是買進推薦」且每檔顯示本站建議（WatchAdviceProvider）；首頁焦點排行、每日焦點、今日建議頁加一行說明。推薦總覽、智能清單、推薦回顧在手機（<640px）改卡片版面。驗證：tsc、eslint、vitest、build；全站檢查 agent 進行中（20:24 派，A1 ETF、A2 AI 策略已在正式站通過）。

### 2026-10-15（晚）：「🧠 我的智能清單」＋推薦紀錄共振股只記前 10 名

使用者要求的智能清單：`smartListCore.ts`（純邏輯：設定整理、不成立條件文字、canStillPass 兩階段剪枝、mergeSmartRun 加入／保留註明／7 天移除、dueSmartSlot 排程判斷）＋`smartList.ts`（執行與儲存：成交值前 300 名＋清單內股票；日K用回測同一份 Yahoo 5 年日K（快取鍵改帶台北日期 `bt-hist:v2:…:{日}`，一天抓一次，不打證交所逐月 API）、今天這根用全市場報價表補；籌碼／基本面用 runner 新抽出的共用 `loadContextExtras`；本站評等／五檔只對「其他條件都過、還可能符合」的最多 40 檔才算；Redis `smart-list:v1:{userId}`）。設定存在即時提醒設定（Alerts 列 SmartList／TrackSmartList；沒帶欄位時沿用舊值，不會被提醒頁存檔清掉）。排程：warm-cache `smart lists`（週一～五、時間到後 120 分鐘內補跑、同時間只跑一次）。頁面 /strategies/smart（設定策略最多 3 個、兩個時間、立即更新、清單表格：符合／暫不符合＋幾天後移除、加入價→現價、不成立條件、更新紀錄），即時提醒「追蹤哪些股票」新增「🧠 我的智能清單」，追蹤上限 30→40；推薦總覽新增「🧠 智能清單」來源。另：推薦紀錄每日排程把整份共振股（103 檔）都記了，改成只記前 10 名（跟畫面一致），並清掉 10/15 多記的 93 筆。測試：smartList.test.ts、smartListRun.test.ts（假資料＋真引擎）；tsc、vitest 770、build。正式站待驗證。

### 2026-10-15（續）：策略庫「🤖 AI 策略」完整顯示＋可複製自行加減；回測與賣出原因修正

使用者：「增加策略庫的功能，AI 策略，把 AI 的策略都顯示，然後可以自己加減，這樣就可以真正優化策略成為自己的」。①新增 5 種參考指標（本站評等拆解，`indicatorCatalog.ts`）：rating_facet（五面向其一：支持／不是不支持／不支持）、rating_facet_count（支持／不支持面向數）、rating_price_frame（未破底／已破底／貼近支撐區 N%）、rating_holding（持有中建議）、rating_confidence（把握程度）；EvalContext 新增 `ratingDetail`，`runner.ratingDetailOf()` 由 getStockRating 結果整理（唯一來源）。②範本 `ai-full`「AI 策略・完整版」：支持≥QUALIFY_MIN_SUPPORT、不支持≤QUALIFY_MAX_AGAINST、技術面／籌碼面不是不支持、未破底；賣出＝破底或不支持≥2；每檔 15%、最多 6 檔。`aiStrategy.test.ts` 對 4^5 面向組合×破底與否共 2048 種輸入，逐一確認策略的買／賣跟 computeSiteRating 的「建議買進」「建議出場或減碼」完全相同（差別只有正式評等的 2 日翻轉確認）。③策略庫頁新增可展開的「🤖 AI 策略」說明區（AiStrategyPanel：五面向判斷、買進門檻、買點與出場價、把握程度與排序、候選池、持有中處理，數字全讀程式常數）＋「複製成我的策略」。④驗證 agent 抓到的兩個 bug：買賣條件同時成立時賣出原因寫成「買進條件成立」→ StrategyDecision 新增 sellSummary、runSimDay 賣出改用它（模擬倉同時修好）；回測日曆只用 0050，Yahoo 缺 10/14 一天導致全部股票跳過那天、停損晚一天 → 日曆改為 0050 與所有股票日期的聯集。驗證：tsc、eslint、vitest 764、build；正式站待驗證。

### 2026-10-15（續）：ETF 抓不到（搜尋 00406A）修正

根因：台股股票清單只用上市／上櫃「公司」基本資料（t187ap03_L、mopsfin_t187ap03_O），ETF 根本不在清單裡；而且 `detectMarket` 把「數字＋英文字母」的代號（00406A、00631L、00679B）當成美股。修正：①股票清單加入上市 ETF（openapi STOCK_DAY_ALL，241 檔）與上櫃 ETF（tpex_mainboard_quotes，118 檔），`kind: "etf"`、產業「ETF」，自己一組上限 450（不搶公司名額），清單快取鍵升 v6；②`detectMarket`／頂部搜尋／AI 問答代號辨識接受「數字＋一個字母」（AI 問答要清單裡真的有）；③`searchStocks` 預設排除 ETF（排行、AI 候選池、技術篩選都是個股），搜尋頁（/api/search）帶 includeEtf、產業選「ETF」可只看 ETF；技術訊號共振股排除 ETF；④頂部搜尋建議標「上市ETF／上櫃ETF」。驗證：本機實抓 00406A＝主動中信台灣收益，報價（9.3）、3 個月日K（64 根）、00679B 報價都正常；`etfSupport.test.ts`；tsc、vitest、build。

### 2026-10-15（續）：「📚 策略範本」一鍵建立（四件新需求之 4）

使用者：「要寫一個指標策略，我之後就可以直接取用，因為也不知道現在 AI 推薦適用什麼策略」。`lib/strategy/templates.ts`（純資料）8 個範本：AI 推薦風格・技術版（模仿評等技術面：站上 20／60 日線、RSI<70、5 日漲幅<15%、MACD 或 KD 黃金交叉，6 中 5；可回測）、AI 推薦風格・本站評等（site_rating，不能回測）、均線多頭排列、MACD 趨勢轉強、放量突破新高、KD 低檔黃金交叉、RSI 超賣反彈、法人籌碼成長。`templateCreate.ts` 一鍵建立：相同類型＋參數的參考指標沿用、策略名稱重複加（N）；API POST /api/strategy/templates；策略庫頁上方「📚 策略範本」可展開卡片（條件、風控、風險、可回測標示）。驗證：tsc、eslint、vitest（strategyTemplates.test.ts：範本資料合法、可回測標示與指標資料需求一致、重建不重複指標）、build；正式站待驗證 agent。

### 2026-10-15（續）：「⏪ 策略回測」1～3 年（四件新需求之 3）

使用者：「用策略回顧之前的功能，看能回顧多少，拉到 1-3 年前查看是否照策略會賺」。`lib/strategy/backtest.ts`（純計算）：每天收盤後只用截到當天的日K跑 `evaluateStrategy`，隔日開盤用 `runSimDay` 成交（跟模擬倉同一套風控與費用），每日收盤算淨值、對照 0050 首日開盤買進持有；輸出總報酬、年化、最大回撤、勝率、平均持有天數、各股損益、交易明細；籌碼／基本面／評等／五檔類條件列為「沒有歷史資料」。資料 `backtestData.ts`：Yahoo 5 年日K（.TW／.TWO，一檔一次請求，快取 12 小時一檔一鍵），不用證交所逐月 API（3 年×20 檔＝700 多個請求會被限流）；最多 30 檔。頁面 /strategies/backtest（LabTabs、導覽列模擬倉下）、API POST /api/strategy/backtest。限制已寫在頁面：不含股息、倖存者偏差。驗證：tsc、eslint、vitest（backtest.test.ts 3 項）、build；正式站待驗證 agent。

### 2026-10-15（續）：「🧭 推薦總覽」頁（四件新需求之 2）

使用者：「AI 推薦、排程提醒、技術訊號共振股希望統一一次看，不然要一直切來切去很困擾、容易看不懂」。新增 /overview（導覽列「今日建議」下）：AI 建議（AiListsProvider，帳號檔數）、技術訊號共振（/api/momentum）、提醒訊號（開頁時派 ALERT_CHECK_NOW_EVENT，接 `stockradar:alert-checked` 的結果，只列有買／賣訊號的）、AI 持有合成一張表，每檔標來源徽章（含排名）、依重疊數排序、可篩選；「本站建議」欄用 WatchAdviceProvider（/api/watchlist/advice，最多 60 檔）；現價 useTwQuotes。沒有權限的名單不抓。驗證：tsc、eslint、build；正式站待驗證 agent。

### 2026-10-15：推薦紀錄＋「📈 推薦回顧」頁（四件新需求之 1）

使用者要「記住現在推薦的買點、價格，定期檢查照建議操作會不會賺錢」。新增 `recLedgerMath.ts`（純計算：固定持有 1/5/20 日報酬、照建議操作＝跌破出場價／移出名單／滿 20 日先發生者出場、同期 0050、平均報酬曲線）與 `recLedger.ts`（Redis：每天一個 hash `rec-ledger:v1:day:{日}`、open／last／bench／view／done 鍵）。AI 名單在 `computeActionList` 輸入完整時記進出（完整排名名單、推薦價＝評等價、買點區間＝zone、出場價＝exit）；技術訊號共振股與每筆紀錄的收盤價由 warm-cache 每天 14:40 後的 `runRecLedgerDaily` 一次處理（0050 最後成交不是今天＝休市略過）。頁面 /review（今日建議權限，導覽列「今日建議」下）、API /api/rec-ledger、共用 SVG 圖 `PctLineChart`。驗證：tsc、eslint、vitest 754（recLedger.test.ts 7 項）、build；正式站待驗證 agent。

### 2026-10-14（續）：新增參考指標「均線多頭排列」「RSI 穿越門檻」

使用者貼 GPT 的策略建議，要求補上本站沒有的兩種條件：①`ma_alignment`（短>中>長三條均線依序排列，預設 5>20>60，可要求中天期線向上＝跟 N 天前比）；②`rsi_cross`（RSI 曾低於門檻後重新站上＝超賣反彈，或由上往下跌破＝超買回落，最近 N 天內）。`rangeFor` 納入 `mid` 參數以決定日K長度；`strategyEngine.test.ts` 加兩個指標的測試。驗證：tsc、eslint、vitest、build；正式站介面尚待驗證 agent 確認。

### 2026-10-14（續）：盤中檢查排程修正（日期／重複）

第一輪驗證（Sonnet）發現排程自動檢查的紀錄 day 是昨天且每 5 分鐘重複（去重用今天比對、紀錄用最後一根日K日期）。修正（e02f5de）：intraday 模式日期固定 `taipeiToday()`；沒有今天即時K就不交易、不記紀錄、診斷寫進 LastRunNote；去重因此靠今天日期成立。複驗通過：10:10 排程自動寫一筆 day=2026-10-14 slot=1000，之後兩個排程週期沒有重複。根因（為何第一輪排程環境沒補到今天K）未查明，複驗時沒再出現；若再看到 LastRunNote 的「診斷：…」就是該情況。

### 2026-10-14（續）：策略庫模擬倉新增「盤中 10:00／11:30／13:00 檢查」並留紀錄

使用者：「我想設定成10點、11:30、13:00檢查看是否需要交易然後需要有紀錄」（問的是策略庫自己的模擬倉，原本只有 16:40 收盤價一天一次）。模擬倉表單新增「交易時機」（`Schedule`：close 預設／intraday）；intraday 型在三個時點用即時價（DataCache live、`runSim` mode=intraday）判斷並交易，每次檢查（含沒交易）寫一筆 `SimCheck` 到 Sims 列的 `CheckLog`（最多 90 筆），詳情頁新增「盤中檢查紀錄」；16:40 的 /api/cron/sims 對 intraday 型只結算淨值（mode=settle，不再交易）。觸發：warm-cache 每 5 分鐘順帶 `runIntradaySimChecks`（`simSlots.ts` 窗口 10:00–11:29／11:30–12:59／13:00–13:29，同時點每個模擬倉只做一次，窗口外立即略過）。手動「立即執行」：盤中＝即時檢查並記為手動、收盤後＝結算。已知限制：同一天先賣出的股票下個時點可能再買回（runSimDay 的 soldToday 只在單次內）。驗證：tsc、eslint、vitest 745、build；正式站盤中實測交給驗證 agent。

### 2026-10-14：策略庫「測試一檔股票」盤中也帶即時五檔

使用者截圖：測試結果「即時可買進(5檔)／五檔委買量…沒有即時五檔」。根因：`previewStrategy` 一律用收盤模式（DataCache live=false），五檔指標只在 live 模式抓。改成台股盤中（`getMarketStatus==="open"`）用 live 模式（即時價補今日 K＋即時五檔，與即時提醒同一套），收盤後仍以最新收盤判斷；測試標題與結果加「盤中即時／收盤」說明。驗證：tsc、eslint、vitest 744；盤中實測交給驗證 agent。

### 2026-10-12（續）：AI 模擬組合下單時點改為 09:30／11:00／12:30

使用者要求時間點改 09:30、11:00、12:30（先前提的「每 20 分鐘盤中檢查」經討論後使用者決定先不動）。確認方案：三個盤中立即撮合時點（09:30–10:59、11:00–12:29、12:30–13:29），取消 13:00 與 13:35 盤後定價下單；14:35 結算＋收盤淨值＋AI 檢討保留（沒有委託就是空結算）。`SimSlotId` 保留舊碼 1300／1335 相容舊交易紀錄；畫面與註解文字同步。驗證：tsc、eslint、vitest 744（時點測試改寫）、build；正式站要等下個交易日 09:30／11:00／12:30 實際觀察（看 /portfolio 最近交易的時點與 `warm-cache:log:v1` 的 sim portfolio 結果）。

### 2026-10-12（續）：AI 持股表損益改用組合本身數字

上一筆驗證（Sonnet，正式站）發現「我的關注 → AI 模擬持股」損益用現價×股數重算、沒扣賣出成本，與首頁卡片、/portfolio 不一致（騰輝 +11,029 vs +10,105）。改成直接用組合回傳的 `pnl`／`pnlPct`（`AiHoldRow` 新增 pnl）。驗證：tsc、vitest 744；本項為小修，未再派 agent。另記：/portfolio 桌機 1280px 有橫向捲軸（表格 min-w 1240px，舊問題，未處理）。

### 2026-10-12（續）：AI 模擬組合加持股比例圖、損益顯示金額

使用者看首頁卡片問「兩個 %」「加起來才 61.1%」，要求新增持股比例圖表（滑鼠移過去有說明）、未實現損益加金額。新增 `AllocationBar`（堆疊長條＝淨值 100%，每檔一段＋灰色現金，圖例與每段 hover 顯示市值／占比／損益），首頁卡片與 /portfolio 都放；卡片每列改「占 15.9%」「+金額 元 (+6.73%)」並加 title 說明、超過 4 檔顯示「另有 N 檔」；關注清單 AI 持股表與完整持股表表頭補說明、AI 持股表損益加金額（現價×股數−成本，未扣賣出成本）。驗證：tsc、eslint、vitest、build；正式站畫面尚未實測。

### 2026-10-12（續）：策略模擬器「AI 判斷」來源加上資料池說明

使用者：AI 判斷來源池要說明資料池名單從哪裡來、怎麼來、有哪些。SourcePicker 的 AI 判斷區與已選來源列各加可展開的「這份 AI 建議名單的股票是怎麼來的？」（4 步：候選池來源與名額→初篩→評分→排名）。數字改讀新檔 `src/lib/ai/actionPoolInfo.ts`（候選池各來源名額、30／24／20 上限常數，actionGrounding 也改用同一份），畫面不會跟實際不一致。驗證：tsc、eslint、vitest 744、build；正式站畫面尚未實測。

### 2026-10-12（續）：策略模擬器「AI 判斷」來源改成只讀 AI 建議名單

使用者：「模擬器裡的 AI 判斷應該是要從 ai 建議名單中去跑使用者指定的策略，現在如果是 16 筆就應該從那 16 筆」。原本有兩種模式，其中「成交量前 50 名挑建議買進」（rating_buy）是另一套候選池，已移除，舊設定讀進來自動當 action_picks；`runScreen` 的 AI 來源改為讀 `listPicks` 並用帳號的 `aiPickLimit` 切（不再用來源列的 count，UI 的檔數下拉拿掉）。驗證：tsc、vitest 744 全過；未做正式站實測（改動小，邏輯是單一函式）。

### 2026-10-12（續）：AI 建議名單檔數改成帳號自己設定（5／10／15／20）

使用者：「建議名單上限應該改成帳號自己設定，依照評分排名，有些使用者能預設10檔，有些20檔」。共用名單現在算到最多 20 檔（`AI_LIST_MAX`，評等池 RATED_PICK_LIMIT 8→24、候選池 22→30，快取鍵 `action-list:v8`），`ActionBrief.listPicks` 帶完整排名；今日建議文字／AI 解說／建議紀錄仍只用前 5 檔（`PICK_GROUP_LIMIT`）。檔數存在 Alerts 列的 `AiPickLimit`（`aiPickLimit`，預設 5，`src/lib/aiPickLimits.ts`），「我的關注 → AI 建議清單」分頁有「顯示前 N 檔」下拉（API `/api/action-brief/limit`），提醒追蹤 AI 名單（runScreen／resolveTracked）也用同一個設定。已驗證：tsc、vitest 744 全過、build 通過；尚未派獨立驗證（待測：評等池變大後 action-brief 的耗時與正式站下拉實際切換）。

### 2026-10-12（續）：移除通知帶名稱＋代碼與原因、建議紀錄只留 30 天
- 使用者：AI 移出建議通知（「AI 移出建議：2542」）要加名稱＋代碼、紀錄要說明原因、紀錄保存一個月即可。改：`alertFormat.diffLists`（ListState 新增 names 記憶，移出通知＝「2542 興富發」；有伺服器移出紀錄就把評等結論＋原因＋移出價寫進內文）、`checkAlerts` 回應新增 `aiRemovals`（最近 24 小時每檔最新一筆移出紀錄，只有追蹤 AI 名單時才讀）、`actionListLog.removalExplanation`（評等轉為不建議買進／仍是買進但被名額上限擠出／抓不到評等，三種寫法）、保存 30 天（寫入時清掉過期、讀取不回傳；`pruneActionListLog` 只在有新紀錄時多 1 個指令）、/action 紀錄區移出原因直接顯示。測試 739→新增移出原因、保存期限、通知名稱各一。

### 2026-10-12：AI 建議清單加星號、我的關注加 AI 來源分頁與標記、建議清單進出紀錄
- 使用者要求：①今日建議區每檔股票前面加 ☆（加入自己的關注）②首頁「我的關注」新增：我自己的關注／AI 模擬持股／AI 建議清單，我的關注裡的股票若 AI 也持有或建議，在後面標出來 ③建議清單要有紀錄（名單跳太快，之後才能複查 AI 對不對）。
- 實作：`MarkdownLite` 新增 `stocks`／`stockPrefix`（只在已知「名稱(代號)」前插入，沒傳時輸出逐字不變）、`ActionBriefCard` 傳 ☆ 按鈕（含「不建議追」那檔）；`AiListsContext`（有權限才抓 /api/action-brief、/api/sim-portfolio?trades=1，`useFetchOnce` 的 url 可為 null＝不抓）、`AiTagBadges`（🤖 AI持有／🎯 AI建議，放在 WatchlistTable 名稱列與兩張 AI 表）、`AiListTable`（每列 ☆、批次即時報價 `useTwQuotes`）、`WatchlistSection` 分頁切換；紀錄：`lib/ai/actionListLog.ts`（名單重算且輸入完整時跟上一份比對，有進出才寫 Redis list `action-list-log:v1`，加入記價位／評等／把握程度／計畫／理由，移出記當時評等與價位；掛在 `computeActionList`）、`/api/action-list-log`（ACTION 權限）、`/action` 頁「📜 建議清單紀錄」（依日期列出、至今漲跌、統計上漲下跌檔數）。
- 驗證：新增測試；正式站 Sonnet 驗證通過（☆ 對得上每檔代號、分頁與括號數字、AI建議標記、無權限帳號不抓 AI API、紀錄上線 1 分鐘即開始記、手機無溢出）；抓到「📜 查看建議紀錄」連結不會自動捲到紀錄區（已補，載入後 scrollIntoView）。「AI持有」標記因測試時兩份名單沒有重疊未能實測。
- 同日追加：關注清單新增「操作建議」欄（買／賣／續抱／不買，加 * ＝需觀察，滑鼠移上去看說明）：`lib/ai/operationAdvice.ts`（唯一來源，只把本站綜合評等翻成字樣：沒持有＝買／不買、有填持有股數與成本＝買（加碼）／續抱／賣（減碼或出場）；* 條件＝結論確認期、短線風險、大盤偏弱、把握程度低，說明逐條列原因）、`GET /api/watchlist/advice?items=TW:2330:1`（評等 10 分鐘快取、冷算最多等 25 秒，沒算完標 pending 前端 20 秒後再拿）、`WatchAdviceContext`（5／20 分鐘更新）、WatchlistTable 名稱後新欄。正式站 Sonnet 驗證通過（逐檔標籤與說明、* 外框、填持有股數成本後改用持有中建議、與 AI 回答一致、手機、無錯誤）；抓到切換分頁會重打 advice，已把 provider 提到整個區塊外層。**「不買」是我加的字樣**（使用者原本只有買／賣／續抱，沒持有且評等為先不要買時沒有對應詞）。


## 目前已知問題

> 進行中與待辦以「接手狀態」為準；這裡只留尚未結案的已知限制與長期待辦。已完成的待辦（融資融券判讀、推薦失敗檢討與評等紀錄、學習循環、Lite 下限、四入口比較第一階段、AI 模擬投資組合、融券使用率）見工作日誌。

- **【待辦，2026-10-05 使用者提出】伺服器端對話記憶**：讓 AI 記得所有裝置的過往對話（使用者：「每次都說看不到，這樣也不能精進」）。構想：對話紀錄存 Redis（全站共用、密碼閘內、保留30天、上限N則），AI 回答時依提到的股票取回「本站過去對它說過什麼＋當時評等」（評等紀錄已有）；注意零花費與 Redis 指令數。
- **【待辦，2026-10-05 使用者回報】走勢相似度搜尋**：使用者想找「現在的K線走勢像和益(1709)一個月前那段平穩上漲、波動小」的股票。做法構想：在技術篩選候選池（成交金額前120檔）用正規化價格曲線相關係數＋波動度比對指定股票指定期間的走勢；等「本站綜合評等」改版完成後再做（避免同時改 intent.ts）。
- **【已確認 2026-10-05】cron-job.org 預熱正常**：台股時段 09:50～13:55 連續 50 次全部 200 OK（歷史頁只留最近50筆），最慢 18.3 秒仍在 30 秒內；美股兩個排程已排程待執行（21:00、10/6 00:00）。預熱回應中台股技術篩選 120 檔有 16 檔抓不到K線，持續觀察。
- **【已知】/search 剛部署後冷載入**：籌碼欄位約 9.5 秒（第二次 2.5 秒），只發生在快取全冷時。

> 只列「尚未結案」的項目；已結案的問題說明（2026-09-14～10-01）已於 2026-10-04 搬到 `PROGRESS-ARCHIVE.md` 的「已結案的已知問題（2026-10-04 自主檔搬入）」章節。

- **【金鑰已於2026-10-01加入Vercel；待美股開盤後實際驗證】Adanos 社群情緒**（開盤前實測：小卡誠實顯示「資料暫缺（美股盤中才會更新）」不破版）。
  加上後第一份快照要等美股盤中（台北約21:30~04:00）有人開美股個股頁/問AI才會抓；三個來源要約80分鐘才會都有資料。
  若要查用量：Redis key `adanos:quota`（伺服器回報剩餘）、`adanos:calls:day:<紐約日期>`、`adanos:calls:month:<UTC年月>`。

- **【金鑰已於2026-10-01加入Vercel，AI問答正式站6題複查通過】AI備援（NVIDIA／Groq）**（正式站無法強制Gemini失敗，備援切換只在本機用假金鑰驗證過）。
  已知限制：NVIDIA 單股/關注清單深度分析偶爾超過40秒逾時（變異大，實測29~44秒），Gemini 本身逾時時 NVIDIA 剩餘時間不足；
  Groq gpt-oss 偶發回空白內容（會自動落到下一家）。

- **【評估後不做】Tavily 網路搜尋補充**：本站「沒資料」最常見是未收錄的主題/概念股，而既有規則刻意禁止列未查證成分股，網路結果（部落格/FB）
  正是該規則要防的來源；實測10筆結果約4筆低品質（房地產站、亂碼頁、FB）；每月1,000次全站共用，且 ask 幾乎每題都有 grounding，
  沒有可靠的「完全沒資料」觸發訊號。若日後要做，建議改成使用者主動按「上網查」＋網域白名單（官方IR/公開資訊觀測站/主流財經媒體）。

- **【2026-09-20 新增，興櫃收錄的殘留事項，其中第 1 項是必須做的驗證】興櫃（Emerging）已完成收錄**，
  詳見上方 2026-09-20（續五）工作日誌。`src/lib/data/emerging.ts`，報價/K線/月營收/季報EPS 都有，
  睿信 7893 等 363 檔興櫃股票在搜尋框、個股頁、AI 問答都查得到，正式站已驗證。剩下這幾項：
  1. ~~**盤中即時性還沒驗證**~~ → **已於 2026-09-22 交易時段內正式驗證通過，結案**：對正式站
     `/api/quote/<代號>?market=TW` 連續查詢 6696 仁新、7729 仲恩生醫、6618 永虹先進三檔活躍
     興櫃股，間隔75秒、共12輪、橫跨09:34:55~09:49:36（約15分鐘）。三檔的`updatedAt`皆隨查詢時間
     同步往前走、成交量單調遞增（例：6696 從5,138,749股漲到7,138,061股，價格178.5→186）、
     價格也持續變動，證實是真即時資料，不是盤後快照。未發現需要修的 bug，程式碼未變動。
  2. **興櫃刻意不進排行榜/搜尋篩選頁**（無漲跌幅限制+流動性極低+風險高，會洗版並誤導），
     這是產品決策不是 bug，理由寫在 `universe.ts` 的 `capUniverse` 註解裡。
  3. ~~**盤中/收盤狀態徽章對興櫃不準**~~ → **已於 2026-09-20（續七）修正**（`2863576`，詳見下方
     工作日誌）：新增 `MarketScope = Market | "TW-EMERGING"`，興櫃走自己的 09:00~15:00 時段，
     個股頁徽章、輪詢節奏、關注清單/到價提醒的逐檔判斷都已跟上；上市櫃/美股行為未變動
     （54 項純函式測試 + 正式站假時鐘實測回歸皆通過）。
  4. **興櫃沒有的資料**（不是抓取失敗，是櫃買中心根本沒公布）：本益比/殖利率/股價淨值比、
     三大法人買賣超、融資融券（依規定興櫃不能信用交易）、每日重大訊息、內外盤。個股頁這幾張
     卡片對興櫃會顯示「資料暫缺」，AI 也會誠實說沒有。
  5. **興櫃季報 EPS 只收了「一般業」**（`mopsfin_t187ap06_U_ci`），金融/證券期貨/金控/保險/異業
     的興櫃公司查不到 EPS——跟上市櫃那邊同樣的限制、同樣的原因。
  6. **K線來源是 Yahoo `.TWO`**（櫃買官方的興櫃歷史行情沒有開盤/收盤價，只有均價，拿來畫K棒
     只能憑空補；Yahoo 的高/低/量已逐日核對跟櫃買官方完全一致）。這跟美股資料一樣是非官方
     端點，被鎖的話興櫃K線會變「資料暫缺」，報價不受影響。

- **8 大面向框架裡還沒做的塊**（總經已於 2026-10-01 以 FRED 完成，剩法說會逐字稿、供應鏈、期權衍生性商品）：法說會逐字稿與管理層前瞻、終端需求與供應鏈
  （DIGITIMES）、總體經濟與政策（FRED 等，需要免費註冊金鑰）、期權與衍生性商品
  （TAIFEX）——這四塊目前完全沒有資料管道，各自都是獨立的新工程，可靠的免費爬取
  方式也還沒驗證過（尤其法說會逐字稿、DIGITIMES 供應鏈資料的取得管道不明確），之後
  如果要做，需要先個別評估可行性再動工，不是能直接套用既有模式的小改動。

- **重大新聞頁的來源多樣性受限於 Google 新聞 RSS**：目前查 12 個主題關鍵字去湊新聞量，
  這仍然是「Google 新聞收錄了什麼」決定的範圍，不是真正對接每一家財經媒體的獨立來源；
  如果之後想要更完整/更即時的新聞覆蓋（例如即時股價異動快訊），Google 新聞 RSS 這個
  免費來源本身就有上限，需要另外評估付費新聞 API。目前這個範圍對「重大消息不遺漏」
  這個需求來說已經足夠，不是急迫問題。

- **置頂分類完全依賴 AI 單次判斷，沒有二次確認機制**：目前每次重新產生（20 分鐘 TTL）
  都是獨立呼叫一次 AI 判斷置頂，理論上不同次呼叫對「邊緣案例」（介於重大消息跟一般消息
  之間）的判斷可能不完全一致，這是文字生成模型本質上的變異性，不是 bug；只要確認 AI
  沒有把明顯的個股新聞誤判成大盤級消息（已驗證過一次），就符合設計預期。

- **US 財報資料源是非官方 Yahoo 端點**：`fetchUsEarnings`（`us.ts`）用的 quoteSummary
  跟批次報價一樣靠 crumb+cookie 認證撐著，Yahoo 之前已經無預警鎖過一次 `v7/finance/quote`
  （見工作日誌），這類端點理論上隨時可能又被鎖。如果哪天 AI 又開始說查不到美股財報，先檢查
  是不是 Yahoo 又改規則，不要照舊邏輯除錯。**使用者已表示如果需要可以去申請免費 API**
  （Alpha Vantage 或 Finnhub，見上方工作日誌「AI 問答新增真實新聞與財報資料」那則），目前
  還沒有這麼做，是可選的加強項，不是必要修正。

- **台股季報 EPS 沒有涵蓋金融/保險業**：`fetchTwseQuarterlyEpsAll` 只用了 TWSE 的
  `t187ap06_L_ci`（一般產業綜合損益表代號），金融/保險業 TWSE 用不同的報表代號，這次沒有
  另外接。銀行股/保產股問財報會查不到 EPS（月營收也一樣沒有，金融股本來就不對外公布月營收），
  這是資料源本身分類造成的限制，不是 bug，符合「查不到就誠實顯示沒有」的原則。

- **到價提醒目前只有網頁內顯示**：使用者已知情，之後要接 LINE 通知的話，需要 LINE
  Notify/Messaging API 的串接（這個需要使用者申請 LINE 開發者帳號跟 channel token），目前
  還沒開始做，是使用者自己說「先做網頁內顯示」時就講好的第二階段。

- **台股清單上限 1200 檔（上市）+900 檔（上櫃）、美股約 171 檔手動優先清單，仍非完整市場**：
  這是刻意的取捨（見 `universe.ts` 註解；上市上限已於 2026-09-15 深夜那次工作日誌從
  500 調高到 1200，這裡的數字先前沒有一併更新，特此更正），不在這個範圍內的極冷門股/
  美股查不到是預期內限制，不是 bug。

## 這次的環境變化（給下一個接手的裝置參考）

- 本機 Windows PC：對外網路正常、可連正式站；Node.js LTS 已用 winget 安裝；Playwright＋Chromium 裝在系統暫存資料夾（非專案內）。
- `node_modules` 與暫存資料夾裡的 playwright npm 套件**不會一直保留**，接手時若 `npm run build` 找不到 next，先 `npm install`；Playwright 不見就重裝 npm 套件（瀏覽器本體通常還在）。
- **2026-10-07 起**：repo 改為 `https://github.com/OMG8787/StockWeb.git`（public），本地 git 身分 OMG8787。Vercel 正式站仍綁舊的 `hj110b13-Andy/Stock-web`（private），推到新 repo **不會**觸發部署；要在 OMG8787 的 Vercel 重新匯入或改接 Git（使用者決定先暫緩）。這台 Windows 使用者目錄是 C:\Users\jason（CLAUDE.md 規則十的 C:/Users/88691 用量檔是舊裝置路徑）。
- （舊）`origin` 曾是 `hj110b13-Andy/Stock-web`，git 身分須為 hj110b13-Andy 否則 Vercel 擋部署。
- 2026-09-11 的完整原始紀錄已搬到 PROGRESS-ARCHIVE.md（搜尋「這次的環境變化」）。
