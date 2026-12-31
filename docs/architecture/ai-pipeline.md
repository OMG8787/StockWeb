# AI 管線資料流與單一真相來源地圖

> 最後更新：2026-10-06（整合稽核）。CLAUDE.md「功能互通原則」：新增或修改任何一個環節前先查這份地圖，確認上下游（快取 key 版本、紀錄欄位、看板、回測、評測、整合測試）都跟著更新，並更新這份文件。
> 守門測試：`src/__tests__/crossEntryConsistency.test.ts`（`npm test` 每次都跑）；正式資料比對：`npx tsx scripts/eval/consistency.ts`。

## 1. 總覽圖

```mermaid
flowchart TD
  subgraph 上游資料["上游資料（lib/data，各自有快取）"]
    Q[getQuote 報價]
    K[getChart 3m 日K]
    CH[getChips 三大法人]
    CR[getChipsRatios 持股結構]
    MG[marginSignal.ts 融資融券組合判讀<br/>漲跌×融資增減×融券增減，只列資訊、不計分]
    F[getFundamentals／getEarnings／重訊]
    TX[getTaiexCandles 加權 6m 日K<br/>learning:taiex:6m:{日期} 1h]
  end

  subgraph 時段["時段（唯一）"]
    MS[marketStatus.ts MARKET_SESSIONS<br/>開收盤時刻唯一定義]
    PS[pollingSchedule.ts<br/>taipeiDayKey／getTwTradingPhase]
    TS[tradingStance.ts getTradingStance<br/>立場文字／今日 vs 明日操作]
    AS[aiSchedule.ts 較強模型重寫時點]
    MS --> PS --> TS
    PS --> AS
  end

  subgraph 市況["市況（兩種、各一個定義）"]
    RG[learning/regime.ts classifyRegime<br/>多頭／空頭／盤整（學習分組）]
    WM[siteRating.ts WEAK_MARKET_RET60_PCT＋<br/>regime.ts marketReturnPct（弱市況提示）]
  end
  TX --> RG
  TX --> WM

  subgraph 評等["評等（唯一）"]
    CORE[ratingCore.ts computeRatingCore<br/>訊號→五面向→價位框架→追高→computeSiteRating]
    SR[stockRating.ts getStockRating<br/>stock-rating:v5:{代號}:{台北日期} 10 分<br/>翻轉2日確認（rating-confirm:v1）]
    HR[holdingRating.ts describeRatingForHolding<br/>含個人成本：停利提示＋持有中出場]
    CORE --> SR --> HR
  end
  Q & K & CH & CR & F --> SR
  Q & CH --> MG
  MG --> SG & AG & BR
  WM --> SR
  RG --> SR

  subgraph 入口
    SG[grounding/stock.ts 個股資料<br/>AI 問答個股題／問AI關於]
    HG[grounding/holdings.ts<br/>持股輕量清單／深度分析]
    AG[actionGrounding.ts＋actionPicks.ts<br/>今日建議／明日操作建議名單]
    TSG[grounding/techScreen.ts 技術篩選]
    QT[questionType.ts classifyQuestion<br/>題型：大盤看法／概念篩選／名詞常識／方法／持股／其他]
    CSG[grounding/conceptScreen.ts＋data/conceptScreen.ts<br/>概念篩選（抗壓、上漲趨勢、低波動、高殖利率）]
    ASK[ask.ts answerQuestion]
    AB[actionBrief.ts getActionBrief]
    BR[brief.ts 今日快報]
  end
  SR --> SG & HG & AG & TSG
  HR --> SG & HG
  AG --> AB
  AB -->|名單| ASK
  SG & HG & TSG & CSG --> ASK
  QT -->|路由：能否沿用個股頁／上文股票、能否套決策卡、附哪些資料、組哪些規則| ASK
  SR --> CSG
  TS --> ASK & AB

  subgraph AI["AI 呼叫與回答後檢查"]
    PV[provider.ts callAiProviders<br/>繁中正規化 normalizeZhTw]
    GM[gemini.ts 分級＋每日配額<br/>gemini:calls:{太平洋日}:{模型}]
    PP[ask.ts finalizeAiAnswer<br/>postProcessAiAnswer（清標記→去評等標籤→名稱星號→錯字確認句→numberGuard→ratingConsistencyGuard 先不要買刪價位→guardHeldAnswer 持有建議逐字→ensureRatingChangeExplained 評等變動補說明）<br/>→answerCardIssues＋findUngroundedPrices（股價／指數沒有出處）→同模型重生一次→仍不過：卡片問題用程式版、只剩價格／截斷就刪句／留完整句]
    NG[numberGuard.ts guardAnswerNumbers]
    PV --> GM
  end
  ASK --> PV --> PP
  AB --> PV
  AB --> NG
  BR --> PV

  subgraph 學習["評等紀錄與學習"]
    RL[ratingLog.ts logRating<br/>rating-log:v1:{日期} field＝ratingLogField]
    AJ[aiJudge.ts AI 判斷層<br/>ai-judge:v1:{日期}:{代號}，寫回紀錄 ai 欄位]
    LJ[learningStore.ts runLearningUpdate<br/>ratingLogToEval→learning:v1:eval:{日期}]
    EX[learning/experienceText.ts<br/>相似案例＋教訓]
    SB[/scoreboard、/api/learning]
    SP[simPortfolio/run.ts AI 模擬投資組合<br/>sim-portfolio:v1:state＋:tick；08:30 盤前、09:00～13:25 每 10 分連續檢查、09:30／11:00／12:30 重點、14:35 結算]
    SPA[simPortfolio/archive.ts 永久封存<br/>trades／decisions／daily:{YYYY-MM}]
    SPR[simPortfolio/review.ts 收盤後 AI 檢討<br/>learning:v1:sim-review:{日期}]
  end
  AB -->|名單代號| SP
  SR -->|source sim-portfolio| SP
  HR --> SP
  SP --> SPR
  SP --> SPA
  SR -->|source| RL
  AJ --> RL
  RL --> LJ --> SB
  LJ --> EX
  EX --> SG
  EX --> AJ

  subgraph 離線["離線工具"]
    BT[scripts/backtest run／wide／regime／weights]
    EV[scripts/eval run.ts（跨模型）＋consistency.ts（跨入口）]
  end
  CORE --> BT
  ASK --> EV
  PP --> EV
```

## 2. 每個結論／數字的唯一來源

