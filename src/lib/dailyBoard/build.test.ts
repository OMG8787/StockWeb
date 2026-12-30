import { describe, expect, it } from "vitest";
import type { SimPortfolioView } from "@/lib/simPortfolio/view";
import { BOARD_EVENT_MIN_IMPORTANCE, buildDailyBoard, dailyBoardText, mergePositions, type BoardInput } from "./build";
import type { NewsView } from "@/lib/agentApi/newsStore";

const view = (over: Partial<SimPortfolioView> = {}) =>
  ({
    enabled: true,
    started: true,
    perf: { dayReturnPct: 0.52 },
    trades: [
      { day: "2026-12-29", side: "buy", symbol: "2330", name: "台積電", shares: 100, price: 1050, status: "filled" },
      { day: "2026-12-29", side: "buy", symbol: "9999", name: "漲停股", shares: 1, price: 1, status: "rejected" },
      { day: "2026-12-28", side: "sell", symbol: "2317", name: "鴻海", shares: 10, price: 200 },
    ],
    holdings: [{ symbol: "2330", name: "台積電", shares: 100, avgCost: 1050, price: 1060, pnlPct: 0.36 }],
    ...over,
  }) as unknown as SimPortfolioView;

const rating = { code: "buy", label: "建議買進（現價 1060 可分批買）", supportCount: 4, againstCount: 0, zone: { low: 1030, high: 1050 }, exit: 990, pullbackAdd: null, chaseHits: [] };
const action = {
  title: "今日建議",
  mode: "today",
  listAt: "2026-12-29T02:00:00Z",
  marketPause: null,
  picks: [{ symbol: "2330", name: "台積電", label: rating.label }],
  ratings: [{ symbol: "2330", name: "台積電", price: 1060, rating }],
} as unknown as BoardInput["action"];

const pos = (symbol: string, shares: number, avgCost: number) => ({ symbol, name: "聯發科", market: "TW" as const, shares, avgCost, buyDay: "2026-12-01" });
const trade = (over: object) => ({ day: "2026-12-29", side: "buy" as const, symbol: "2454", name: "聯發科", shares: 50, price: 1400, ...over });

const input = (over: Partial<BoardInput> = {}): BoardInput => ({
  now: new Date("2026-12-29T02:30:00Z"), // 台北 10:30
  ai: [
    { profile: "aggressive", view: view() },
    { profile: "conservative", view: view({ started: false }) },
    { profile: "muse", view: view({ started: false }) },
  ],
  action,
  pickPrices: new Map([["2330", 1060]]),
  sim: {
    positions: [pos("2454", 100, 1300), pos("2454", 300, 1400), pos("2303", 1000, 50)],
    trades: [trade({}), trade({ price: 1234, void: "dup:x" }), trade({ day: "2026-12-28", price: 1111 })],
    prices: new Map([["TW:2454", 1450]]),
    priceAt: new Map([["TW:2454", "2026-12-29T02:29:58.000Z"]]),
  },
  ...over,
});

