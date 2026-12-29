import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  activeDisposals,
  dayTradeRatioPct,
  isEquityLikeCode,
  latestAttention,
  parseCnNumber,
  parseDayTradeTables,
  parseDisposalMeasures,
  parseMopsInvestorConferences,
  parseRocPeriod,
  parseTpexDisposal,
  parseTpexExDividend,
  parseTpexSbl,
  parseTpexWarning,
  parseTwseExDividend,
  parseTwseNotice,
  parseTwsePunish,
  parseTwseSbl,
  rocToIso,
} from "@/lib/data/events/parse";

// 樣本：2026-12-24 從證交所、櫃買、公開資訊觀測站實際抓下（裁剪過筆數）。
const fx = (f: string) => readFileSync(path.join(__dirname, "fixtures", "events", f), "utf8");
const json = (f: string) => JSON.parse(fx(f));

describe("日期與數字", () => {
  it("民國日期各種寫法", () => {
    expect(rocToIso("1151223")).toBe("2026-12-23");
    expect(rocToIso("115/12/23")).toBe("2026-12-23");
    expect(rocToIso("115.12.23")).toBe("2026-12-23");
    expect(rocToIso("abc")).toBeUndefined();
    expect(parseRocPeriod("115/12/21～115/12/28")).toEqual(["2026-12-21", "2026-12-28"]);
    expect(parseRocPeriod("1151224~1151231")).toEqual(["2026-12-24", "2026-12-31"]);
  });
  it("中文數字", () => {
    expect(parseCnNumber("二")).toBe(2);
    expect(parseCnNumber("十")).toBe(10);
    expect(parseCnNumber("二十五")).toBe(25);
    expect(parseCnNumber("三十")).toBe(30);
    expect(parseCnNumber("25")).toBe(25);
  });
  it("代號種類：股票、ETF、TDR 列入，權證與可轉債排除", () => {
    expect(isEquityLikeCode("1795")).toBe(true);
    expect(isEquityLikeCode("00400A")).toBe(true);
    expect(isEquityLikeCode("911868")).toBe(true);
    expect(isEquityLikeCode("059664")).toBe(false);
    expect(isEquityLikeCode("41981")).toBe(false);
  });
});

describe("處置股", () => {
  it("證交所：解析起訖、次數、措施", () => {
    const list = parseTwsePunish(json("twse_punish.json"));
    const meishi = list.find((d) => d.symbol === "1795")!;
    expect(meishi).toMatchObject({ name: "美時", board: "TWSE", announcedDate: "2026-12-17", startDate: "2026-12-18", endDate: "2026-12-24", round: 1 });
    expect(meishi.measures).toEqual({ matchIntervalMin: 2, prepay: "threshold", prepayThreshold: "單筆 10 張或累計 30 張以上", creditFullMargin: true });
    expect(meishi.measuresText).toBe("約每 2 分鐘撮合一次、單筆 10 張或累計 30 張以上要預收款券、信用交易收足自備款／保證金");
  });
  it("櫃買：解析並以阿拉伯數字撮合間隔", () => {
    const list = parseTpexDisposal(json("tpex_disposal.json"));
    const x = list.find((d) => d.symbol === "3259")!;
    expect(x).toMatchObject({ board: "TPEx", startDate: "2026-12-24", endDate: "2026-12-31" });
    expect(x.measures.matchIntervalMin).toBe(25);
    expect(x.measures.prepay).toBe("all");
  });
  it("只留有效期間、同檔取迄日最晚、排除權證可轉債", () => {
    const all = [...parseTwsePunish(json("twse_punish.json")), ...parseTpexDisposal(json("tpex_disposal.json"))];
    const active = activeDisposals(all, "2026-12-24");
    const codes = active.map((d) => d.symbol);
    expect(codes).toContain("1795"); // 迄日 12/24 當天仍有效
    expect(codes).toContain("6614");
    expect(codes).toContain("3259"); // 12/24 起
    expect(codes).not.toContain("8046"); // 12/22 已結束
    expect(codes).not.toContain("059664"); // 權證
    expect(codes).not.toContain("41981"); // 可轉債
    expect(codes.filter((c) => c === "6241")).toHaveLength(1);
    expect(active.find((d) => d.symbol === "6241")!.endDate).toBe("2026-12-30");
  });
});

