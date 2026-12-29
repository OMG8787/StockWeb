import { describe, expect, it } from "vitest";
import type { SimPortfolioView } from "@/lib/simPortfolio/view";
import { buildDailyBoard, dailyBoardText, mergePositions, type BoardInput } from "./build";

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
    expect(text).toContain("現價抓不到，以成本估");
    expect(text).not.toContain("1,234");
    expect(text).not.toContain("1,111");
    expect(text).toContain("■ 小奧的模擬倉\n今日買賣");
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

  it("名單未產生與大盤閘門暫停", () => {
    expect(dailyBoardText(buildDailyBoard(input({ action: null })))).toContain("■ 今日建議\n名單尚未產生");
    const paused = { ...action!, picks: [], ratings: [], marketPause: "大盤轉弱：本站暫停新的建議買進" };
    const text = dailyBoardText(buildDailyBoard(input({ action: paused })));
    expect(text).toContain("■ 今日建議\n大盤轉弱：本站暫停新的建議買進");
    expect(text).not.toContain("目前沒有建議買進的股票");
  });

  it("純文字沒有 markdown 表格或標記；讀取失敗寫一句", () => {
    const text = dailyBoardText(buildDailyBoard(input({ sim: null })));
    expect(text).not.toMatch(/^\s*\||\*\*|^#|---/m);
    expect(text).toContain("■ 小奧的模擬倉\n資料讀取失敗");
  });
});