| 結論／數字 | 唯一來源函式（檔案） | 常數 | 誰用 |
|---|---|---|---|
| 今日建議逐日存檔與計分（實際名單／暫停反事實／不追，2026-12-30 FBcb7e68） | `takeActionSnapshotDue()`（actionSnapshot.ts：結論＝使用者看到的今日建議，GitHub 排程用 quoteRelay `relayGetJson("/api/action-brief")` 向正式站拿；暫停前排名＝actionBrief.ts `getActionListForSnapshot()` 同一份共用名單；新鮮度 `snapshotFreshness()`）；計分 `scoreItem()`／`aggregate()`（純函式，官方收盤，收盤前 basePrice＝存檔當下價 baseBasis=snapshot） | `ACTION_TOP`＝5、`SNAPSHOT_HORIZONS`＝1／5／20、存檔窗口 09:30～13:30、11:00 不夠新照存標 missing | 排程（cronJobs.ts「action snapshot」，GitHub Actions）、GET /api/agent/action-snapshots；一天一份不改寫 |
| AI模擬優化倉（每筆推薦買一張、照出場規則賣，2026-12-31） | 推薦紀錄 recLedger 的 `ai`＋`ai-paused` 來源（actionBrief.ts computeActionList 寫入；`ai-paused`＝大盤暫停時 uncapped 減掉實際名單）→ `buildRecPortfolio()`（recPortfolio/core.ts，出場用 recLedgerMath `followOutcome()`，與推薦回顧一致） | `REC_PORTFOLIO_START`＝2026-12-31、`REC_LOT_SHARES`＝1000、建議比例用 simPortfolio/rules `SIM_MAX_POSITION_PCT`／`SIM_NEW_POSITION_PCT`、費用 `buyFee`／`sellFee` | /rec-portfolio 頁（讀 /api/rec-ledger＋即時價）、GET /api/agent/rec-portfolio、排程 cronJobs「rec portfolio」（recPortfolio/job.ts：新交易貼總布告欄、收盤更新後 lite AI 自我檢查；kv `rec-portfolio:v1:*`）；不動今日建議與 daily-board |
| 今日建議引用新聞的日期（2026-12-31，FBcb7e68） | `newsGroundingLine()`（參考資料每則標台北日期＋來源、超過 `NEWS_STALE_DAYS` 標舊聞）＋`checkWatchDates()`（actionBrief.ts，AI 的「留意」日期不在新聞日期或今天就標 `NEWS_DATE_UNVERIFIED_MARK`） | `lib/ai/newsDates.ts` | 今日建議卡、每日布告欄（讀同一份 AI 解說層） |
| 雙榜系統結論原因（待確認／否決／法人賣超／未達門檻） | `systemStatusOf()`（dualBoard/core.ts，讀 confirmState.pending，舊資料由 reason 推） | 門檻 `QUALIFY_MIN_SUPPORT`／`QUALIFY_MAX_AGAINST`、`VETO_FACETS` | 雙榜 divergence（pendingConfirm 不算分歧）、/api/agent/dual-board、/scoreboard/dual |
| 題型（要不要沿用個股頁／上文的股票、要不要套個股決策卡與「第一句照抄評等」、附哪些全市場資料、組哪些題型規則） | `classifyQuestion()`（questionType.ts，純函式、無 AI 呼叫） | `SCREEN_CONCEPT_LABEL`、概念條件文字 `CONCEPT_RULE_TEXT`（grounding/conceptScreen.ts） | ask.ts（唯一使用者；所有路由旗標 `stockScoped`／`genericRouting`／`tradeJudgment` 都由它推出）、askSystemCompose（`RULE_MARKET_OUTLOOK`／`RULE_SCREEN_CONCEPT`／`RULE_GENERAL_KNOWLEDGE`） |
| 概念篩選名單（抗壓性＝大盤下跌日少跌＋回撤≤中位數；上漲趨勢＝站上20日線、20日線＞季線且上升；低波動＝近20日日波動最低三成；高殖利率≥4%） | `computeConceptStats()`（data/conceptScreen.ts，母體＝技術篩選同一份前120檔、K線同一份 3m 快取、加權指數用 marketHistory `getTaiexDailyCloses()`）＋`pickConceptStocks()`（grounding/conceptScreen.ts）；每檔評等讀 `getStockRatings`＋`describeSiteRating` | `concept-screen:TW:v1`、`CONCEPT_SCREEN_MAX`＝6 | ask.ts（screen-concept 題型） |
| 技術指標數值條件名單（「RSI70以下」「K值低於30」＋可加「建議買進」） | `parseIndicatorConditions()`／`conditionsForQuestion()`（techScreenConditions.ts，純函式）解析條件；`buildConditionGrounding()`（grounding/techScreen.ts）對技術篩選掃描範圍逐檔比對，要求建議買進時再對符合者（成交金額前 `CONDITION_RATING_LIMIT`＝24 檔）算 `getStockRating`（22 秒期限，逾時照實寫只檢查幾檔）；有條件時 ask.ts 不再另等今日建議名單（`conditionScreen`） | `CONDITION_LIST_SHOW_LIMIT`＝40、`CONDITION_RATING_LIMIT`＝24 | AI 問答（技術篩選題型）；回答只能列這份名單，評測 `conditionListOnly`／`rsiConsistent` 檢查 |
| MACD 與 KD 同時即將交叉（「兩種線快線都快超過慢線」）＋最接近名單 | `rankDualNearCross()`（techScreenConditions.ts）：兩者都符合 nearCross.ts 門檻＝符合；否則兩條都在交叉前、差距都縮小且推估 ≤10 天的取最近 8 檔；MACD 門檻 `MACD_NEAR_CROSS_*`（nearCross.ts，2026-10-07 回測校準：命中 72.2→75.2%）；意圖 `TECH_FAST_SLOW_LINE_PATTERN`（intent.ts） | `DUAL_CLOSEST_MAX_EST_DAYS`＝10、`DUAL_CLOSEST_LIMIT`＝8 | AI 問答（技術篩選） |
| 算指標用的日K（盤中補今天這根；跟券商 App 一致） | `getChartLive()`／`getChartLiveWithWarmup()`（data/chartLive.ts）＝官方日K（getChart 快取 5 分）＋`overlayLiveCandle()`（data/liveCandle.ts，純函式）：報價是今天的成交（tradeTime＝交易所今天、量>0、開高低有值、非興櫃）時，盤中補／覆蓋今天這根（開高低＝今日、收＝現價、量＝累計量、`live:true`）；收盤後官方已有今天就不動，官方還沒公布前用最後成交價補 | 補的那根每次依報價快取（單檔 30 秒級；批次用全市場報價表 `getMarketQuoteMap`）重算；`completedCandles()` 排除 live（量能比、價位框架、追高防護、翻轉確認日、歷史脈絡用已收盤日K，結論保護不變） | 評等（stockRating.ts）、個股資料與指標說明（grounding/stock.ts、indicators.ts）、技術篩選／即將交叉（data/techScreen.ts，TTL 盤中改 10 分）、動能（momentum.ts）、/api/chart（圖表）；回測與歷史脈絡不經過；AI／圖表提到指標要註明「盤中訊號，收盤才確定」（`liveBarIndicatorNote()`、圖表下方小字） |
| RSI(14) 數值與算法（Wilder 平滑＝券商慣用；盤中日K只到前一個已收盤交易日） | `rsiSeries()`／`latestRsi()`（rsiFormula.ts；`signals.computeRSI`、`indicators.computeRsiSeries`、評等、技術篩選、圖表、學習特徵全吃它） | `RSI_DEFAULT_METHOD`＝"wilder"；`RatingFeatures.rsm`＝"w" 隔離舊簡單平均紀錄 | 同一檔 RSI 在個股資料／技術篩選／圖表同一個數字；AI 只能引用資料裡的 RSI（評測 `rsiConsistent`） |
| 死亡交叉說明（哪個死叉、哪一天已收盤確認或盤中、技術面判定、回測依據） | `describeDeathCrossNote()`（decisionCard.ts，結論卡一行；`tech.lastIsToday` 由 stock.ts 以日K最後一根日期對照交易所今天判定）；`describeRecentCrosses(candles, marketOpen, todayKey)` 同一個日期判斷 | `DEATH_CROSS_BACKTEST_NOTE`（回測 docs/backtest/2026-10-macd-near-cross.md：死叉後超額不顯著，評分不改） | 買賣判斷題（結論卡）；評測 `deathCrossExplained` |
| 三大法人資料日期（盤中沒有當天官方資料；公布後 10 分鐘內換成當天） | `chipsSectionTitle()`（資料標題標日期）＋`ensureChipsDateMentioned()`（chipsDateMention.ts，回答提到法人買賣超卻沒講日期就補一句註）；快取 `institutionalCacheSpec()`（data/chipsPublishWindow.ts：key 帶台北日期＋時段 a/p/z，15:00～17:30 TTL 10 分鐘） | `CHIPS_PUBLISH_WINDOW_*` | AI 問答後處理（postProcessAiAnswer）、個股資料、籌碼排行共用 `getTwInstitutionalMap()`；評測 `chipsDateMentioned` |
| 回答裡的股價／指數必須有出處 | `findUngroundedPrices()`（numberGuard.ts；同一句有點名的個股不在參考資料裡＝一定是編的；否則跟參考資料數字差 >1.2% 才算沒出處） | `UNGROUNDED_PRICE_TOLERANCE`＝0.012 | ask.ts finalizeAiAnswer（重生→刪句）、評測 `noUngroundedPrice` 檢查 |
| 評等（建議買進／先不要買、已持有字樣、理由、拉回加碼價、出場價、改判條件） | `computeRatingCore()`（ratingCore.ts）→ `computeSiteRating()`（siteRating.ts） | `QUALIFY_MIN_SUPPORT／QUALIFY_MAX_AGAINST`（actionScoring.ts）、`VETO_FACETS`、`RISK_NOTE_ONLY_GUARDS`、`NEAR_ZONE_PCT` | stockRating.ts（正式站）、5 支回測（stability.ts 帶 chipsWindow＋confirmPrev） |
| 融資融券組合判讀（追高風險／可能軋空／籌碼沉澱／空方佔優／中性） | `computeMarginSignal()`＋`marginSignalLine()`（marginSignal.ts；資料與文字在 marginSignalData.ts） | `MARGIN_SIGNAL_PRICE_MOVE_PCT`＝1、`MARGIN_BIG_CHANGE_PCT`＝3（且≥`MARGIN_MIN_CHANGE_LOTS`＝100張）、`SHORT_BIG_CHANGE_PCT`＝10（且≥`SHORT_MIN_CHANGE_LOTS`＝30張）、區塊標題 `MARGIN_SIGNAL_TITLE` | 個股資料（grounding/stock.ts，askSystemCompose 依標題帶 `RULE_MARGIN_SIGNAL`）、今日建議體檢表（actionGrounding.describeCandidate）、今日快報（brief.ts）。**只列資訊、不計分**（回測結果見 docs/backtest/2026-10-margin-signal.md）；融資融券交易日跟報價對不上時（收盤後～21 點）改用日K算那天漲跌，沒日K就不判讀；只有非中性才附 |
| 籌碼面近 N 日累計（研究用，正式站未啟用） | `sumChipsWindow()`（chipsWindow.ts） | `CHIPS_WINDOW_DAYS`＝5 | 只有 stability.ts 回測；回測沒有比單日＋2日確認好 |
| 本站把握程度（只給建議買進；高＝大盤不偏弱且連續≥3日、低＝大盤偏弱且剛轉買≤2日） | `ratingConfidence()`／`confidenceRank()`／`confidenceText()`／`describeConfidenceGrades()`（siteRating.ts）；連續天數＝confirmState.streak（沒有狀態時 `stateFromRatingLog()` 用評等紀錄回推） | `CONFIDENCE_HIGH_MIN_STREAK`＝3、`CONFIDENCE_LOW_MAX_STREAK`＝2 | describeSiteRating 評等行、今日建議排序（selectPickGroups，不再採用 AI order）與逐檔顯示、全市場推薦名單排序、技術篩選評等排序、關注清單僅關注彙整（formatWatchRatingSummary）、問高把握（RULE_HIGH_CONFIDENCE）、結論卡「把握程度（照抄）」行（decisionCard.ts，未持有且建議買進才印）；**回答後保證** `ensureStockFactsMentioned()`（stockFactsMention.ts，與現價同一個入口）：買賣判斷題／關注清單深度分析回答提到建議買進的股票卻沒講把握程度，程式插在該檔結論句後（插不進去才附在最後），2026-10-07 四入口比較 ③④② 把握程度通過率 0～75%→100% |
| 盤中 MIS 報價新鮮度（資料年齡） | `fetchMisRows()`／`withUniqueMisKey()`（twse.ts，tpex.ts 單檔共用；唯一入口） | `MIS_STALE_*`、`MIS_WALL_CLOCK_STALE_MS`；指定幾檔（`retryStale`）盤中在 ex_ch 末端加隨機不存在代號 `tse_9xxxx.tw` 當唯一快取鍵 | getQuote 單檔、listedQuoteBatch 關注清單、/api/quotes。2026-10-07 實驗：MIS 後端**依 ex_ch 字串各自快取快照**（同字串快照年齡中位 46／最大 100+ 秒），`_`、UA、Referer、cookie、delay、no-cache、http 皆無效；唯一鍵後快照年齡≈0，剩下的資料年齡（中位約 14～21 秒、偶爾 60 秒）是 MIS 各檔 row 自己的更新間隔（盤中每檔約 15～70 秒才更新一次，近收盤更慢），無法再由我們縮短。全市場表維持穩定字串（40 塊不繞過後端快取） |
| 現價（即時報價，四入口每一檔都要顯示） | `formatLiveQuote()`／`describeLiveQuoteLine()`／`parseLiveQuotes()`／`patchLiveQuotes()`（livePrice.ts，client／server 共用純函式；價格取 getQuote 即時報價，評等價不同時註明「評等以 X 計算」）；回答後保證 `ensureStockFactsMentioned()`（stockFactsMention.ts） | `LIVE_QUOTE_TITLE`、`LIVE_QUOTE_PATTERN` | 個股資料（grounding/stock.ts 每檔【即時報價】行）、持股輕量清單（grounding/holdings.ts）、AI 問答後處理（買賣判斷題＋關注清單深度分析）、今日建議卡（actionBrief.ts 每次回應用 getQuote 重算 livePrice，不進快取層；ActionBriefCard 盤中每 30 秒 /api/quotes 輪詢＋patchLiveQuotes） |
| 評等翻轉確認（新結論連續 2 個交易日才換，破底立即） | `applyRatingConfirmation()`（ratingStability.ts）→ `computeSiteRating({confirm})`（pendingChange、confirmState）；狀態 `readConfirmBase()／writeConfirmState()`（ratingConfirmStore.ts） | `MAX_GAP_DAYS`＝7、交易日＝最新一根日K日期 | stockRating（正式站）、stability.ts 回測、結論卡主要風險 |
| 評等快取＋I/O | `getStockRating()`／`getStockRatings()`（stockRating.ts） | `STOCK_RATING_TTL_MS`＝10 分、失敗 60 秒 | 個股資料、持股、今日建議、技術篩選、AI 問答名單行、consistency 評測 |
| 評等文字（給 AI 與名單） | `describeSiteRating()`（siteRating.ts） | `SITE_RATING_TITLE` | 個股資料、今日建議名單與「先不要買」區、AI 問答全市場名單、持股（未持有） |
| 價位框架（支撐／壓力／支撐區／出場／不追價） | `ratingPriceFramework()`（ratingCore.ts，興櫃不給）→ `computePriceFramework()`（priceLevels.ts）；**出場價＝近端停損 `entryStop()`＝`computeHoldingStop()` 不帶成本（2026-12-22，離現價最多 `HOLDING_STOP_MAX_PCT`＝8%；遠端出場價只留在 `zoneExit` 給回測）**；拉回加碼價必須高於出場價，否則不給（siteRating.ts、describePriceFramework 同一條） | `MIN_CANDLES`、`NEAR_ZONE_PCT`、`HOLDING_STOP_MAX_PCT` | 評等（存在 StockRatingResult.framework）、個股資料【價位參考】（評等失敗時的備援也走同一個） |
| 含成本的持股結論＋持有中出場 | `describeRatingForHolding()`（holdingRating.ts）＋`computeHoldingStop()`（holdingStop.ts）＋`applyHoldingCost()／checkTakeProfit()`（siteRating.ts） | `TAKE_PROFIT_PEAK_GAIN_PCT`＝8、`TAKE_PROFIT_GIVEBACK_FLOOR_PCT`＝0；**停利只在有買進日（`buyDate`）時判斷、只看買進日（含）之後的日K，沒有買進日就不觸發**（2026-10-06 國巨：舊近似法抓到幾個月前的高點）。買進日資料流：`WatchlistItem.buyDate／buyDateSrc`（watchlist.ts，股數由空變 >0 自動記台北今天＝auto、使用者改＝user 不被覆蓋、加碼不變、買回重設、賣出紀錄帶 `buyDate`）→ CSV（watchlistCsv.ts 末尾 3 欄）→ ChatWidget → /api/ask `parseHoldings` → `HoldingInput.buyDate` → grounding/holdings.ts、ask.ts（個股題）→ `describeRatingForHolding({costBasis, buyDate})`；模擬組合傳 `holdings.buyDay` | 個股資料（帶 costBasis＋buyDate）、`rateHoldings()`（輕量清單、深度分析、持股彙整） |
| 「賣哪些」彙整 | `formatHoldingRatingSummary()`（holdingRating.ts） | `HOLDING_SUMMARY_TITLE` | 輕量清單、深度分析 |
| 今日建議名單（分組上限、去重、不建議追） | `selectPickGroups()`、`selectNotChase()`（actionPicks.ts）；不建議追最後再用 `getStockRating` 驗證不是建議買進（actionGrounding.ts） | `PICK_GROUP_LIMIT`＝5、`NOT_CHASE_MAX_SUPPORT`＝1、`NOT_CHASE_VERIFY_ATTEMPTS`＝3 | 今日建議卡片、AI 問答全市場推薦（只取名單代號，評等行即時重讀） |
| 操作計畫（明日開盤／盤中可分批買、拉回加碼、出場） | `buildPlan()`（actionPicks.ts，價位全部來自評等） | — | 今日建議／明日操作建議 |
| 時段（盤前／盤中／盤後定價／收盤後／週末） | `getTwTradingPhase()`（pollingSchedule.ts） | 開收盤時刻 `MARKET_SESSIONS`、`TW_PRE_MARKET_START_MINUTES`（marketStatus.ts）；`TW_LIVE_END_MINUTES`＝14:30（pollingSchedule.ts） | tradingStance、ratingLog session、learningStore、評測假時鐘 |
| 盤中／收盤徽章 | `getMarketStatus()`（marketStatus.ts） | 同上 | UI、ask.ts 指標「盤中會變動」提示 |
| 台股休市日（國定假日、春節結算日） | `twHolidayName()`／`isTwTradingDay()`／`nextTwTradingDay()`／`prevTwTradingDay()`／`twClosedReason()`（marketStatus.ts） | `TW_MARKET_HOLIDAYS`（twHolidayData.ts，證交所公告，`scripts/update-tw-holidays.py` 產生；每年 11 月前補隔年，twHolidays.test.ts 會擋） | getMarketStatus、getTwTradingPhase（假日＝weekend）、lastSessionOpenMs、tradingStance 下一個開盤日、actionStability 凍結代號、aiSchedule 重寫時點、simIntraday 盤中掃描、alerts/check 的 twMarket、AI「今天／最近一個交易日」用字 |
| 回答立場文字、今日／明日模式、標題 | `getTradingStance()`（tradingStance.ts） | — | ask.ts、actionBrief.ts、ActionBriefHeading |
| 台北日期 | `taipeiDayKey()`（pollingSchedule.ts） | — | 所有快取 key、評等紀錄、ask.ts 歷史期間（2026-10-06 起 ask.ts 也改用它） |
| 較強模型重寫時點 | `actionBriefSlot()`／`dailyBriefSlot()`（aiSchedule.ts） | `ACTION_BRIEF_SLOTS_*`、`DAILY_BRIEF_SLOTS_*`、`AI_JUDGE_DAILY_CALL_LIMIT`＝10 | actionBrief.ts AI 解說層、brief.ts |
| 市況（學習分組） | `classifyRegime()`（learning/regime.ts）＋`getMarketRegime()`（regimeData.ts） | `REGIME_MA_DAYS`＝60、`REGIME_BAND_PCT`＝2、`REGIME_SLOPE_LOOKBACK`＝20 | 評等紀錄 rg、相似案例、權重、快報存檔、backtest/weights.ts |
| 市況階段（依市況分開回測） | `classifyPhase()`（learning/regime.ts）＝`classifyRegime()`＋崩盤 | `CRASH_RET20_PCT`＝−8 | scripts/backtest/regimeVariants.ts（建議卡與模擬組合各版本依市況計分；尚未接到正式站切換） |
| 弱市況提示 | `marketReturnPct()`（regime.ts）＋`weakMarketNote()`（siteRating.ts） | `WEAK_MARKET_RET60_PCT`＝5（backtest `REGIME_RET60_PCT`／`REGIME_A_PCT` 直接 import 它） | 評等 marketNote、今日建議頁首、回測市況分段 |
| 評等紀錄 key／field | `ratingLogKey()`／`ratingLogField()`（ratingLog.ts） | `RATING_LOG_KEY_PREFIX`＝`rating-log:v1:` | ratingLog、aiJudge（寫 ai 欄位）、learningStore、ratingChange |
| 評等紀錄 → 學習紀錄欄位對應 | `ratingLogToEval()`（learningStore.ts） | — | 每日學習工作 |
| 獎勵 | `computeOutcome()`、`conclusionReward()`、`tradeReward()`（learning/reward.ts） | 成本 `TRADE_COST_PCT`＝`TW_ROUND_TRIP_COST_PCT`（0.585%）、回撤懲罰 0.5 | 學習工作、backtest/weights.ts、模擬投資組合平倉 |
| 交易費率 | `lib/tradingCosts.ts`（純資料） | `TW_BUY_COMMISSION_RATE`、`TW_SELL_COMMISSION_RATE`、`TW_SELL_TAX_RATE`、`TW_ROUND_TRIP_COST_PCT` | 關注清單損益（portfolio.ts）、學習獎勵、模擬投資組合 |
| AI 模擬投資組合買賣 | `planSimOrders()`（決策＋選或不選原因）→`decideFill()`（漲跌停鎖死、五檔成交價、成交量上限、盤後定價）→`executeSimOrders()`／`applySimOrder()`（simPortfolio/rules.ts，純函式）；盤口 `getSimDepth()`（depth.ts，讀 MIS u／w／a／b／f／g／v，用 twse.ts 的 fetchMisRows）；`runSimPortfolio()`（run.ts，I/O） | `SIM_INITIAL_CAPITAL`、`SIM_MAX_POSITIONS`、`SIM_NEW_POSITION_PCT`、`SIM_MAX_POSITION_PCT`、`SIM_ADD_POSITION_PCT`、`SIM_MIN_TRADE_AMOUNT`、`SIM_LIMIT_LOCK_PCT`（讀不到五檔時的保守備援）、`SIM_MAX_VOLUME_SHARE`＝5%、`SIM_FIXED_FILL_TIME`＝14:30、`SIM_SLOTS`（08:30 盤前＋三個重點時點＋14:35 結算）、`simTickAt()`／`SIM_TICK_*`（09:00～13:24 每 30 分鐘連續檢查格子（12/29 由 10 分改 30 分））、`simSlotCandidates()`＋`pickSimRun()`（run.ts，三條路線共用的時點挑選：固定時點沒做過優先，否則 tick）；`planSimOrders({mode:"tick"})` 只做停損、停利紀律（`checkTakeProfit()` 價格觸發）與新買進，評等轉弱賣出與加碼只在重點時點（2026-12-29） | 候選讀 getActionBrief().picks＋getStockRating（重點時點帶 source `sim-portfolio`；盤前與 tick 不帶、只讀空位＋`SIM_TICK_EXTRA_CANDIDATES` 檔）；持有中讀 describeRatingForHolding＋computeHoldingStop；觸發＝排程工作清單 `SCHEDULED_JOBS`（lib/cronJobs.ts，GitHub Actions 每 5 分鐘）／`/api/cron/sim-portfolio`；顯示＝`/api/sim-portfolio`→首頁卡＋/portfolio |
| AI 模擬投資組合（保守派，2026-12-28） | `planConservative()`（simPortfolio/rulesConservative.ts，純函式：停損＝買價−2×ATR14 固定、停利紀律（2026-12-29 起每次檢查）、獲利保護線、20 日期限每週延長、停損冷卻、R1～R4 否決、大盤閘門、急跌壓 3 檔＋00632R、急漲 00631L；`focus:false`＝tick 不加碼）→ 成交沿用 `executeSimOrders()`；`runConservativePortfolio()`（runConservative.ts，I/O；`gatherCons()` 重點／tick／盤前共用，tick 不讀持股評等與日K、沒空位不抓候選；每日規則在當天第一次執行時跑） | `CONSERVATIVE`（simPortfolio/profiles.ts，唯一來源）、`SIM_ETF_SELL_TAX_RATE`＝0.1%（rules.ts） | 候選讀 `getUncappedActionList()`（actionBrief.ts，action-list:v11 的 `uncapped`＝MA60 暫停縮量前的名單；今日建議／AI 清單仍照縮量版）＋getStockRating（不帶 source、不記評等紀錄）＋加權 2 年日K `getTaiexCandlesLong()`；觸發＝`SCHEDULED_JOBS`「sim portfolio conservative」／`/api/cron/sim-portfolio?profile=conservative`；顯示＝`/api/sim-portfolio?profile=conservative`→首頁卡與 /portfolio 的積極派／保守派切換 |
| Muse 提案影子組合（2026-12-28） | 同保守派引擎：`runConservativePortfolio({profile:"muse"})`、`planConservative({params})`；參數唯一來源 `consParamsOf()`（simPortfolio/proposal.ts：Muse＝提案參數、保守派＝採用後的 `consParams`）；送出／採用／回測寫回＝`submitProposal()`／`adoptProposal()`／`attachProposalBacktest()`；採用條件 `adoptCheck()`＋`backtestBeats()` | `CONS_TUNABLE`、`validateConsOverrides()`、`resolveConsParams()`（profiles.ts，可調參數與範圍唯一來源）、`SIM_ADOPT_MDD_TOLERANCE`（proposal.ts） | 觸發＝`SCHEDULED_JOBS`「sim portfolio muse」；API＝/api/sim-portfolio/proposal（GET／POST 提案／PATCH backtest、adopt）、/api/sim-portfolio/compare（四方比較，Muse 自己的倉用 `summarizeSim()`）；回測＝scripts/backtest/simProposal.ts（simRules.ts 的 `simulate()`＋`variantFromParams()`）；顯示＝/portfolio 第三個分頁、路線比較表 |
| 相似案例＋教訓 | `describeExperience()`（learning/experienceText.ts）→ `lookupSimilar()`／`matchLessons()` | `SIMILAR_CASES_TITLE`、`LESSONS_TITLE` | 個股資料、AI 判斷層 |
| 評等跟前一交易日不同的說明 | `describeRatingChanges()`（ratingChange.ts，讀評等紀錄；持有中另比對已持有大類 續抱／減碼／出場，改變的面向附現在數字）；回答沒交代時 `ensureRatingChangeExplained()` 補程式說明 | `RATING_CHANGE_TITLE`、`RATING_CHANGE_APPENDIX_TITLE`、ask.ts `RATING_CHANGE_MAX`＝15 | ask.ts（個股題、關注清單／持股題、全市場名單） |
| 持有中持有建議逐字一致 | `guardHeldAnswer()`（ratingConsistencyGuard.ts：讀【持股評等彙整】或評等行『已持有』，改寫矛盾動作／混寫／虧損寫獲利吐回，沒寫就補一行）；彙整賺賠 `holdingPnlTag()`（holdingRating.ts）；停利標籤 `takeProfitHoldingLabel()`（siteRating.ts，單一動作） | `HELD_LABEL_APPENDIX_TITLE` | ask.ts postProcessAiAnswer（評測共用） |
| 模型標示 | `modelInfo()`（modelName.ts） | — | AI 問答回答、今日建議、快報、AI 判斷層（紀錄 ai.model）、回饋（前端帶回 model）、/scoreboard 各模型區塊 |
| Gemini 配額 | `premiumCallAllowed()`（gemini.ts） | 每模型每天 18 次、依用途優先序（今日建議＞快報＞AI 判斷） | 所有走非 lite 模型的呼叫（premium 與 standard 退到非 lite 時都經同一個計數） |
| 個股結論卡（買賣判斷題）、比較題程式結論 | `describeDecisionCard()`、`pickForComparison()`（decisionCard.ts，讀 getStockRating 同一份評等；已持有用 describeRatingForHolding 的結果） | `DECISION_CARD_TITLE`、`COMPARISON_PICK_TITLE` | ask.ts（grounding/stock.ts `decisionCard` 選項） |
| 顯示用股名（去「*」標記） | `stripNameMarker()`／`stripNameMarkersInText()`（fuzzyName.ts） | — | describeSiteRating、個股資料、結論卡、回答後處理 |
| AI 供應商使用順序 | `resolveAttempts()`（aiOrder.ts：自訂或自動排序 `autoProviderOrder()`、多金鑰 `providerKeys()`、今日額度用完 `isDailyQuotaError()`／`markQuotaExhausted()` 跳到重置時間）→ provider.ts `orderByHealth()`（熔斷中排最後） | `ai:order:v1`、`AUTO_MIN_SAMPLES`＝30、`AUTO_SWAP_MARGIN`＝0.08；Claude 永遠最後且需 ALLOW_PAID_AI | 所有 `callAiProviders()` 呼叫（評測 forceProvider 除外）；/admin「🤖 AI 排序」 |
| 多方比對（報價正確性） | `judgeQuoteConsensus()`（lib/data/consensus.ts；採信順序 官方即時＞官方盤後日行情＞Yahoo）← `checkSymbolData()`（dataCheck.ts）；差異寫 `logDiscrepancies()`（discrepancyLog.ts） | `FIELD_TOLERANCE`、`SYNC_WINDOW_MS`＝3 分 | /api/agent/data-check、grounding/stock.ts（背景比對＋`recentMismatchNote()` 不一致才附一行） |
| 多來源新聞 | `aggregateNews()`／`fetchStockNewsSources()`／`fetchExtraMarketNews()`（lib/data/newsSources：Google News、鉅亨網、Yahoo 股市 RSS、官方重大訊息、Finnhub；allSettled＋每來源 6 秒逾時；`dedupeSourcedNews()` 重複留權威高的） | 權威 official＞media＞social（`AUTHORITY_RANK`） | 新聞牆頁面層 `getFeedExtras()`（lib/newsExtras.ts，**AI 用的 getNewsFeed 不變**）；個股參考資料（系統開關 museNewsInAi 打開才用）；Muse 社群貼文佐證候選 |
| Muse 寫入的新聞／社群貼文 | `listUsableAgentNews()`（agentApi/newsStore.ts：排除查無代號與超過 72 小時）；佐證 `corroborate()`（newsCorroborate.ts，關鍵詞重疊、不用 AI）；AI 區塊 `describeAgentNews()`（grounding/agentNews.ts，`MUSE_NEWS_TITLE`）＋規則 `RULE_SOCIAL_UNVERIFIED`（有區塊才組入） | `CORROBORATE_WINDOW_HOURS`＝72、`MUSE_NEWS_MAX`＝5；系統開關 `museNewsInAi` 預設關 | /news 新聞牆（標示 Muse 寫入／平台／佐證）、grounding/stock.ts（開關打開才附）；新聞不進評等分數 |
| 回答後檢查 | `finalizeAiAnswer()`→`postProcessAiAnswer()`（ask.ts，評測 run.ts 共用，含重生 `regenerateTurns()`）；`answerCardIssues()`（decisionCard.ts：第一句與結論卡一致、建議買進禁等回檔字眼、比較題每檔講到自己的結論、截斷）；`guardAnswerNumbers()`（numberGuard.ts）；`guardAvoidPriceAdvice()`（ratingConsistencyGuard.ts）；`normalizeZhTw()`（provider.ts 內建，所有 AI 呼叫） | — | 見第 5 節矩陣 |

