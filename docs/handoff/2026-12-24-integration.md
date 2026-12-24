# 2026-12-24 三個 agent 完成後待 main 整合的規格（從 scratchpad 搬進 repo，跨裝置可讀）

## STR

STR 完成（af708e8 d578371 e0c40ec）。整合：
- catalog: POST /api/strategy/backtest 新增 splitDay（YYYY-MM-DD，含當天起算樣本外）；result 新欄位 excessReturnPct、informationRatio、trackingErrorPct、limitBlocked{buys,sells,events[{day,symbol,side,limit}]}、stats.costPct、segments[樣本內/樣本外: start,end,tradingDays,returnPct,benchReturnPct,excessReturnPct,maxDrawdownPct,trades,sells,winRate,fees]。
- 指標類型 market_gauge（gauge fear/retail/mainForce/marginUse/shortUse, op lt/gt, value 0-100）、stock_gauge（retail/mainForce/marginUse/shortUse/relStrength/recommend）；回測列 unsupported。
- changelog：「策略條件可引用首頁市場儀表與個股儀表分數；回測新增漲跌停鎖死擋單、對 0050 超額報酬／資訊比率／追蹤誤差、樣本內外分段與交易成本佔比。」
- manual 草稿：見 STR 報告（參考指標頁新增市場/個股儀表分數；回測頁樣本外起始日；一價鎖死不成交隔天重判）。
- 已知限制：ETF 50 元以下升降單位、新上市前五日無漲跌幅未處理。
- 未驗：375 寬、實際建立 gauge 策略端到端。

## EVT

EVT 完成（ef0ae7e 1915891 efd2472；全套 1038 過、build 過）。整合：
- GET /api/events/calendar?days=14（1～31，超出 400）→ {today,from,to,items[type exDividend|conference|monthlyRevenue|financialReport|disposalStart|disposalEnd,date,symbol,name,board,text],disposals[symbol,name,board,announcedDate,startDate,endDate,reason,round,measures,measuresText],attention[symbol,name,board,date,reason,count],partial}
- GET /api/events/stock/{symbol}（限台股，美股 400）→ {symbol,today,disposal?(+label),attention?,exDividend?(+daysUntil),conference?,monthlyRevenueDeadline,financialReportDeadline?,dayTrade?{date,dayTradeShares,ratioPct,level hot|high|normal,levelLabel,suspension},sbl?{date,prevBalance,sold,returned,balance,change,changePct,surge},warnings[{level danger|warn|info,code,text}]}
- GET /api/events/flags?symbols=a,b（≤100）→ {today,flags:{代號:{symbol,disposal?{startDate,endDate,measuresText,round,upcoming},attention?{date,reason}}}}
- 權限：行情瀏覽。
- changelog：新增事件行事曆（/calendar）與個股「事件與風險」：處置／注意股、除權息、法說會、財報與月營收期限、當沖比、借券賣出；建議清單與模擬組合裡的處置／注意股加紅／橘警示標籤。
- 手冊：見 EVT 報告（當沖比 ≥60% 過熱＝證交所注意股門檻、≥40% 偏高；期限只順延週末）。
- 預熱：getEventCalendar(14)、getStockEvents("2330")。
- 導覽：「事件行事曆」→ /calendar。
- 限制：借券只比前一日；當沖比分母為一般交易量（略偏高）；/calendar 手機很長（法說會約 73 場，可考慮預設收合）。

## MKT

MKT 完成（36b46d0 5a38dae babab8d）。三支 GET、權限行情瀏覽：
- /api/market/sector-heatmap?exchange=TWSE|TPEX|all → {exchange,sizeBy marketCap|turnover,live,tradeDate,stockCount,quoteCoverage,sectors[{name,changePercent,size,count,up,down,stocks[前40],others?}],generatedAt}；類股漲跌＝昨日市值加權
- /api/market/sector-rrg → {asOf,loadedWeeks,neededWeeks,partial,items[{name,quadrant leading|weakening|lagging|improving,close,weekChangePercent,tail[6週{date,ratio,momentum}]}],method,generatedAt}；上市 32 類股週收盤
- /api/market/institutional-rank?investor=foreign|trust|dealer|total&side=buy|sell&days=1|5&exchange=TWSE|TPEX|all → {...,items[{rank,symbol,name,exchange,netShares,netLots,estValue(股數×現價估算),price,changePercent,streakDays,streakCapped}],note}
- changelog：新增「市場熱度」頁：類股熱力圖（大小＝市值、紅漲綠跌、可點進類股）、類股輪動 RRG 四象限、三大法人買賣超雙榜（單日／近 5 日、連買連賣天數）。
- 預熱（15:30 後）：getSectorRrg()（冷快取需呼叫 3 次）、getInstitutionalRank("total","buy",1,"all")
- 導覽：「市場熱度」→ /market
- 既有問題：chipsHistory.ts DATED_TABLE_TTL_MS 今天的表也快取 7 天（同 12/23 法人初版問題）→ 應改短 TTL；全市場報價表偶爾只拿到部分股票。

## 三個 agent 共用派工規矩（重派時引用）

# 三個 agent 共用規矩（派工時引用；每條都要遵守）

## 工作位置
- 在 `d:\claude\StockWeb` 工作，commit 到分支 `claude/relaxed-curie-c69kp0`（就是目前分支，不要開新分支、不要切換）。
- 同時有另外兩個 agent 在同一個工作目錄改別的檔。

