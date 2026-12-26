import { describe, expect, it } from "vitest";
import { companyHoldings, companyOfFund, diffCompanyHoldings, parseSitcaMonths, parseSitcaTop10, prevMonth, symbolHolders } from "@/lib/market/trustHoldings";

/** 依 2026-12-27 實際抓到的 SITCA 回應格式縮小的範例（表頭 td 配 th 是原站寫法） */
const row = (cls: string, rank: number, kind: string, code: string, name: string, amount: string, pct: string) =>
  `<td class='${cls}' align='right'>${rank}</td><td class='${cls}' align='left'>${kind}</td><td class='${cls}' align='left'>${code}</td><td class='${cls}' align='left'>${name}</td><td class='${cls}' align='right'>${amount}</td><td class='${cls}' align='left'></td><td class='${cls}' align='left'></td><td class='${cls}' align='right'>0</td><td class='${cls}' align='right'>${pct}</td>`;
const HTML = `<table><tr><td class=DTHeader nowrap align=center>基金名稱</th><td class=DTHeader>名次</th></tr>
<tr><td class='DTeven' align='left' rowspan='3'>匯豐龍鳳基金<br>(配息說明)</td>${row("DTeven", 1, "國內上市", "2330", "台積電", "18,240,000", "9.29")}</tr>
<tr>${row("DTodd", 2, "國內上櫃", "6510", "精測", "10,420,000", "5.31")}</tr>
<tr>${row("DTeven", 3, "國外股票(含承銷)", "US67066G1040", "NVIDIA CORP", "9,000,000", "4.30")}</tr>
<tr><td class='DTodd' align='left' rowspan='2'>富蘭克林華美第一富基金</td>${row("DTodd", 1, "國內上市", "2327", "國巨*", "8,579,000", "4.37")}</tr>
<tr>${row("DTeven", 2, "國內上市", "2330", "台積電", "5,000,000", "3.00")}</tr>
<tr><td class='DTeven' align='left' rowspan='1'>某某不存在投信基金</td>${row("DTeven", 1, "國內上市", "2330", "台積電", "1,000", "1.00")}</tr>
</table>`;

describe("SITCA 月前十大解析", () => {
  const funds = parseSitcaTop10(HTML, "AA1");

  it("基金名稱對應投信（匯豐／滙豐、長開頭優先）", () => {
    expect(companyOfFund("匯豐龍鳳基金")).toBe("A0004");
    expect(companyOfFund("富蘭克林華美第一富基金")).toBe("A0045");
    expect(companyOfFund("中國信託台灣活力基金")).toBe("A0026");
    expect(companyOfFund("富邦台灣心基金")).toBe("A0010");
    expect(companyOfFund("不知名基金")).toBeNull();
  });

  it("只留國內上市／上櫃，去掉名稱尾端的 *、配息說明", () => {
    expect(funds.map((f) => [f.fund, f.companyId, f.holdings.length])).toEqual([
      ["匯豐龍鳳基金", "A0004", 2],
      ["富蘭克林華美第一富基金", "A0045", 2],
      ["某某不存在投信基金", null, 1],
    ]);
    expect(funds[0].holdings[1]).toEqual({ rank: 2, code: "6510", name: "精測", market: "TPEX", amount: 10_420_000, pct: 5.31 });
    expect(funds[1].holdings[0].name).toBe("國巨");
  });

  it("各投信彙整、上月比較（新增／加碼／減碼／持平／剔除）", () => {
    const cur = companyHoldings(funds, "A0004");
    expect(cur.map((h) => [h.code, h.amount, h.fundCount])).toEqual([["2330", 18_240_000, 1], ["6510", 10_420_000, 1]]);
    const prev = [
      { code: "2330", name: "台積電", market: "TWSE" as const, amount: 10_000_000, fundCount: 1, maxPct: 5 },
      { code: "2317", name: "鴻海", market: "TWSE" as const, amount: 3_000_000, fundCount: 1, maxPct: 2 },
    ];
    const d = diffCompanyHoldings(cur, prev);
    expect(d.map((h) => [h.code, h.change, h.amountChange])).toEqual([["2330", "加碼", 8_240_000], ["6510", "新增", 10_420_000], ["2317", "剔除", -3_000_000]]);
    expect(diffCompanyHoldings(cur, [{ ...prev[0], amount: 18_200_000 }])[0].change).toBe("持平");
    expect(diffCompanyHoldings(cur, null).every((h) => h.change === "持平")).toBe(true);
  });

  it("反查某檔被哪幾家投信持有", () => {
    const h = symbolHolders(funds, null, "2330");
    expect(h.map((x) => [x.companyName, x.amount, x.funds.length])).toEqual([["滙豐投信", 18_240_000, 1], ["富蘭克林華美投信", 5_000_000, 1], ["其他", 1000, 1]]);
    const prev = parseSitcaTop10(HTML.replace("18,240,000", "1,000,000"), "AA1").slice(0, 1);
    const withPrev = symbolHolders(funds.slice(1, 2), prev, "2330");
    expect(withPrev.map((x) => [x.companyName, x.change])).toEqual([["富蘭克林華美投信", "新增"], ["滙豐投信", "剔除"]]);
  });

  it("月份選單與上個月", () => {
    const page = `<select name="x" id="ctl00_ContentPlaceHolder1_ddlQ_YM"><option value="202610">2026 年 10 月</option><option selected="selected" value="202611">2026 年 11 月</option></select>`;
    expect(parseSitcaMonths(page)).toEqual(["202611", "202610"]);
    expect(prevMonth("202611")).toBe("202610");
    expect(prevMonth("202601")).toBe("202512");
  });
});