## 3. 快取一覽（key、TTL、版本）

| 快取 | key | TTL | 版本史／備註 |
|---|---|---|---|
| 個股評等 | `stock-rating:v9:{代號}:{台北日期}`（v9＝2026-12-22 近端停損） | 10 分（失敗 60 秒） | 不含市場（避免同一檔有無市場各算一份）；改評等規則或 StockRatingResult 欄位要升版 |
| 技術篩選（成交金額前 120 檔台股＋60 檔美股的指標狀態） | `tech-screen:{TW｜US}:v6` | 盤中 10 分、收盤後 3 小時（SWR 1 小時） | v6：盤中用即時價補今天這根日K；v5：RSI 改 Wilder；v4：MACD 即將交叉門檻回測重校＋IndicatorState.macdReading；v3：KD 券商遞迴版 |
| 動能多訊號 | `momentum:{市場}:{minSignals}:v4` | 同上 | v4：盤中補今天這根日K；v3：RSI Wilder |
| 三大法人全市場表 | `chips:TW:institutional:v3:{台北日期}:{a｜p｜z}` | 一般 1 小時；15:00～17:30 公布窗口（p）10 分鐘 | 公布前（a）、窗口（p）、之後（z）各自一份，跨過 15:00 不沿用公布前的表（chipsPublishWindow.ts）；回答裡法人資料日期由 `ensureChipsDateMentioned` 保證 |
| 今日建議程式名單層 | `action-list:v11:{台北日期}:{today｜next-open}` | 10 分（2026-12-28 起過期後同 key 內寬限 12 小時：先回舊名單、背景重算，最多等 15 秒；`/api/action-brief` 25 秒內回應，完全沒有名單才回 503） | 名單、結論、價位、操作計畫、每檔程式風險原句 riskNote（v4：卡片「風險」優先用評等的具體短線風險，不用 AI 的泛用句；v5：KD 改券商遞迴算法；v9：2026-12-22 近端停損＋名單品質規則）；跟評等各自 10 分鐘，最壞相差一個 TTL（見第 6 節 P-2） |
| 今日建議名單共用副本（2026-12-29） | `action-list-shared:v11:{台北日期}:{today｜next-open}`（**Turso**，`readDurable／writeDurable`，data/durable.ts） | 保留 26 小時；10 分鐘內視為新鮮 | 排程搬 GitHub 後 Vercel 與 GitHub 共用同一份名單：`getActionList()` 快取沒中時先讀這份，10 分鐘內直接用、不重算；否則現算並寫回（輸入不完整不寫）。`peekActionList()`（每日布告欄清單）快取沒中時也讀這份 |
| 今日建議上一份名單存檔 | `action-list-last:v1:{資料已定時段代號}`（2026-12-29 起存 Turso，兩邊共用） | 62 小時 | 平日 22:00～隔天 08:30、週末同一代號（上一個交易日）；只存輸入完整那次的名單評等；重算時上一份名單的股票只有被重新評等為不建議買進才換掉（`actionStability.ts`）。輸入不完整（`degradedReasons`）的名單只快取 1 分鐘、不存檔 |
| 今日建議 AI 解說層 | `action-brief-ai:v3:{台北日期}:{模式}:{時點}`＋`…:latest` | 時點值 36 小時、latest 7 天 | 名單或評等字樣變動的股票不沿用舊解說；不跨日 |
| 今日快報 | `daily-brief:v10:{時點}`＋latest | 同上 | 存檔 `brief-archive:v1:{日期}` 400 天 |
| AI 判斷層 | `ai-judge:v1:{日期}:{代號}` | 30 小時；失敗冷卻 30 分 | 每天最多 10 次呼叫 |
| 加權指數日K | `learning:taiex:6m:{台北日期}` | 1 小時（失敗 60 秒） | 市況與弱市況提示共用 |
| 評等紀錄 | `rating-log:v1:{日期}` hash，field `{代號}#{結論}` | 400 天 | HSETNX：同日同結論只記第一次 |
| 評等翻轉確認狀態 | `rating-confirm:v1` hash，field＝代號，{cur, base} | 30 天 | 同實例同日同檔 base 放記憶體；狀態沒變不寫；fail open＝不確認 |
| 學習紀錄 | `learning:v1:eval:{日期}`、`learning:v1:*` 彙總 | 400 天；讀取記憶體 10 分 | |
| 模型統計 | `ai-model-stats:v1:{日期}` | — | 回饋與使用次數 |
| AI 模擬投資組合 | `sim-portfolio:v1:state`（單一 JSON：現金、持股、近期交易 400 筆（完整的在封存）、每日淨值、檢討 20 篇、盤後定價委託、冪等時點、`premarket` 今日盤前名單）＋鎖 `sim-portfolio:v1:lock` 240 秒＋連續檢查摘要 `sim-portfolio:v1:tick`（`SimTickSummary`：day、last 格子、count、trades、lastAt、note、holiday） | 永久 | 重點／盤前／結算執行一次約 3～4 個指令；連續檢查沒成交只寫 tick 小 key（加鎖 2 個指令），有成交才寫 state＋封存；頁面讀取每個執行個體記憶體 60 秒。要重置就把 key 升版 |
| AI 模擬投資組合（保守派） | `sim-portfolio:conservative:v1:state`（同一份 SimState 結構，另有 `cons`＝每檔最高價／期限段落、停損冷卻、急跌狀態、每日規則日期；`lastDecision`＝最近一次決策）＋鎖 `sim-portfolio:conservative:v1:lock`＋摘要 `sim-portfolio:conservative:v1:tick`（Muse 同樣有 `sim-portfolio:muse:v1:tick`） | 永久 | 2026-12-28 新增；不寫封存與 AI 檢討，每時點約 3 個指令；tick 沒成交且每日規則已跑過時只寫摘要 |
| Muse 提案影子組合 | `sim-portfolio:muse:v1:state`（SimState＋`proposal`、`proposalHistory`）＋鎖 `sim-portfolio:muse:v1:lock`；保守派狀態另有 `consParams`、`adoptions` | 永久 | 2026-12-28 新增；沒有提案時每個時點每個執行個體只讀 1 次 |
| 模擬組合檢討 | `learning:v1:sim-review:{日期}` | 永久 | 含程式整理的事實（facts）與 AI 文字 |
| 模擬組合永久封存 | `sim-portfolio:v1:trades:{YYYY-MM}`（list，每筆交易含未成交＋評等快照＋盤口）、`…:decisions:{YYYY-MM}`（list，每時點決策與選／不選原因；tick 的 kind＝tick、只列有動作的）、`…:daily:{YYYY-MM}`（hash，每日淨值＋持股快照） | 永久 | 每個重點／結算時點 1 個 pipeline 寫入；tick 只有成交時寫（不含 daily）；讀取 `/api/sim-portfolio/archive`、`scripts/check-sim-portfolio.py`、/portfolio「完整紀錄」 |
| 回饋 | `ask-feedback:v1`（list） | — | 含 model（AI 回覆回饋）、rating=site（全網站回報） |
| 供應商表現（自動排序依據） | `ai-provider-stats:v1:{台北日期}` hash，field `{供應商}\|{ok,fail,ms,rulePass,ruleFail}` | 120 天；自動排序讀近 7 天、記憶體 10 分 | provider.ts 每次嘗試、ask.ts 回答後檢查 |
| AI 使用順序設定 | `ai:order:v1`（{mode, entries}） | 永久；記憶體 60 秒 | /admin「🤖 AI 排序」 |
| 今日額度用完 | `ai:quota-out:v1:{供應商}\|{模型}\|{第幾把金鑰}` | 到重置時間（最多 6 小時再查） | Gemini 美西午夜、其他台灣午夜 |
| 多方比對 Yahoo 報價 | `yahoo-tw-quote:v1:{代號}.TW／.TWO` | 60 秒 | 只比對不顯示 |
| 最近一次比對結果 | `data:check:last:v1:{代號}` | 15 分 | AI 參考資料只讀它 |
| 資料差異紀錄 | `data:discrepancy:v1:{台北日期}`（list，JSON）＋去重 `data:discrepancy:seen:v1:…`＋計數 `data:discrepancy:count:v1:{日期}` | 45 天；每天最多 2000 筆 | agent C 歸檔到試算表 |

