import { describe, expect, it } from "vitest";
import { parseFredCsv } from "@/lib/data/fred";
import { parseBls, parseTreasury } from "@/lib/data/officialMacro";
import { ASSETS } from "@/lib/global/assets";
import { alignSeries, changeOf, computeChanges, correlation, direction, indexPrevClose, twImpact, withLatest } from "@/lib/global/calc";
import { buildCalendar, CENTRAL_BANKS, RELEASES, toTaipei } from "@/lib/global/calendar";
import { buildFundFlow, gaugeImpact } from "@/lib/global/fundFlow";
import { buildLinkage } from "@/lib/global/linkage";
import { parseDgbas, parsePmiCsv, toItem, transformObs, type MacroItem } from "@/lib/global/macro";
import type { GlobalItem } from "@/lib/global/markets";
import type { Gauge, MarketDashboard } from "@/lib/indicators/types";

const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
const hist = (closes: number[]) => ({ dates: closes.map((_, i) => day(i)), closes });

describe("全球市場計算", () => {
  it("市場代號不重複", () => {
    expect(new Set(ASSETS.map((a) => a.key)).size).toBe(ASSETS.length);
    expect(new Set(ASSETS.map((a) => a.symbol)).size).toBe(ASSETS.length);
  });
  it("一般算漲跌幅、殖利率算百分點，而且不會出現 -0", () => {
    expect(changeOf(110, 100)).toBe(10);
    expect(changeOf(4.6, 4.5, true)).toBe(0.1);
    expect(Object.is(changeOf(99.9999, 100), 0)).toBe(true);
  });
  it("一週變化用 7 天前那筆；資料不夠長回 null", () => {
    const c = computeChanges(hist(Array.from({ length: 40 }, (_, i) => 100 + i)), 139);
    expect(c.w1).toBeCloseTo((139 / 132 - 1) * 100, 1);
    expect(c.y1).toBeNull();
  });
  it("昨收以日 K 為準：批次給的昨收落後兩天時不能用（2026-12-24 加權實例）", () => {
    const h = { dates: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"], closes: [39520.69, 38667.49, 37271.13, 38040.02] };
    expect(changeOf(38040.02, indexPrevClose(h, "2026-12-24", 39520.7)!)).toBe(2.06);
    const older = { dates: h.dates.slice(0, 3), closes: h.closes.slice(0, 3) };
    expect(indexPrevClose(older, "2026-12-24", 39520.7)).toBe(37271.13);
    expect(indexPrevClose(older, "2026-12-24", 37271.1)).toBe(37271.1);
    expect(indexPrevClose(h, "2026-12-23", null)).toBe(38667.49);
  });
  it("變動小於平常波動一半不判斷方向", () => {
    expect(direction(0.4, 1)).toBe("flat");
    expect(direction(0.6, 1)).toBe("up");
    expect(direction(null, 1)).toBeNull();
    const sox = ASSETS.find((a) => a.key === "sox")!;
    expect(twImpact(sox, 0.1, 2)?.tone).toBe("影響不大");
    expect(twImpact(sox, 4, 2)?.tone).toBe("利多");
  });
  it("疊圖從 0 開始；完全同向的相關係數是 1", () => {
    const a = hist(Array.from({ length: 120 }, (_, i) => 100 + 10 * Math.sin(i / 4) + i / 10));
    const s = alignSeries([{ key: "a", history: a }, { key: "b", history: a }], "1m");
    expect(s.series[0].values[0]).toBe(0);
    expect(s.series[0].values).toEqual(s.series[1].values);
    expect(correlation(a, a)).toBe(1);
  });
});

describe("總經資料解析", () => {
  it("主計總處：還沒公布的季別回 0，要當成沒資料", () => {
    const json = { data: { dataSets: [{ series: { "0": { observations: { "0": [0], "1": [13.31], "2": [14.39], "3": [0] } } } }], structure: { dimensions: { observation: [{ values: ["2026-Q1", "2026-Q2", "2026-Q3", "2026-Q4"].map((id) => ({ id })) }] } } } };
    expect(parseDgbas(json)).toEqual([{ date: "2026-Q1", value: 0 }, { date: "2026-Q2", value: 13.31 }, { date: "2026-Q3", value: 14.39 }]);
  });
  it("國發會 PMI 只收年月列", () => {
    expect(parsePmiCsv('\uFEFF"年月","PMI","NMI"\n"202611","58.6","55.3"\n')).toEqual([{ date: "2026-11-01", pmi: 58.6, nmi: 55.3 }]);
  });
  it("物價變動不到 0.05 不解讀；就業人數減少不能寫成「增加較少」", () => {
    const d = { key: "x", name: "x", group: "inflation" as const, frequency: "每月" as const, unit: "%", upMeans: "升溫", downMeans: "降溫" };
    const two = (a: number, b: number) => [{ date: "2026-10-01", value: a }, { date: "2026-11-01", value: b }];
    expect(toItem(d, two(3.72, 3.73), "FRED")!.meaning).toBe("");
    expect(toItem(d, two(2.57, 2.93), "FRED")!.meaning).toBe("升溫");
    expect(toItem({ ...d, group: "job", negativeMeans: "減少" }, two(14.4, -0.6), "FRED")!.meaning).toBe("減少");
  });
  it("年增率跟 12 個月前比", () => {
    const obs = Array.from({ length: 13 }, (_, i) => ({ date: `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`, value: i === 12 ? 103 : 100 }));
    expect(transformObs(obs, "yoy").at(-1)!.value).toBe(3);
  });
});

const macro = (o: Partial<MacroItem>): MacroItem => ({ key: "cpi", name: "美國 CPI 年增率", group: "inflation", groupName: "通膨", unit: "%", frequency: "每月", source: "FRED", value: 3, date: "2026-11-01", prev: 2.8, change: 0.2, meaning: "通膨升溫", history: [], ...o });

describe("總經行事曆", () => {
  it("換算台北時間：冬令 08:30 → 21:30、夏令 → 20:30、聯準會隔天凌晨", () => {
    expect(toTaipei("2026-12-10", "08:30", "America/New_York")).toEqual({ date: "2026-12-10", time: "21:30" });
    expect(toTaipei("2026-07-10", "08:30", "America/New_York")).toEqual({ date: "2026-07-10", time: "20:30" });
    expect(toTaipei("2027-01-27", "14:00", "America/New_York")).toEqual({ date: "2027-01-28", time: "03:00" });
  });
  const cal = (d: string, m: MacroItem) => buildCalendar([m], d, "12:00").filter((i) => i.title.includes("CPI") && i.date === "2026-12-10");
  it("公布後附實際值與前值；公布前只列目前數字", () => {
    const [i] = cal("2026-12-20", macro({}));
    expect(i.status).toBe("已公布");
    expect(i.values[0]).toMatchObject({ actual: "3.00%", prev: "2.80%" });
    const [f] = cal("2026-12-05", macro({}));
    expect(f).toMatchObject({ status: "未公布", values: [{ actual: null, prev: "3.00%" }] });
  });
  it("剛公布、資料庫還是上一期時標等待更新，不拿舊數字當實際值", () => {
    const [i] = cal("2026-12-11", macro({ date: "2026-10-01" }));
    expect(i.status).toBe("等待更新");
    expect(i.values[0].actual).toBeNull();
    // 12/10 21:30 公布、12/11 12:00 才 14.5 小時：還不算延遲
    expect(i.waitNote).toMatchObject({ delayed: false });
    expect(i.waitNote!.text).toContain("2026-10");
  });
  it("公布超過 24 小時仍是上一期：標延遲並寫原因；來源缺項也寫原因", () => {
    const [i] = cal("2026-12-12", macro({ date: "2026-10-01" }));
    expect(i.waitNote).toMatchObject({ delayed: true });
    expect(i.waitNote!.text).toContain("超過 24 小時");
    const none = buildCalendar([], "2026-12-12", "12:00").find((x) => x.title.includes("CPI") && x.date === "2026-12-10")!;
    expect(none.status).toBe("等待更新");
    expect(none.waitNote!.text).toContain("抓不到");
    expect(cal("2026-12-20", macro({}))[0].waitNote).toBeUndefined();
  });
  it("負的非農新增就業保留負號", () => {
    const items = buildCalendar([macro({ key: "payrolls", name: "非農", unit: "萬人", value: -2.5, prev: 4, change: -6.5 })], "2026-12-10");
    expect(items.find((i) => i.title.includes("就業") && i.date === "2026-12-04")!.values[0].actual).toBe("-2.5 萬人");
  });
  it("GDP 第三次估計離該季開始約 175 天，仍算這次的值", () => {
    const g = macro({ key: "usGdp", frequency: "每季", date: "2026-07-01" });
    expect(buildCalendar([g], "2026-12-25").find((i) => i.title === "美國 GDP" && i.date === "2026-12-23")!.status).toBe("已公布");
  });
  it("央行日程還涵蓋未來；快用完時測試會先失敗提醒補資料", () => {
    for (const b of [...CENTRAL_BANKS, ...RELEASES.map((r) => ({ bank: r.title, days: r.days }))]) {
      expect([...b.days].sort()).toEqual(b.days);
      expect(b.days.at(-1)! >= new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10), `${b.bank} 要補新年度日程`).toBe(true);
    }
  });
});