describe("每日布告欄清單", () => {
  it("三派標題，Muse 路線寫 AI提議；未起跑寫說明", () => {
    const text = dailyBoardText(buildDailyBoard(input()));
    expect(text).toContain("■ AI模擬組合｜積極派\n今日報酬 +0.52%\n今日買賣\n・買 台積電(2330) 100股 @1,050\n目前持股 1 檔");
    expect(text).toContain("■ AI模擬組合｜保守派\n尚未起跑");
    expect(text).toContain("■ AI模擬組合｜AI提議\n目前沒有提案");
    expect(text).not.toContain("Muse");
    expect(text).not.toContain("漲停股");
    expect(text).not.toContain("鴻海");
  });

  it("模擬倉合併加權均價、排除作廢與非今天、不寫倉名、抓不到現價以成本估", () => {
    expect(mergePositions(input().sim!.positions)[0]).toMatchObject({ shares: 400, avgCost: 1375 });
    const b = buildDailyBoard(input());
    expect(b.sim.trades).toHaveLength(1);
    const text = dailyBoardText(b);
    expect(text).toContain("・聯發科(2454) 400股\n　均 1,375｜現 1,450｜+5.45%");
    expect(text).toContain("現價暫缺（即時與延遲報價都抓不到），以成本估");
    expect(text).toContain("目前持股 2 檔（現價 10:29）");
    expect(b.sim.holdings.find((h) => h.symbol === "2454")).toMatchObject({ priceAt: "10:29:58" });
    expect(b.sim.holdings.find((h) => h.symbol === "2303")).toMatchObject({ atCost: true });
    expect(b.sim.holdings.find((h) => h.symbol === "2303")?.priceAt).toBeUndefined();
    const late = buildDailyBoard(input({ sim: { ...input().sim!, prices: new Map([["TW:2454", 1450], ["TW:2303", 52]]), delayed: new Set(["TW:2303"]), priceAt: new Map([["TW:2303", "2026-12-29T02:10:00.000Z"]]) } }));
    expect(late.sim.holdings.find((h) => h.symbol === "2303")).toMatchObject({ price: 52, priceDelayed: true, priceAt: "10:10:00" });
    expect(dailyBoardText(late)).toContain("現 52（延遲報價 10:10）｜+4.00%");
    expect(dailyBoardText({ ...late, time: "13:05", snapshotTime: "13:01" })).toContain("截至 13:05｜盤中即時、數字會變（模擬倉即時，其他段為 13:01 排程快照）");
    expect(text).not.toContain("1,234");
    expect(text).not.toContain("1,111");
    expect(text).toContain("■ 今日九倉買賣\n今日買賣");
  });

  it("今日建議：評等、買點、現價、出場價", () => {
    expect(dailyBoardText(buildDailyBoard(input()))).toMatch(/・台積電\(2330\) 建議買進（把握.）\n　買點 1,030～1,050｜現 1,060｜出場 990/);
  });

  it("小奧寫入的段落接在模擬倉後、免責聲明前，標班次與台北更新時間；沒寫過就不出現（FBab8f87）", () => {
    expect(dailyBoardText(buildDailyBoard(input()))).not.toContain("小奧最新名單");
    const b = buildDailyBoard(input({ museNote: { text: "雙榜前五：A、B\n建議：觀望", slot: "08:30", updatedAt: "2026-12-29T00:31:00Z", by: "Austin" } }));
    expect(b.museNote?.slot).toBe("08:30");
    const text = dailyBoardText(b);
    expect(text).toContain("■ 小奧最新名單（08:30 班，更新 12/29 08:31）\n雙榜前五：A、B\n建議：觀望\n\n模擬交易與程式評等");
    expect(text.indexOf("■ 小奧的模擬倉")).toBeLessThan(text.indexOf("■ 小奧最新名單"));
  });
  it("盤中與收盤標示、台北日期時間", () => {
    expect(dailyBoardText(buildDailyBoard(input()))).toContain("【每日布告欄清單】12/29（二）\n截至 10:30｜盤中即時、數字會變");
    expect(dailyBoardText(buildDailyBoard(input({ now: new Date("2026-12-29T07:00:00Z") })))).toContain("截至 15:00｜收盤");
    expect(buildDailyBoard(input({ now: new Date("2027-01-02T03:00:00Z") })).phase).toBe("holiday");
  });

  it("持倉比例：九倉總淨值、現金與股票比重、各檔佔比（BP81a6）", () => {
    const base = input();
    const b = buildDailyBoard(input({ sim: { ...base.sim!, cash: 420_000 } }));
    // 2454 400股×1450＝580,000；2303 抓不到現價以成本 50×1000＝50,000；總淨值 1,050,000
    expect(b.sim).toMatchObject({ totalEquity: 1_050_000, cash: 420_000, cashPct: 40, stockPct: 60 });
    const text = dailyBoardText(b);
    expect(text).toContain("■ 持倉比例\n九倉總淨值 1,050,000｜現金 420,000（40%）｜股票 60%\n・聯發科(2454) 佔 55.2%\n・聯發科(2303) 佔 4.8%（以成本估）");
    // 段落順序固定
    expect(text).toContain("【今日建議｜名單 12/29 10:00】"); // listAt 2026-12-29T02:00:00Z 轉台北
    const order = ["■ 持倉比例", "■ 持股名稱、均價", "■ AI推薦", "■ 買賣建議整理", "■ 今日九倉買賣", "■ 風險提醒"].map((h) => text.indexOf(h));
    expect(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1]))).toBe(true);
  });

  it("AI推薦：雙榜前 10 並列小奧分數與本站評等，分歧與待確認分開寫", () => {
    const dual = {
      date: "2026-12-29",
      complete: true,
      top: [
        { symbol: "2330", name: "台積電", museScore: 88, museBuy: true, system: "建議買進", systemStatus: null },
        { symbol: "2379", name: "瑞昱", museScore: 80, museBuy: true, system: "觀望", systemStatus: "防翻牌待確認" },
      ],
      museOnly: ["聯電(2303)"],
      systemOnly: [],
      pendingConfirm: ["瑞昱(2379)"],
    };
    const text = dailyBoardText(buildDailyBoard(input({ dual })));
    expect(text).toContain("■ AI推薦（雙榜 12/29，小奧分數＋本站評等）\n・台積電(2330) 小奧 88（買）｜本站 建議買進\n・瑞昱(2379) 小奧 80（買）｜本站 觀望（防翻牌待確認）");
    expect(text).toContain("分歧重點：小奧買、本站不買：聯電(2303)；本站待確認（已達門檻，不算分歧）：瑞昱(2379)");
  });

  it("名單未產生與大盤閘門暫停", () => {
    expect(dailyBoardText(buildDailyBoard(input({ action: null })))).toContain("【今日建議】\n名單尚未產生");
    const paused = { ...action!, picks: [], ratings: [], marketPause: "大盤轉弱：本站暫停新的建議買進" };
    const text = dailyBoardText(buildDailyBoard(input({ action: paused })));
    expect(text).toMatch(/【今日建議[^】]*】\n大盤轉弱：本站暫停新的建議買進/);
    expect(text).not.toContain("目前沒有建議買進的股票");
  });

  it("純文字沒有 markdown 表格或標記；讀取失敗寫一句", () => {
    const text = dailyBoardText(buildDailyBoard(input({ sim: null })));
    expect(text).not.toMatch(/^\s*\||\*\*|^#/m);
    // 段落分隔只用單獨一行 ---（BP81a6 指定），不能出現在其他文字裡
    expect(text.split("\n").filter((l) => l.includes("---")).every((l) => l === "---")).toBe(true);
    expect(text).toContain("■ 持倉比例\n資料讀取失敗");
    expect(text).toContain("■ 今日九倉買賣\n資料讀取失敗");
  });

  describe("需要注意＋今日大事件", () => {
    const news = (over: Partial<NewsView>): NewsView =>
      ({ title: "新聞", url: "https://x", source: "媒體", publishedAt: "", summary: "", symbols: [], sentiment: "neutral", importance: 3, tags: [], channel: "news", id: "N1", at: "2026-12-29 09:00", account: "m", name: "m", check: null, corroboration: null, ...over }) as NewsView;

    it("清單上的處置／注意股與利空、背離新聞列進需要注意，並寫出在哪些清單", () => {
      const b = buildDailyBoard(
        input({
          riskFlags: new Map([
            ["2330", { symbol: "2330", disposal: { startDate: "2026-12-30", endDate: "2027-01-12", measuresText: "", round: 1, upcoming: true } }],
            ["2454", { symbol: "2454", attention: { date: "2026-12-29", reason: "最近六個營業日累積週轉率過高" } }],
            ["1101", { symbol: "1101", attention: { date: "2026-12-29", reason: "不在清單上" } }],
          ]),
          news: [
            news({ title: "聯發科利空", symbols: ["2454"], sentiment: "negative" }),
            news({ title: "台積電大漲但消息利空", symbols: ["2330"], sentiment: "negative", check: { checkedAt: "", flags: [], verdict: "背離", symbols: [{ symbol: "2330", verdict: "背離", reason: "方向相反" }] } as unknown as NewsView["check"] }),
            news({ title: "昨天的利空", symbols: ["2454"], sentiment: "negative", at: "2026-12-28 20:00" }),
          ],
        }),
      );
      expect(b.alerts.map((a) => `${a.kind}:${a.symbol}`)).toEqual(["處置:2330", "注意:2454", "利空新聞:2454", "消息背離:2330"]);
      expect(b.alerts[0].where).toEqual(["積極派", "今日建議"]);
      expect(b.alerts[1].where).toEqual(["小奧模擬倉"]);
      const text = dailyBoardText(b);
      expect(text).toContain("■ 風險提醒\n需要注意\n・【處置】台積電(2330)（積極派、今日建議）\n　即將處置 2026-12-30～2027-01-12");
      expect(text).not.toContain("昨天的利空");
      expect(text.indexOf("■ 需要注意")).toBeLessThan(text.indexOf("■ AI模擬組合"));
    });

    it("大事件只列今天、重要性門檻以上、不含社群，重要性高的在前", () => {
      const b = buildDailyBoard(
        input({
          news: [
            news({ title: "低重要", importance: BOARD_EVENT_MIN_IMPORTANCE - 1 }),
            news({ title: "次重要", importance: 4, at: "2026-12-29 10:00", sentiment: "positive" }),
            news({ title: "最重要", importance: 5, at: "2026-12-29 08:00", symbols: ["2330"] }),
            news({ title: "社群", importance: 5, channel: "social" as NewsView["channel"] }),
          ],
        }),
      );
      expect(b.events.map((e) => e.title)).toEqual(["最重要", "次重要"]);
      expect(dailyBoardText(b)).toContain("今日大事件\n・最重要（中性｜2330）\n・次重要（利多）");
    });

    it("沒資料時寫說明；處置資料抓不到要標示", () => {
      const text = dailyBoardText(buildDailyBoard(input({ riskFlags: null, news: [] })));
      expect(text).toContain("■ 風險提醒\n需要注意\n處置／注意股資料暫時抓不到\n清單上的股票目前沒有處置、注意或利空消息");
      expect(text).toContain(`今天還沒有重要性 ${BOARD_EVENT_MIN_IMPORTANCE} 以上的新聞`);
    });
  });
});