### 儲存後端與分流（2026-12-28 加 Turso）

- 唯一入口：`src/lib/data/kv.ts` 匯出的 `redis`。後端優先順序：有 `TURSO_DATABASE_URL`＋`TURSO_AUTH_TOKEN` → Turso；否則 Upstash（`KV_REST_API_*`）→ Vercel Runtime Cache（`runtimeKv.ts`／`durableKv.ts`）→ 本機純記憶體。沒設 Turso 時行為與之前完全相同。
- Turso 版是 `routedKv.ts`（分流）＋`tursoKv.ts`（libSQL 實作 Redis 指令，一鍵一列 `kv(k,t,v,x)`，序列化規則照 `upstashCodec.ts`＝Upstash 原樣）。分流規則唯一來源 `kvRouting.ts`：`cache.ts` 的通用快取（上表的評等、名單、篩選、AI 解說層、快報等用 `cached()`／`readThroughSwr()`／`peekCached()`／`writeCached()` 的 key）與 `CACHE_ONLY_PREFIXES` 走 Runtime Cache、不寫 Turso；其餘（評等紀錄、預測帳本、模擬組合、帳號資料表 `tbl:v1:*`、布告欄、回饋、鎖、計數）寫 Turso。
- 帳號資料庫 `AUTH_STORE=redis`＋有 Turso 時，`RedisTableStore` 直接用同一個 Turso 版 `redis`（`store.ts` `getStore()`）。
- 往返數：單一指令 1 次 HTTP；pipeline 整批合併成 1 次 batch；hset／hdel／sadd 是 1 次 write 交易。
- 搬移：`scripts/migrate-redis-to-turso.ts`（只讀 Upstash；`--dry-run`／`--verify`）；切換步驟見 `docs/turso-setup.md`。新增會寫 Redis 的功能時，先判斷是快取還是永久資料：快取的 key 要嘛走 `cache.ts`，要嘛加進 `CACHE_ONLY_PREFIXES`。

