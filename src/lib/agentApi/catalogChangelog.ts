/** API 目錄的更新紀錄（純資料，2026-12-31 從 catalog.ts 拆出：每次改 API 都會往最前面加一筆，會一直長）。 */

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