const item = (key: string, w1: number, extra: Partial<GlobalItem> = {}) => ({ key, name: key, isRate: false, change: 0, changes: { w1, m1: null, m3: null, m6: null, y1: null }, twImpact: null, ...extra }) as GlobalItem;

describe("連動判斷", () => {
  const typical = { sox: 1, taiex: 1, ks11: 1 };
  const semi = (t: number, k: number) => buildLinkage([item("sox", 5), item("taiex", t), item("ks11", k)], typical).items.find((i) => i.id === "semi")!;
  it("全部符合才算成立；沒有一項符合要叫人不要套用", () => {
    expect(semi(4, 4)).toMatchObject({ confirmed: true });
    expect(semi(4, -4).verdict).toContain("部分成立");
    expect(semi(0.1, -4)).toMatchObject({ confirmed: false });
    expect(semi(0.1, -4).verdict).toContain("不要套用");
  });
  it("起點變動不大就不判斷", () => {
    const r = buildLinkage([item("sox", 0.2), item("taiex", 4)], typical);
    expect(r.items).toHaveLength(0);
    expect(r.quiet).toEqual(["sox"]);
  });
});

const gauge = (key: Gauge["key"], score: number) => ({ key, label: key, score, level: "中性" }) as Gauge;
const dash = (main: number, retail = 50, fear = 50) => ({ gauges: [gauge("mainForce", main), gauge("retail", retail), gauge("fear", fear)] }) as MarketDashboard;