## 4. 入口 × 使用的來源矩陣

| 入口 | 評等 | 價位 | 持股成本 | 時段立場 | 弱市況 | 相似案例／教訓 | AI 判斷層 | 評等紀錄 source |
|---|---|---|---|---|---|---|---|---|
| AI 問答個股題 | getStockRating | 評等的 framework | 有持股就帶 costBasis＋buyDate | stanceLine | 評等 reason/marketNote | ✓（experienceText） | 1～2 檔時寫紀錄（不顯示） | `ai-ask` |
| 個股頁「問AI關於」 | 同上 | 同上 | 同上 | 同上 | 同上 | ✓ | 同上 | `stock-button` |
| 關注清單深度分析 | rateHoldings＋buildStockGrounding（前 12 檔） | 同上 | ✓ | ✓ | ✓ | ✓（前 12 檔） | ✗ | `ai-ask` |
| 持股輕量清單（賣哪些） | rateHoldings | 持有中出場參考 | ✓ | ✓ | ✓ | ✗ | ✗ | `ai-ask` |
| AI 問答全市場推薦 | 今日建議名單代號＋即時 getStockRatings＋describeSiteRating | 評等行內 | ✗ | ✓ | ✓ | ✗ | ✗ | `ai-ask` |
| 技術篩選 | getStockRatings | 評等行內 | ✗ | ✓ | ✓ | ✗ | ✗ | `tech-screen` |
| 今日建議／明日操作建議 | getStockRatings（前 8 檔合格候選）＋不建議追驗證 | buildPlan（評等價位） | ✗ | getTradingStance | 頁首 marketNote | ✗（見 P-5） | 時點批次寫紀錄（不顯示） | `today-brief` |
| 今日快報 | ✗（不做個股結論） | ✗ | ✗ | ✗（自有時點） | ✗ | ✗ | ✗ | — |
| /scoreboard | 讀學習彙總 | — | — | — | — | — | 冠軍／挑戰者 | — |
| 雙榜（/scoreboard/dual、GET /api/agent/dual-board） | getStockRating（不帶 source，不寫評等紀錄）＋小奧策略經 `evaluateStrategy()` | — | ✗ | ✗ | 評等本身 | ✗ | ✗（全程程式計算） | — |
| 每日布告欄清單（GET /api/agent/daily-board、/admin 布告欄） | 只讀：`peekActionList()`（已快取名單）＋`peekActionAiText()`（AI 解說層的留意／不建議追句子與模型）、不建議追句子同今日建議卡 `notChaseSentence()`、暫停反事實同存檔 `wouldPickOf()`、預測重點讀 `listPredictions()`＋`summarize()`／`stockVsRating()`、`getSimPortfolioView()`、`listSims`／`listSimHistories`＋`livePrices()`／`valueSim()` | — | ✗ | ✗ | 名單附的評等與價位 | ✗ | ✗（`lib/dailyBoard`，不重算、不寫入） | — |
| 回測 | computeRatingCore（同一核心） | 同一核心 | — | — | 門檻同一常數 | — | — | — |