describe("AI 模擬組合空手原因（BP81a6）", () => {
  it("積極派：今日建議暫停→沒有候選；保守派：列大盤規則與候選被擋原因", async () => {
    const { idleReasonOf } = await import("./build");
    const view = { enabled: true, started: true, startDay: "2026-12-29", holdings: [], trades: [], pending: [] } as never;
    expect(idleReasonOf("aggressive", view, "大盤轉弱：跌破 60 日均線")).toBe("目前空手（2026-12-29 起跑）：候選來自今日建議，今日建議因大盤跌破 60 日線暫停，所以沒有可買的候選");
    const cons = {
      ...(view as object),
      lastDecision: { notes: ["急跌避險中：持股壓在 3 檔內"], candidates: [{ symbol: "3029", name: "零壹", why: "只買把握程度高的" }, { symbol: "3005", name: "神基", why: "只買把握程度高的" }] },
    } as never;
    expect(idleReasonOf("conservative", cons, "x")).toBe("目前空手（2026-12-29 起跑）：急跌避險中：持股壓在 3 檔內；候選 2 檔都沒買：只買把握程度高的");
  });

  it("買賣建議整理：大盤、暫停時原本符合名單、不建議追與理由、留意、撰寫模型（BP81a6）", () => {
    const nc = { symbol: "3051", name: "力特", changePercent: 9.8, supportCount: 1, weakFacets: ["籌碼面", "財報面"] };
    const paused = {
      ...action!,
      picks: [],
      marketPause: "大盤轉弱：加權指數跌破 60 日均線，暫停新的建議買進（原本 11 檔符合）",
      indexSummary: "大盤：加權指數 -0.55%、櫃買指數 -0.8%。",
      uncapped: ["2330", "2454", "2303", "2317", "3711", "2382"].map((symbol) => ({ symbol, name: `股${symbol}` })),
      notChase: nc,
      gainersAvailable: true,
      aiText: { generatedAt: "2026-12-29T05:01:00Z", model: "Gemini 3.5 Flash", fellBackToLite: false, market: null, watch: "12/29 鉅亨網報導美股科技股回檔，留意權值股賣壓", notChase: "力特漲停但籌碼沒跟上，追高風險大", notChaseSymbol: "3051" },
    } as unknown as BoardInput["action"];
    const b = buildDailyBoard(input({ action: paused }));
    expect(b.recommend.wouldPick).toHaveLength(5);
    const text = dailyBoardText(b);
    expect(text).toContain("大盤：加權指數 -0.55%、櫃買指數 -0.8%。\n大盤轉弱：");
    expect(text).toContain("原本符合的前 5 檔（暫停未列，照常計分對照）：股2330(2330)、股2454(2454)、股2303(2303)、股2317(2317)、股3711(3711)");
    expect(text).toContain("先不要買／不建議追：力特(3051) 今日 +9.8%，但面向支持數只有 1，漲停但籌碼沒跟上，追高風險大");
    expect(text).toContain("留意：12/29 鉅亨網報導美股科技股回檔");
    expect(text).toContain("結論由程式規則算；文字解說 12/29 13:01 由 Gemini 3.5 Flash 撰寫");
    // AI 句子是別檔寫的就不接，只用程式理由
    const other = buildDailyBoard(input({ action: { ...paused!, aiText: { ...paused!.aiText!, notChaseSymbol: "2603" } } }));
    expect(other.recommend.notChase).toBe("力特(3051) 今日 +9.8%，但面向支持數只有 1（籌碼面、財報面沒跟上）");
    // 沒有 AI 解說
    expect(dailyBoardText(buildDailyBoard(input({ action: { ...paused!, aiText: null } })))).toContain("結論由程式規則算；AI 文字解說尚未產生");
    // 沒暫停就沒有原本符合名單
    expect(buildDailyBoard(input()).recommend.wouldPick).toEqual([]);
  });

  it("預測重點：最新一批、近期計分、雙方方向正確率；讀不到寫說明；沒傳就不出這段", () => {
    const row = (over: object) => ({
      id: "x", source: "muse", kind: "stock", date: "2026-12-29", createdAt: "", target: "2330", targetName: "台積電", expect: "up", horizon: 5, baseDate: "2026-12-29",
      expectedMove: 3, basis: "", hitRate: null, baseRate: null, sampleSize: null, score: null, ...over,
    });
    const rows = [
      row({}),
      row({ id: "y", source: "system", kind: "linkage", target: "^SOX", targetName: "費城半導體", expect: "down", horizon: 2, expectedMove: null }),
      row({ id: "z", date: "2026-12-20", score: { id: "z", scoredAt: "", endDate: "2026-12-27", actual: 2.5, directionCorrect: true, hit: true, error: null, systemCorrect: false } }),
      row({ id: "old", date: "2026-12-01" }),
    ] as never;
    const b = buildDailyBoard(input({ predictions: rows }));
    expect(b.predictions).toMatchObject({ latestDate: "2026-12-29" });
    expect(b.predictions!.latest).toHaveLength(2);
    const text = dailyBoardText(b);
    expect(text).toContain("■ 預測重點\n最新預測（12/29 寫入，不可修改，到期計分）\n・小奧｜個股 台積電(2330) 5 個交易日內上漲 +3%\n・系統｜跨指數連動 費城半導體 2 個交易日內下跌");
    expect(text).toContain("近 7 天到期計分\n・小奧｜個股 台積電(2330) 5 個交易日內上漲 +3%：方向正確（實際 +2.50，2026-12-27 收盤）");
    expect(text).toContain("近 30 天方向正確率：系統 尚無計分（已計分 0 筆，樣本少）｜小奧 100%（已計分 1 筆，樣本少）");
    expect(text).toContain("個股預測對照本站評等：小奧對 1／本站評等對 0（共 1 題，樣本少）");
    expect(text.indexOf("■ 今日九倉買賣")).toBeLessThan(text.indexOf("■ 預測重點"));
    expect(text.indexOf("■ 預測重點")).toBeLessThan(text.indexOf("■ 風險提醒"));
    expect(dailyBoardText(buildDailyBoard(input({ predictions: null })))).toContain("■ 預測重點\n預測帳本暫時讀不到");
    expect(dailyBoardText(buildDailyBoard(input()))).not.toContain("■ 預測重點");
  });

  it("AI推薦段列出雙榜股票池組成與未納入來源", () => {
    const dual = { date: "2026-12-29", complete: true, top: [], museOnly: [], systemOnly: [], pendingConfirm: [], pool: { total: 60, bySource: { 成交值前60: 60, "小奧模擬倉：小奧趨勢倉": 0 }, missing: ["今日建議（名單逾時）"] } };
    const text = dailyBoardText(buildDailyBoard(input({ dual })));
    expect(text).toContain("股票池 60 檔（成交值前60 60、小奧趨勢倉 0；同一檔可能來自多個來源）\n未納入：今日建議（名單逾時）");
  });
});
