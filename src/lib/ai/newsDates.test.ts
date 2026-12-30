import { describe, expect, it } from "vitest";
import { allowedNewsDates, datesIn, markUnverifiedDates, NEWS_DATE_UNVERIFIED_MARK, newsGroundingLine } from "./newsDates";

const NOW = Date.parse("2026-12-30T05:00:00Z"); // 台北 12/30 13:00

describe("新聞日期（FBcb7e68 需求 5）", () => {
  it("參考資料每則消息附台北日期與來源；太舊標舊聞；沒日期寫日期不明", () => {
    expect(newsGroundingLine({ title: "古巴爆發抗議", summary: "能源短缺", pubDate: "2026-12-28T17:30:00Z", source: "Reuters" }, NOW)).toBe("- [12/29 Reuters] 古巴爆發抗議：能源短缺");
    expect(newsGroundingLine({ title: "A", pubDate: "2026-12-25T01:00:00Z", origin: { label: "鉅亨網" }, source: "x" }, NOW)).toBe("- [12/25 鉅亨網，5 天前的舊聞] A");
    expect(newsGroundingLine({ title: "B", pubDate: "" }, NOW)).toBe("- [日期不明 來源不明] B");
  });

  it("抓出各種寫法的日期，不誤抓範圍、小數、百分比", () => {
    expect(datesIn("2026-12-28 古巴事件、12/29 鉅亨網、12月30日、2026年1月2日")).toEqual(["12/28", "12/29", "12/30", "1/2"]);
    expect(datesIn("持股 1-2 成、漲 3.5/4%、比率 2/3%、第13/40名")).toEqual([]);
  });

  it("日期不在消息日期或今天裡就標待查證；對的不動", () => {
    const allowed = allowedNewsDates(["12/29"], NOW);
    expect(allowed.has("12/30")).toBe(true);
    const r = markUnverifiedDates("2026-12-28 古巴事件升溫，12/29 鉅亨網報導油價走高", allowed);
    expect(r.flagged).toEqual(["12/28"]);
    expect(r.text).toBe(`2026-12-28${NEWS_DATE_UNVERIFIED_MARK} 古巴事件升溫，12/29 鉅亨網報導油價走高`);
    expect(markUnverifiedDates("今天 12/30 留意權值股", allowed).flagged).toEqual([]);
  });
});
