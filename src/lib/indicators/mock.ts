/**
 * 儀表板假資料：只給畫面元件開發與元件測試用，正式頁面不可引用（真資料走 getMarketDashboard／getStockGauges）。
 */
import type { Gauge, MarketDashboard, StockGauges } from "./types";

const g = (p: Partial<Gauge> & Pick<Gauge, "key" | "label">): Gauge => ({
  score: 50,
  level: "中性",
  summary: "（假資料）",
  asOf: "2026-12-23",
  frequency: "每日",
  source: "假資料",
  ...p,
});

export const MOCK_MARKET_DASHBOARD: MarketDashboard = {
  market: "TW",
  generatedAt: "2026-12-24T01:30:00.000Z",
  mascot: { mood: "happy", line: "（假資料）大盤偏多、散戶還沒太瘋，雷達看起來心情不錯！" },
  gauges: [
    g({
      key: "fear",
      label: "恐懼指數",
      score: 68,
      level: "偏高",
      summary: "市場偏貪婪，追高要留意。",
      components: [
        { label: "Put/Call 比", score: 72, text: "Put/Call 112%" },
        { label: "台指 VIX", score: 64, text: "VIX 17.2" },
        { label: "漲跌家數", score: null, text: "資料暫缺" },
      ],
    }),
    g({ key: "retail", label: "散戶指數", score: 41, level: "偏低", summary: "小台散戶淨空單，反向偏多。", raw: { value: -12.3, unit: "%", text: "-12.3%" } }),
    g({ key: "mainForce", label: "主力動向", score: 82, level: "極高", summary: "法人與大戶近 5 日偏買。", raw: { value: 312.5, unit: "億", text: "+312.5 億" }, change: { value: 40.2, text: "+40.2 億" } }),
    g({ key: "marginUse", label: "融資使用率", score: 35, level: "偏低", summary: "融資水位不高，籌碼乾淨。", raw: { value: 13.44, unit: "%", text: "13.44%" }, change: { value: 0.12, text: "+0.12 個百分點" } }),
    g({ key: "shortUse", label: "融券使用率", score: null, level: null, summary: "資料暫缺。", asOf: null }),
    g({ key: "index", label: "大盤指數", score: 77, level: "偏高", frequency: "即時", asOf: "2026-12-24 09:30", summary: "加權指數位於近一年高檔區。", raw: { value: 37927.16, unit: "點", text: "37,927.16" }, change: { value: -123.4, text: "-123.40（-0.32%）" } }),
  ],
};

export const MOCK_STOCK_GAUGES: StockGauges = {
  symbol: "2330",
  name: "台積電",
  market: "TW",
  generatedAt: "2026-12-24T01:30:00.000Z",
  mascot: { mood: "excited", line: "（假資料）主力買超又強過大盤，雷達嗶嗶叫！" },
  gauges: [
    g({ key: "retail", label: "散戶指數", score: 22, level: "偏低", frequency: "每週", summary: "散戶持股比例下降。" }),
    g({ key: "mainForce", label: "主力動向", score: 88, level: "極高", summary: "外資連 5 日買超。" }),
    g({ key: "marginUse", label: "融資使用率", score: 18, level: "極低", summary: "融資使用率低。", raw: { value: 0.52, unit: "%", text: "0.52%" } }),
    g({ key: "relStrength", label: "比較指數", score: 64, level: "偏高", summary: "近 20 日強於大盤 3.1%。" }),
    g({ key: "recommend", label: "推薦度", score: 75, level: "偏高", summary: "本站評等：建議買進。" }),
  ],
};
