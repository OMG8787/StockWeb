import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findSectionHelp, normalizeTitle, SECTION_HELP } from "./sectionHelp";

/**
 * 標題文字完全由變數決定的地方：列出來源與理由；covers 是實際會出現、且必須有說明的標題。
 * key 是「檔案路徑::標題裡的原始 JSX」。
 */
const EXEMPT: Record<string, { reason: string; covers?: string[] }> = {
  "app/help/api/page.tsx::{s.title}": { reason: "API 文件章節名，內容本身就是說明" },
  "app/help/api/ApiSearch.tsx::{g}": { reason: "API 分組名，下面即是清單" },
  "components/help/ManualView.tsx::{g}": { reason: "操作手冊分組名，內容本身就是說明" },
  "app/calendar/CalendarClient.tsx::{dayHeading(date, data.today)}": { reason: "日期" },
  "components/ActionListLog.tsx::{d.day}": { reason: "日期" },
  "app/sim/[id]/SimDetailClient.tsx::{sim.name}": { reason: "使用者自訂的模擬倉名稱" },
  "app/stock/[symbol]/page.tsx::{quote.name}": { reason: "股票名稱" },
  'app/sim/accounts/AccountsCompareClient.tsx::{a.account}<span className="ml-2 text-xs font-normal text-(--text-muted)">{a.self ? "自己" : a.canOperate ? "已開放你代操作" : "只能查看"}</span>': { reason: "帳號名稱" },
  'app/stock/[symbol]/page.tsx::{resolvedSymbol}（{resolvedMarket === "TW" ? "台股" : "美股"}）目前無法取得即時資料': { reason: "錯誤訊息" },
  'components/market/SectorRrgPanel.tsx::{RRG_QUADRANT_LABEL[q]}（{grouped[q].length}）<span className="ml-1 text-xs font-normal text-(--text-secondary)">{QUADRANT_STYLE[q].hint}</span>': { reason: "四象限分組", covers: ["領先（1）", "轉弱（1）", "落後（1）", "改善（1）"] },
  "app/login/LoginForm.tsx::{title}": { reason: "登入表單標題（登入／註冊等一般用語），只有首次建帳號需要說明", covers: ["建立第一個管理員帳號"] },
  "app/highlights/page.tsx::{title}": { reason: "Board 的 title 屬性（另由屬性檢查涵蓋）" },
  "components/global/shared.tsx::{title}": { reason: "Panel 的 title 屬性", covers: ["各國股市漲跌排行", "原物料與加密貨幣漲跌排行", "匯率、債券與恐慌指數漲跌排行", "通膨", "央行利率", "公債", "就業", "經濟成長"] },
  "components/global/GlobalHomeSections.tsx::{title}": { reason: "Grid 的 title 屬性" },
  "components/gauges/MarketDashboardSection.tsx::{title}": { reason: "資料暫缺時的儀表板標題", covers: ["台股市場儀表板", "個股儀表"] },
  'components/gauges/GaugeCard.tsx::<spanaria-hiddenclassName="h-2.5 w-2.5 shrink-0 rounded-full"style={{ backgroundColor: seg >= 0 ? GAUGE_SEGMENT_COLORS[seg] : "var(--gridline)" }}/><span>{gauge.label}</span>': { reason: "儀表名稱", covers: ["恐懼指數", "散戶指數", "主力動向", "融資使用率", "券資比", "大盤指數", "融券使用率", "比較指數", "推薦度"] },
  "components/ExplainCard.tsx::{title}": { reason: "Block 的 title", covers: ["結論", "各面向（支持 1、不支持 0）", "反方理由", "買點、出場與改判條件", "同樣的結論過去準不準"] },
  "components/WatchlistTable.tsx::{title}": { reason: "清單分組名", covers: ["持有中（1）", "僅關注（未持有）（1）"] },
  'components/market/InstiRankPanel.tsx::{rank?.investorLabel ?? ""}{title}': { reason: "法人別＋買超／賣超榜", covers: ["三大法人買超前 20", "外資賣超前 20", "投信買超前 20", "自營商賣超前 20", "買超前 20"] },
  "components/ActionBriefCard.tsx::🎯 {title}": { reason: "快報標題依時段而定", covers: ["今日建議", "明日操作建議", "下個交易日操作建議"] },
  "components/ActionBriefHeading.tsx::{stance.briefTitle}": { reason: "依時段而定", covers: ["今日建議", "明日操作建議", "下個交易日操作建議"] },
  'app/indicators/IndicatorsClient.tsx::{draft.id ? "編輯" : "新增"}參考指標：{draftType.label}': { reason: "新增或編輯", covers: ["新增參考指標：RSI", "編輯參考指標：RSI"] },
  'components/strategy/SimForm.tsx::{sim ? "編輯模擬倉" : "建立模擬倉"}': { reason: "新增或編輯", covers: ["編輯模擬倉", "建立模擬倉"] },
  "app/scoreboard/dual/page.tsx::{title}": { reason: "雙榜表格的 title 屬性", covers: ["小奧評分榜", "本站評等榜"] },
  "app/scoreboard/dual/page.tsx::{title}（{rows.length}）": { reason: "分歧清單的 title 屬性＋檔數", covers: ["小奧買、本站不買（3）", "本站買、小奧不買（2）"] },
};