## git 規矩（違反會弄壞別人的工作）
- 只 `git add <自己改的檔>`，並用 `git commit -m "..." -- <同樣路徑>`；**絕不** `git add -A`／`git add .`；不 stash／reset／checkout 別人的變更。
- `src/lib/ai/recLedgerMath.ts` 只有換行差異，不要碰、不要提交。
- push 前 `git pull --rebase`；因別人有未提交變更而失敗就直接 `git push`，被拒絕再 pull --rebase 一次，還不行就回報，不要動別人的東西。
- 每完成一個可運作的小步驟就 commit＋push（額度可能中途用完，小步提交才不會整批丟失）。未完成的改動存成 patch 放 scratchpad 自己的子資料夾，報告寫路徑。
- commit 訊息用繁體中文，結尾加一行：`Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## 不能碰的共用檔（由 main 最後統一整合，避免三個 agent 衝突）
- `src/lib/agentApi/catalog.ts`（API 目錄、更新紀錄、catalogVersion）、`src/lib/help/manual.ts`（操作說明）、`docs/` 底下產生的手冊與 API 文件、`src/app/api/cron/warm-cache/route.ts`、`docs/architecture/ai-pipeline.md`、`PROGRESS.md`、`CLAUDE.md`。
- 需要加進這些檔的內容（新端點的 method／path／參數／回傳欄位說明、更新紀錄一句話、操作說明段落、要預熱的函式），**寫在最終報告**，main 會照抄進去。
- 不要改 AI 提示詞與 AI 參考資料（`src/lib/ai/prompts*`、`askSystemPrompt.ts`、`src/lib/ai/grounding/`）：改這些要先跑跨模型評測，本機沒有 AI 金鑰。

## 專案硬性規定
- **零花費**：只能用免費、不用綁付款的公開資料（證交所、櫃買、期交所、集保、公開資訊觀測站的公開網址／OpenAPI）。付費資料（例如 FinMind Sponsor、券商分點）一律不用。
- 證交所／櫃買／期交所有限流（428／503，IP 會被擋 30 分鐘以上）：請求一律循序、間隔 ≥2 秒，開發時用存下來的樣本檔測，不要反覆打正式來源。程式裡要有快取（照 `src/lib/data/cache.ts` 的 `cached`／`cachedWithDegradedNullTtl` 用法），抓失敗不可把 null 長時間快取。
- 已收盤／已定稿資料可長快取，但「資料日是今天」的要短快取（證交所當天會修正初版數字；見 `src/lib/data/marketHistory.ts` 的 `dayDataTtl`）。
- 使用者看得到的文字（畫面、API 說明、報告）不可提到站內的內部紀錄功能（禁用字串清單見 PROGRESS.md 接手狀態「硬性規定」與 agentApiGuide.test.ts）。
- 本專案是改過的 Next.js 16（AGENTS.md）：寫 route／page 前先看 `node_modules/next/dist/docs/` 相關章節或照專案既有寫法。
- 畫面風格沿用 12/24 新上的糖果圓潤風（`src/app/globals.css` 的變數與 class、`src/components/gauges/` 的寫法）；台股紅漲綠跌；要支援深淺色與手機寬 375 不出現橫向捲軸；動畫在 reduced-motion 時關閉。
- 同一規則／常數／計算只能有一個來源函式（CLAUDE.md「功能互通原則」）；純資料與邏輯分檔（CLAUDE.md 規則九）。

## 驗證
- 測試在 **PowerShell** 跑：`npx.cmd vitest run <檔> --testTimeout=60000`（在 Bash 跑 vitest 會出環境錯誤）。型別：`npx.cmd tsc --noEmit -p .`。
- 全套測試或 build 前用：`py -3 $HOME/.claude/claude-dev-system/tools/resgate.py run --project StockWeb --desc "<工作>" -- npx.cmd vitest run --testTimeout=60000`（build 換成 `npx.cmd next build`）；記憶體不足（exit 1）就不跑，報告寫「記憶體不足、沒有執行」。
- 新的資料解析、計算都要有單元測試（用存下來的真實樣本）。
- 本機畫面：在 **Git Bash** 用 `AUTH_GAS_URL= AUTH_STORE= npx next dev -p <你的埠>` 啟動（用本機假資料庫；PowerShell 的 `$env:X=''` 會改連正式資料庫，不可用）。先備份 `.cache/auth-dev-store.json` 到自己的 scratchpad 子資料夾，驗完還原。Playwright 可用 `C:\Users\jason\AppData\Local\Temp\claude\s\821604813057\scratchpad\UI\pw` 或 `...\scratchpad\VERIFY\` 裡已裝好的 playwright-core。

## 時限與回報
- 總時限 150 分鐘；單一步驟卡超過 10 分鐘就換做法或記成未完成；不可用超過 90 秒的 sleep。
- 每完成一個大步驟、或距離上次回報超過 10 分鐘（用 `date` 檢查），用 SendMessage 傳一兩句繁中進度給 `main`（工具沒載入先 ToolSearch "select:SendMessage"）：格式「進度 已完成/總數｜預計還需 N 分（依據）｜有沒有卡住」。
- 全程繁體中文（台灣用語）思考說明與回報。
- 交最終報告前，依自己記下的 PID 或埠號結束自己開的背景程序（dev server、測試、等待迴圈），不整批結束 node／bash。
- 暫存檔放 `C:\Users\jason\AppData\Local\Temp\claude\s\821604813057\scratchpad\<你的代號>\`。
- 最終報告（精簡）：①commit 清單；②新端點規格（給 main 寫進 catalog.ts）；③更新紀錄一句話、操作說明段落草稿；④要預熱的函式；⑤驗證方式與結果（測試數、截圖路徑）；⑥沒做完的與原因；⑦發現的既有問題。交完最終報告就結束。