## 5. 回答後檢查矩陣

> AI 問答後處理（`postProcessAiAnswer`）末端另有三個「補程式說明」（第三個 `ensureStockFactsMentioned`：現價＋把握程度，stockFactsMention.ts）：`ensureRatingChangeExplained`（評等跟前一交易日不同）與 `ensureMarginSignalMentioned`（個股資料有「融資融券組合判讀」【訊號】、回答提到該檔卻沒講出訊號名稱，marginSignal.ts）；評測走同一路徑。；末端再加 `ensureChipsDateMentioned`（chipsDateMention.ts）：回答提到三大法人買賣超、資料卻不是今天的（盤中沒有官方當天資料）而沒講日期時，補一句程式寫好的註。

| AI 入口 | 繁中正規化 | 清內部標記 | 去評等標籤 | numberGuard（價位抄錯） | 先不要買刪價位 | 結構化輸出 |
|---|---|---|---|---|---|---|
| AI 問答（含持股、問AI關於） | ✓ | ✓ | ✓ | ✓ | ✓ | 結論卡＋回答後檢查不過時同模型重生一次、仍不過用程式版（模型標示「本站程式版」） |
| 今日建議／明日操作建議 | ✓ | — | — | ✓（AI 只回 JSON 解說，價位由程式寫） | 不需要（先不要買不顯示價位） | JSON |
| 今日快報 | ✓ | — | — | ✗（見 P-4） | ✗ | — |
| 模擬組合每日檢討 | ✓ | — | — | ✗（只寫檢討、不給價位建議；事實由程式整理，AI 失敗用程式版） | — | — |
| AI 判斷層 | ✓ | — | — | — | — | JSON，調整幅度程式夾在 ±1 級 |
| 新聞分類 | 關閉（純分類） | — | — | — | — | JSON |