const SRC = path.resolve(__dirname, "..");
const files = (dir: string): string[] =>
  readdirSync(path.join(SRC, dir), { withFileTypes: true }).flatMap((d) => {
    const p = `${dir}/${d.name}`;
    if (d.isDirectory()) return d.name === "admin" ? [] : files(p);
    return p.endsWith(".tsx") && !p.endsWith(".test.tsx") ? [p] : [];
  });

/** 拿掉 JSX 運算式（含巢狀大括號）與子標籤，留下靜態文字 */
function staticText(jsx: string, stopAtExpr: boolean): string {
  let out = "";
  let depth = 0;
  for (const c of jsx) {
    if (c === "{") {
      if (stopAtExpr && normalizeTitle(out.replace(/<[^>]*>/g, ""))) break;
      depth++;
    } else if (c === "}") depth--;
    else if (depth === 0) out += c;
  }
  return out.replace(/<[^>]*>/g, "").trim();
}

const all = [...files("app"), ...files("components")].map((f) => ({ f, src: readFileSync(path.join(SRC, f), "utf8") }));

describe("sectionHelp", () => {
  it("每筆都有說明，match 與別名不重複", () => {
    const keys = SECTION_HELP.flatMap((e) => [e.match, ...(e.aliases ?? [])].map(normalizeTitle));
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    for (const e of SECTION_HELP) expect(e.text.trim(), e.match).not.toBe("");
  });

  it("比對忽略 emoji、序號與空白，最長者優先", () => {
    expect(findSectionHelp("③ 📈 策略訊號提醒（有買點立即通知）")?.match).toBe("策略訊號提醒");
    expect(findSectionHelp("🔄 類股輪動（RRG 相對輪動圖）")?.match).toBe("類股輪動");
    expect(findSectionHelp("持股比例（已投入 50%）")?.match).toBe("持股比例");
    expect(findSectionHelp("沒有這個標題")).toBeNull();
  });

  it("全站 h1～h3 與區塊元件的標題都有說明", () => {
    const missing: string[] = [];
    const usedExempt = new Set<string>();
    for (const { f, src } of all) {
      for (const m of src.matchAll(/<h([123])\b[^>]*>([\s\S]*?)<\/h\1>/g)) {
        const inner = m[2].replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\s*\n\s*/g, "").trim();
        const key = `${f}::${inner}`;
        if (EXEMPT[key]) {
          usedExempt.add(key);
          continue;
        }
        const text = staticText(inner, true);
        if (!text || !findSectionHelp(text)) missing.push(key);
      }
      for (const m of src.matchAll(/<(?:Panel|Board|Grid)\b[^>]*?\btitle="([^"]+)"/g))
        if (!findSectionHelp(m[1])) missing.push(`${f}::title="${m[1]}"`);
    }
    for (const [key, e] of Object.entries(EXEMPT))
      for (const t of e.covers ?? []) if (!findSectionHelp(t)) missing.push(`${key} → ${t}`);
    expect(missing).toEqual([]);
    // 豁免清單不留過期項目
    expect(Object.keys(EXEMPT).filter((k) => !usedExempt.has(k))).toEqual([]);
  });
});