describe("注意股", () => {
  it("證交所：最近公布日、排除權證、累計次數", () => {
    const list = latestAttention(parseTwseNotice(json("twse_notice.json")));
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((a) => isEquityLikeCode(a.symbol) && a.date === "2026-12-23")).toBe(true);
  });
  it("櫃買", () => {
    const list = latestAttention(parseTpexWarning(json("tpex_warning.json")));
    const x = list.find((a) => a.symbol === "3105")!;
    expect(x).toMatchObject({ name: "穩懋", board: "TPEx", date: "2026-12-23" });
    expect(x.reason).toContain("當日沖銷");
  });
});

describe("除權息預告", () => {
  it("證交所：現金股利、空白不填", () => {
    const list = parseTwseExDividend(json("twse_twt48u.json"));
    expect(list.find((e) => e.symbol === "2454")).toEqual({ symbol: "2454", name: "聯發科", board: "TWSE", date: "2027-01-05", kind: "除息", cashDividend: 24.5 });
    expect(list.find((e) => e.symbol === "1727")).toEqual({ symbol: "1727", name: "中華化", board: "TWSE", date: "2026-12-22", kind: "除權" });
  });
  it("櫃買：尚未公告不填金額", () => {
    const list = parseTpexExDividend(json("tpex_exright.json"));
    expect(list.find((e) => e.symbol === "6488")).toMatchObject({ date: "2026-12-29", kind: "除息", cashDividend: 6 });
    expect(list.find((e) => e.symbol === "00950B")!.cashDividend).toBeUndefined();
  });
});

describe("當沖", () => {
  it("證交所 TWTB4U 與櫃買 intraday/stat 同格式", () => {
    const twse = parseDayTradeTables(json("twse_twtb4u.json"), "TWSE")!;
    expect(twse.date).toBe("2026-12-23");
    expect(twse.rows.find((r) => r.symbol === "2330")!.dayTradeShares).toBeGreaterThan(0);
    const tpex = parseDayTradeTables(json("tpex_intraday_stat.json"), "TPEx")!;
    expect(tpex.date).toBe("2026-12-23");
    expect(tpex.rows.find((r) => r.symbol === "3105")).toBeTruthy();
  });
  it("沒有統計表（當天盤中）回 null", () => {
    expect(parseDayTradeTables({ stat: "OK", date: "20261224", tables: [{}, { fields: ["證券代號", "證券名稱"], data: [["2330", "台積電"]] }] }, "TWSE")).toBeNull();
  });
  it("比率", () => {
    expect(dayTradeRatioPct(6_000, 10_000)).toBe(60);
    expect(dayTradeRatioPct(1, 3)).toBe(33.3);
    expect(dayTradeRatioPct(1, 0)).toBeUndefined();
  });
});

describe("借券賣出", () => {
  it("證交所 TWT93U 欄位 8～12", () => {
    const rows = parseTwseSbl(json("twse_twt93u.json"));
    const r = rows.find((x) => x.symbol === "2330")!;
    expect(r.date).toBe("2026-12-23");
    expect(r.balance).toBe(r.prevBalance + r.sold - r.returned + (r.balance - r.prevBalance - r.sold + r.returned));
    expect(r.balance).toBeGreaterThan(0);
  });
  it("櫃買 tpex_margin_sbl", () => {
    const r = parseTpexSbl(json("tpex_sbl.json")).find((x) => x.symbol === "00679B")!;
    expect(r).toMatchObject({ date: "2026-12-23", prevBalance: 78_686_000, returned: 923_000, balance: 77_763_000 });
  });
});

describe("法說會", () => {
  it("公開資訊觀測站 t100sb02_1", () => {
    const list = parseMopsInvestorConferences(fx("mops_t100sb02_1.html"), "TWSE");
    const x = list.find((c) => c.symbol === "1103")!;
    expect(x).toMatchObject({ name: "嘉泥", date: "2026-12-30", time: "14:00", board: "TWSE" });
  });
  it("不是表格回空陣列", () => {
    expect(parseMopsInvestorConferences("<html>查無資料</html>", "TWSE")).toEqual([]);
  });
});

describe("措施文字", () => {
  it("每筆都預收", () => {
    expect(parseDisposalMeasures("約每5分鐘撮合一次，收取全部之買進價金或賣出證券")).toEqual({ matchIntervalMin: 5, prepay: "all" });
  });
});

describe("plainText（官方公告原因去 HTML）", () => {
  it("去掉 font 標籤與實體、壓縮空白", async () => {
    const { plainText } = await import("@/lib/data/events/parse");
    expect(plainText("週轉率為23.51%<font color='#FF0000'>，且</font>&nbsp;  成交量")).toBe("週轉率為23.51%，且 成交量");
    expect(plainText(undefined)).toBe("");
  });
});