## 6. 一致性稽核結果（2026-10-06）

### 已修（結構性保證＋整合測試守門）

| # | 嚴重度 | 問題 | 修法 | commit |
|---|---|---|---|---|
| F-1 | 高 | 今日建議 slotCached 後名單／價位可比個股評等舊數小時、甚至跨日 | 拆兩層：名單即時（10 分）、AI 解說依時點（不跨日、名單變動不沿用） | `f4f4d9f`（今日建議排程 agent） |
| F-2 | 高 | 「不建議追」用候選股自己的支持數挑，可能點名評等其實是建議買進的股票（今日建議說不要追、問 AI 卻說建議買進） | 挑中後用 getStockRating 驗證，是建議買進就換下一檔；支持數改用評等的 | `cd91895` |
| F-3 | 中 | 今日建議體檢表的五面向／支持數是另算的（漲幅榜候選沒有技術訊號＝技術面無資料），跟同一份參考資料裡評等行的支持數不同 | 已評等的候選股，體檢表改用評等那份五面向 | `cd91895` |
| F-4 | 中 | 「資料→結論」組裝有 5 份（stockRating＋4 支回測），回測量到的可能不是正式評等 | 抽成 ratingCore.ts 唯一核心；3,777 組輸入舊新逐值相同；守門測試禁止別處呼叫 computeSiteRating／computePriceFramework | `8c2ced0`、`a822292` |
| F-5 | 中 | AI 問答全市場推薦自拼評等行（缺價位與改判條件），且用今日建議快取裡的舊字樣 | 名單代號沿用今日建議，評等行一律即時 getStockRatings＋describeSiteRating | `b9ca0ec` |
| F-6 | 低 | 評等失敗時個股資料的備援價位用 1 年日K，評等用 3 個月，恢復後價位會變 | 備援改用 ratingPriceFramework（同規則、同日K） | `8c2ced0` |
| F-7 | 低 | 開收盤時刻在 marketStatus 與 pollingSchedule 各寫一份（9:00、13:30、15:00、8:30） | marketStatus.ts MARKET_SESSIONS 唯一定義，pollingSchedule 引用；時段一致性測試一週每 5 分鐘 | `db43354` |
| F-8 | 低 | 評等紀錄 field `代號#結論` 在 4 個檔案手拼 | ratingLogKey／ratingLogField；守門測試 | `38311a1`（ratingChange 由作者 `e3460bd` 跟進） |
| F-9 | 低 | 回測市況門檻 5 寫死兩份 | import WEAK_MARKET_RET60_PCT | `8c2ced0` |
| F-10 | 低 | ask.ts 自己算台北日期 | 改用 taipeiDayKey | `b9ca0ec` |

### 待協調／待決定

| # | 嚴重度 | 問題 | 建議 |
|---|---|---|---|
| P-1 | 中 | 國定假日：getTwTradingPhase、tradingStance「下一個交易日」、aiSchedule 都只看週一～五（同一個假設，至少彼此一致），連假時會說「明天開盤」 | 需要時新增一份 `twHolidays.ts` 純資料（每年證交所公告），三處都讀它；要使用者決定是否值得每年維護 |
| P-2 | 低 | 今日建議名單層與個股評等是兩個各 10 分鐘的快取，最壞可能相差一個 TTL（名單建好後評等先刷新） | 名單層在回應時對名單代號重讀 getStockRatings（快取命中、不多打上游）覆寫 label／plan；或名單層 TTL 改短。交今日建議 agent 評估 |
| P-3 | 低 | 持股入口（輕量／深度）寫評等紀錄 source 都是 `ai-ask`，看板分不出持股入口 | 新增 `holdings` source（RatingSource＋RATING_SOURCE_LABEL＋check-rating-log.py），需確認看板與 python 腳本一起改 |
| P-4 | 低 | 今日快報沒有 numberGuard（快報不做個股評等，但會寫個股漲跌與價位） | 快報 AI 輸出後套 guardAnswerNumbers(text, grounding)；brief.ts 由排程 agent 負責，交其評估 |
| P-5 | 低 | 今日建議 AI 解說沒帶相似案例／教訓（個股資料與 AI 判斷層有） | 若要帶，名單每檔附 describeExperience 的一行；會加長提示詞，先跑評測比較再決定 |
| P-6 | 低 | 回測與正式站的刻意差異：回測沒有本益比／財報／持股結構／重訊（3 面向無資料）、追高指標用完整歷史 | 已寫在 ratingCore.ts 與 wide.ts 報告；屬資料限制，非程式不一致 |
| P-7 | 低 | 今日建議／快報卡片沒有 👍👎 回饋，模型表現比較只來自 AI 問答 | 若要比較撰稿模型，卡片加同一個 AnswerFeedback（帶 model） |

## 7. 模組介面型別（摘要）

- `StockRatingResult`（stockRating.ts）：`{ symbol, market, name, price, rating: SiteRating, facets: Facet[], framework: PriceFramework|null, features?: RatingFeatures, regime?: MarketRegime|null, computedAt }`——所有入口拿到的評等物件。
- `SiteRating`（siteRating.ts）：`{ code: "buy"|"avoid"（"buy-on-pullback" 只在舊紀錄）, label, holdingCode, holdingLabel, reason, supportCount, againstCount, zone, noChase, exit, chaseHits, riskNote, pullbackAdd?, marketNote?, upgradeCondition? }`。
- `RatingCoreInput／RatingCoreResult`（ratingCore.ts）：正式站與回測共用的純函式介面。
- `HoldingRatingEntry`（holdingRating.ts）：`{ name, symbol, text, rating, held }`。
- `ActionBriefPick`（actionPicks.ts）：`{ symbol, name, label, code, holdingLabel, reason, plan?, aiView? }`——卡片顯示；AI 問答只取 symbol，評等行即時重讀。
- `RatingLogEntry`（ratingLog.ts）：`{ at, day, session, symbol, name, market, price, code, label, holdingLabel, reason, facets, zone, noChase, exit, chaseHits, source, feat?, rg?, ai? }`。
- `EvalRecord`（learning/types.ts）：`{ at, day, sym, name, code, price, rg, bases, f?, sk, o: {"1"|"5"|"20": HorizonOutcome}, ai? }`，由 `ratingLogToEval()` 對應；check-rating-log.py 讀 RatingLogEntry 的 `at／day／symbol／market／price／code／chaseHits`。
- `TradingStance`（tradingStance.ts）：`{ phase, briefMode, briefTitle, nextOpenLabel, stanceLine }`。

## 8. 改動檢查清單

1. 改評等規則／門檻／價位框架：改 siteRating.ts／priceLevels.ts／ratingCore.ts → `stock-rating` key 升版 → 跑 `npm test`（整合測試）→ 用 scripts/backtest 擴大樣本＋樣本外比較 → 更新 CLAUDE.md 評等基準。
2. 改評等物件欄位：同步 RatingLogEntry（buildRatingLogEntry）、ratingLogToEval、check-rating-log.py、/scoreboard、整合測試的「舊紀錄相容」案例。
3. 改時段：只改 marketStatus.ts／pollingSchedule.ts／tradingStance.ts，整合測試的一週掃描會抓不一致。
4. 新增題型或改路由：只改 questionType.ts `classifyQuestion()`（加測試 questionType.test.ts），ask.ts 只讀它的結果，不要再在 ask.ts 加零散的意圖正則；改完跑 `npx tsx scripts/eval/run.ts --tag open` 與既有整套比較。

5. 新增 AI 入口：用 `callAiProviders`（自動繁中正規化＋模型標示＋Gemini 配額）；回答有價位就套 `guardAnswerNumbers`；有個股結論就讀 `getStockRating`＋`describeSiteRating`，不可自己判斷買賣；把入口加進第 4、5 節矩陣與 consistency.ts。

## 模擬倉／策略庫／參考指標（2026-10-08）