describe("儀表利多利空與資金流向", () => {
  it("散戶偏多是反向警訊、法人偏買是利多、極度恐懼偏多但要等止跌", () => {
    expect(gaugeImpact(gauge("retail", 75))?.tone).toBe("利空");
    expect(gaugeImpact(gauge("mainForce", 75))?.tone).toBe("利多");
    expect(gaugeImpact(gauge("fear", 10))).toMatchObject({ tone: "利多" });
    expect(gaugeImpact({ ...gauge("fear", 0), score: null })).toBeNull();
  });
  it("大盤閘門暫停時一定保守、不叫人買，就算法人大買", () => {
    const f = buildFundFlow({ dashboard: dash(90), pause: "加權指數在 60 日均線之下", rrg: null, global: [] });
    expect(f.stance).toBe("保守");
    expect(f.position).toContain("不新增買進");
    expect(f.reasons[0]).toContain("60 日均線");
  });
  it("沒有暫停：法人偏買＝偏積極；散戶過熱會抵銷", () => {
    expect(buildFundFlow({ dashboard: dash(75), pause: null, rrg: null, global: [] }).stance).toBe("偏積極");
    expect(buildFundFlow({ dashboard: dash(75, 80), pause: null, rrg: null, global: [] }).stance).toBe("中性");
    expect(buildFundFlow({ dashboard: dash(20, 80), pause: null, rrg: null, global: [] }).stance).toBe("保守");
  });
});

describe("FRED 免金鑰 CSV", () => {
  it("新到舊、假日空白保留給後面過濾", () => {
    expect(parseFredCsv("observation_date,DGS10\n2026-12-22,5.01\n2026-12-23,\n2026-12-24,5.03\n")).toEqual([
      { date: "2026-12-24", value: "5.03" }, { date: "2026-12-23", value: "" }, { date: "2026-12-22", value: "5.01" },
    ]);
  });
});

describe("免金鑰官方總經來源", () => {
  it("勞工統計局：缺的月份是 - 要濾掉、新到舊", () => {
    const d = (period: string, value: string) => ({ year: "2026", period, value });
    const t = parseBls({ Results: { series: [{ seriesID: "LNS14000000", data: [d("M09", "4.1"), d("M10", "-"), d("M11", "4.0"), d("M13", "4.2")] }] } });
    expect(t.UNRATE).toEqual([{ date: "2026-11-01", value: 4 }, { date: "2026-09-01", value: 4.1 }]);
    expect(t.CPIAUCNS).toEqual([]);
  });
  it("財政部：依欄名取 2 年與 10 年、算利差", () => {
    const t = parseTreasury('Date,"1 Mo","2 Yr","10 Yr"\n12/22/2026,4.3,4.85,5.02\n12/23/2026,4.35,4.86,5.03\n');
    expect(t.DGS10[0]).toEqual({ date: "2026-12-23", value: 5.03 });
    expect(t.T10Y2Y).toEqual([{ date: "2026-12-23", value: 0.17 }, { date: "2026-12-22", value: 0.17 }]);
  });
});

describe("日 K 缺最新一天", () => {
  // 2026-12-25 驗證抓到：Yahoo 日 K 停在 12/23、報價已是 12/24，「1 週」從 12/16 起算而不是 12/17
  const h = { dates: ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-23"], closes: [100, 110, 108, 105] };
  it("用最近成交日往回算", () => {
    expect(computeChanges(h, 109).w1).toBe(9);
    expect(computeChanges(withLatest(h, "2026-12-24", 109), 109).w1).toBe(-0.91);
  });
  it("同一天就更新最後一根，較舊的成交不動", () => {
    expect(withLatest(h, "2026-12-23", 106).closes).toEqual([100, 110, 108, 106]);
    expect(withLatest(h, "2026-12-22", 106)).toBe(h);
  });
});
