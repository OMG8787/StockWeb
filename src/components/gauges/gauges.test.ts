import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { arcPath, clampScore, decimalsOf, scoreToAngle, scoreToSegment } from "./gaugeMath";
import GaugeDial from "./GaugeDial";
import GaugeCard from "./GaugeCard";
import StockGaugesView, { pickMarketReference } from "./StockGaugesView";
import MarketDashboardView from "./MarketDashboardView";
import RadarMascot from "@/components/mascot/RadarMascot";
import { MASCOT_LOOKS, mascotLook } from "@/components/mascot/mascotMoods";
import { MOCK_MARKET_DASHBOARD, MOCK_STOCK_GAUGES } from "@/lib/indicators/mock";
import type { MascotMood } from "@/lib/indicators/types";

describe("gaugeMath", () => {
  it("分數→角度：0 最左、50 正上、100 最右，超出範圍夾住", () => {
    expect(scoreToAngle(0)).toBe(-90);
    expect(scoreToAngle(50)).toBe(0);
    expect(scoreToAngle(100)).toBe(90);
    expect(scoreToAngle(25)).toBe(-45);
    expect(scoreToAngle(150)).toBe(90);
    expect(scoreToAngle(-5)).toBe(-90);
    expect(scoreToAngle(null)).toBe(0);
  });
  it("分數→色段與 null 處理", () => {
    expect(scoreToSegment(0)).toBe(0);
    expect(scoreToSegment(19.9)).toBe(0);
    expect(scoreToSegment(20)).toBe(1);
    expect(scoreToSegment(100)).toBe(4);
    expect(scoreToSegment(null)).toBe(-1);
    expect(clampScore(Number.NaN)).toBeNull();
  });
  it("arcPath 起點在左、終點在右", () => {
    expect(arcPath(100, 100, 80, 0, 100)).toBe("M 20 100 A 80 80 0 0 1 180 100");
  });
  it("decimalsOf 依顯示文字推小數位", () => {
    expect(decimalsOf("37,927.16")).toBe(2);
    expect(decimalsOf("13.4%")).toBe(1);
    expect(decimalsOf("+312 億")).toBe(0);
    expect(decimalsOf(undefined)).toBe(0);
  });
});

describe("GaugeDial", () => {
  it("score=null 顯示資料暫缺、不畫指針", () => {
    const html = renderToStaticMarkup(createElement(GaugeDial, { score: null, level: null, label: "融券使用率" }));
    expect(html).toContain("資料暫缺");
    expect(html).not.toContain("gauge-needle");
  });
  it("有分數時指針角度＝scoreToAngle，顯示分數與等級", () => {
    const html = renderToStaticMarkup(createElement(GaugeDial, { score: 75, level: "偏高", label: "恐懼指數" }));
    expect(html).toContain('data-angle="45"');
    expect(html).toContain("--needle-angle:45deg");
    expect(html).toContain("偏高");
    expect(html).toContain(">75<");
  });
});

describe("GaugeCard", () => {
  it("顯示資料層文字（raw 最終文字、summary、資料時間、來源、組成）", () => {
    const fear = MOCK_MARKET_DASHBOARD.gauges.find((g) => g.key === "fear")!;
    const html = renderToStaticMarkup(createElement(GaugeCard, { gauge: fear }));
    expect(html).toContain(fear.summary);
    expect(html).toContain("資料 2026-12-23");
    expect(html).toContain("看組成（3 項）");
    expect(html).toContain("Put/Call 112%");
    const idx = MOCK_MARKET_DASHBOARD.gauges.find((g) => g.key === "index")!;
    const idxHtml = renderToStaticMarkup(createElement(GaugeCard, { gauge: idx }));
    expect(idxHtml).toContain("37,927.16");
    // 大盤指數下跌用台股慣例的綠色
    expect(idxHtml).toContain("text-(--price-down)");
  });
});

describe("RadarMascot", () => {
  const moods: MascotMood[] = ["panic", "worried", "calm", "happy", "excited"];
  it("五種心情各有不同造型與中文名稱", () => {
    const labels = new Set(moods.map((m) => MASCOT_LOOKS[m].label));
    expect(labels.size).toBe(5);
    for (const m of moods) {
      const html = renderToStaticMarkup(createElement(RadarMascot, { mood: m }));
      expect(html).toContain(`雷達小精靈（${MASCOT_LOOKS[m].label}）`);
    }
    expect(MASCOT_LOOKS.panic.motion).toBe("shake");
    expect(MASCOT_LOOKS.excited.sparkle).toBe(true);
  });
  it("未知心情退回平靜；台詞照資料層原文顯示", () => {
    expect(mascotLook(undefined)).toBe(MASCOT_LOOKS.calm);
    const html = renderToStaticMarkup(createElement(RadarMascot, { mood: "happy", line: "測試台詞" }));
    expect(html).toContain("測試台詞");
  });
  it("收盤睡覺：閉眼＋zzz，心情名稱加註睡覺中", () => {
    const html = renderToStaticMarkup(createElement(RadarMascot, { mood: "panic", sleeping: true }));
    expect(html).toContain("很慌張・收盤睡覺中");
    expect(html).toContain("mascot-zzz");
    expect(html).not.toContain("mascot-anim-shake");
  });
});

describe("儀表板組合", () => {
  it("市場儀表板渲染每一張儀表", () => {
    const html = renderToStaticMarkup(createElement(MarketDashboardView, { data: MOCK_MARKET_DASHBOARD }));
    for (const g of MOCK_MARKET_DASHBOARD.gauges) expect(html).toContain(`data-gauge-key="${g.key}"`);
  });
  it("個股儀表帶出大盤參考、不重複", () => {
    const ref = pickMarketReference(MOCK_STOCK_GAUGES.gauges, MOCK_MARKET_DASHBOARD.gauges);
    expect(ref.map((g) => g.key)).toEqual(["fear", "index"]);
    expect(pickMarketReference(MOCK_MARKET_DASHBOARD.gauges, MOCK_MARKET_DASHBOARD.gauges)).toEqual([]);
    expect(pickMarketReference(MOCK_STOCK_GAUGES.gauges, null)).toEqual([]);
    const html = renderToStaticMarkup(createElement(StockGaugesView, { data: MOCK_STOCK_GAUGES, marketReference: ref }));
    expect(html).toContain("大盤參考");
  });
});