- 參考指標計算一律呼叫 `lib/indicators.ts`（RSI 券商 Wilder、KD 券商遞迴、MACD 12/26/9）與 `getStockRating()`（本站綜合評等），不另外重算；改這些函式時，策略的判斷會跟著變，要一併確認 `src/__tests__/strategyEngine.test.ts`。
- 手續費／證交稅沿用 `lib/simPortfolio/rules.ts` 的 `buyFee`／`sellFee`（與 AI 模擬組合同一份）。
- 日K來源與全站相同（`getChart`），已結束月份經 `lib/data/closedMonthCache.ts` 長期快取。
- **模擬倉執行（2026-12-29）**：盤中時程唯一來源 `lib/strategy/simSlots.ts`（`planSimCheck()`：08:30 盤前觀察不成交、09:00～13:25 每 10 分鐘連續檢查、10:00／11:30／13:00 重點時點、2 分鐘內不重複決策、每日摘要 `mergeContinuousSummary()`）。所有會寫回模擬倉的入口（手動 run `runSimManual`、盤中 `simIntraday.ts`、收盤 `/api/cron/sims`、手動下單）都經 `runner.ts` 的 `withFreshSim()`＝`simLock.ts` 每倉一把鎖（kv `strategy-sim:lock:{id}`）＋鎖內 `getSimFresh()` 重讀。交易紀錄 SimTrades 新欄位 RunId／Slot／Void；`listSimHistories()` 把 Void 有值的放 `voidedTrades`，`trades` 只含有效交易，所有統計自動排除。盤中多倉共用 `sharedIntradayCache()`（2.5 分鐘）。依指標排名來源的備援在 `screen.ts` 的 `rankByMetric()`（上一次成功排名→昨收量能排名）。即時估值 `simLive.ts`（`valueSim`＋`benchBase`，不寫回）。

- **小奧加權評分 × 本站評等雙榜（2026-12-29）**：`lib/dualBoard/`。`core.ts` 純邏輯（股票池合併 `mergePool()`、權重版本 `museVersionOf()`、雙榜 `museBoard()`／`systemBoard()`、分歧 `divergence()`、分批 `processBatch()`、1／5／20 日計分 `scoreBoards()`、時段 `dualBoardPhase()`）；`job.ts` 的 `runDualBoardDue()` 由 GitHub Actions 呼叫（scripts/jobs/heavy.ts 每 30 分鐘、market-loop.ts 每 5 分鐘；12/29 起）：交易日 16:50 建股票池（成交值前 60∪`getUncappedActionList()`∪小奧模擬倉 `runSources()`（並行 3、每倉 15 秒）∪九倉持股，`fetchExtraSources()`；逾時的來源記 `missing`，之後排程 `refillPool()` 用純函式 `addToPool()` 補進、最多 `DUAL_BOARD_REFILL_MAX` 次，2026-12-31 BP81a6）並凍結小奧策略當日快照，之後每次 20 檔——小奧分數＝策略引擎 `evaluateStrategy()`（日K與其他資料用 runner 的 `DataCache`／`loadContextExtras`，跟模擬倉同一套），系統分數＝`getStockRating()`（唯一評等來源，只整理欄位不重算）；盤中不跑、沒算完延續到隔天 08:00。`store.ts`：kv `dualboard:day:v1:{日期}`（完整紀錄，180 天）、`dualboard:sums:v1`（hash，計分摘要永久保留）、`dualboard:latest:v1`、鎖 `dualboard:lock:v1`。`report.ts` 是 API 與頁面共用的組裝。系統評等版本＝`STOCK_RATING_CACHE_VERSION`（stockRating.ts），升版時雙榜計分自動分開統計。

## AI 代理 API（Muse 等；2026-12-22）

- **身分**：`swk_` API 金鑰（`lib/auth/apiKeys.ts`）由 `proxy.ts` 驗證後，把請求的 cookie 換成該帳號的登入憑證——所有既有 API 照舊用 `sessionFrom()`，不各自支援金鑰。權限＝帳號當下權限＋金鑰範圍（rw／read）；禁止路徑 `KEY_BLOCKED_PREFIXES`。
- **API 目錄唯一來源**：`lib/agentApi/catalog.ts`（`/api/agent`、`/help/api`、`docs/API使用說明.md` 共用；權限一律用 `routeAccess()` 算）。新增／修改 API 時改這裡並跑 `npx tsx scripts/gen-docs.ts`。提示詞 `lib/agentApi/prompts.ts`、手寫說明 `lib/agentApi/apiGuide.ts`。
- **問題回報看板**：Feedback 表 rating＝agent（`feedbackStore.ts` 的 `agentIssueAction`／`listAgentIssues`），所以 `check-feedback.py`、`/admin` 都看得到；指派任務 `scripts/agent-task.py`。
- **新聞**：`AgentNews` 表（`lib/agentApi/newsStore.ts`），寫入時用 `getQuotesBatch()` 取當下報價，比對規則唯一來源 `lib/agentApi/newsCheck.ts`。**尚未接進 AI 問答／評等**——接之前要跑跨模型評測與回測。

## 市場儀表板與個股儀表（2026-12-24）

- 唯一入口：`getMarketDashboard()`（`src/lib/indicators/market.ts`，key `indicators:market:v1`，5 分鐘；大盤指數每次即時組）、`getStockGauges()`（`src/lib/indicators/stock.ts`，key `indicators:stock:v1:{market}:{symbol}`，10 分鐘）。API：`/api/indicators/market`、`/api/indicators/stock/{symbol}`；型別 `src/lib/indicators/types.ts`，刻度與換算全部在 `score.ts`。
- 沿用的唯一來源：融資／融券使用率＝`chipsRatios.ts` 的 `utilizationPercent()`（個股與全市場加總 `aggregateMarginTotals()` 同一公式）；大戶／散戶（50 張以下）／籌碼集中度（400 張以上）＝`majorHolders.ts` 同一份集保 CSV（hot key `major-holders:TW:v2`）；法人＝`getTwChipsHistory()`、`getMarketHistory()`；加權日K＝`getTaiexDailyCloses()`、`getChart("^TWII")`；推薦度＝`getStockRating()`（只換算分數，不重算評等）；寬度組成只讀新鮮的技術篩選快照 `peekTechnicalScreen()`（不觸發重算）。
- 新增上游（皆免費免金鑰）：`taifexOpenData.ts`（期交所 OpenAPI 三大法人期貨、每日行情、P/C 比＋官網近 12 個月 P/C）、`marketBreadth.ts`（證交所 MI_INDEX 漲跌家數）。
- 目前不進 AI 參考資料（改 AI 流程要先跑跨模型評測）。

## 全球市場、判斷說明、策略歷史回測、連結帳號（2026-12-25）

- **加權日 K 補缺**：`src/lib/data/taiexOfficial.ts`（證交所 MI_5MINS_HIST），只在 `fetchUsCandles("^TWII")` 一處補，所以大盤條件、市況、儀表板、全球市場都一致。改這裡要一起升 `learning:taiex:6m`（v2）、`mkthist:yahoo`（v2）、`global:fundflow`（v2）。
- **全球市場**：`src/lib/global/`；標的清單 `assets.ts`，漲跌期間 `calc.ts`／`markets.ts`（期貨用同一張合約），資金流向 `fundFlow.ts` 用 `weakMarketPauseText()`，跟今日建議同一個大盤條件。
- **為什麼這樣判斷**：`explainData.ts` 取 `getStockRating()` 的結果，`explain.ts` 只重新排版，不另外判斷；面向來源名稱唯一表 `facetSources.ts`（AI 問答的依據也用它）。
- **策略歷史回測**：`src/lib/strategy/historyTest.ts` 用 `backtest.ts` 同一個引擎；固定 20 檔大型股、3 年、最近 1 年當樣本外，依條件雜湊存 60 天。`strategyTrack.ts` 讀這份結果，未跑的標「未驗證」。
- **連結帳號**：權限唯一判斷 `src/lib/auth/accountLinks.ts` 的 `resolveLinkedOwner()`，經 `src/lib/strategy/http.ts` 套用在 `?account=`；比較頁 `accountCompare.ts`，持股判斷沿用本站評等。
- 以上都沒有接進 AI 參考資料（接之前要跑跨模型評測）。

- **排程工作在哪裡跑（2026-12-29，省 Vercel Active CPU）**：唯一開關 `HEAVY_JOBS_ON_VERCEL`（lib/offload.ts，預設關＝不在 Vercel 跑）。排程工作清單唯一來源 `SCHEDULED_JOBS`（lib/cronJobs.ts：學習、推薦紀錄、雙榜、智能清單、伺服器警示、盤中型模擬倉、連動預測、AI 模擬組合三派）＋收盤型模擬倉 `runClosingSims()`（lib/strategy/simClose.ts）由 `.github/workflows/market-jobs.yml`→`scripts/jobs/market-loop.ts` 跑（班內每 5 分鐘一輪）；策略自動歷年回測 `runMissingHistory()`（結果改存 Turso `strategy-history:v2:*`，不再放 Runtime Cache）由 `heavy-jobs.yml`→`scripts/jobs/heavy.ts` 每 30 分鐘補跑。Vercel 的 warm-cache 只剩快取預熱；`/api/cron/sims` 與策略 API 的 after() 補跑在開關關閉時不計算。GitHub 需要 Secrets：TURSO_DATABASE_URL、TURSO_AUTH_TOKEN（AI／FRED 金鑰可選）。
