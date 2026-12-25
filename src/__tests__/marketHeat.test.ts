import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { squarify } from "@/lib/market/treemap";
import { computeRrgSeries, lastTradingDayPerWeek, rrgQuadrant, RRG_MIN_WEEKS, RRG_TAIL } from "@/lib/market/rrg";
import { instiStreak, rankInstitutional, type InstiDayTable } from "@/lib/market/instiRank";
import { buildSectorHeatmap } from "@/lib/market/heatmap";
import { buildSectorRrg, parseOtcSectorIndexDay, parseSectorIndexDay, type SectorIndexDay } from "@/lib/data/sectorIndices";

const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, "fixtures", "market", name), "utf8"));

const tpexPayload = fixture("tpex_insti_20261223.trim.json");
vi.mock("@/lib/data/tpex", () => ({ fetchTpexJson: vi.fn(async () => tpexPayload) }));

describe("squarify treemap", () => {
  const values = [6, 6, 4, 3, 2, 2, 1];
  const rects = squarify(
    values.map((v, i) => ({ value: v, item: i })),
    0,
    0,
    600,
    400
  );
  const total = values.reduce((s, v) => s + v, 0);

  it("面積與值成正比", () => {
    expect(rects).toHaveLength(values.length);
    for (const r of rects) expect(r.w * r.h).toBeCloseTo((r.value / total) * 600 * 400, 6);
  });

  it("填滿外框且都在框內", () => {
    const area = rects.reduce((s, r) => s + r.w * r.h, 0);
    expect(area).toBeCloseTo(600 * 400, 6);
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(-1e-9);
      expect(r.y).toBeGreaterThanOrEqual(-1e-9);
      expect(r.x + r.w).toBeLessThanOrEqual(600 + 1e-9);
      expect(r.y + r.h).toBeLessThanOrEqual(400 + 1e-9);
    }
  });

  it("彼此不重疊", () => {
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(ox > 1e-9 && oy > 1e-9).toBe(false);
      }
  });

  it("論文範例（6,6,4,3,2,2,1 放 6×4）長寬比都不差於 3", () => {
    const paper = squarify(values.map((v) => ({ value: v, item: v })), 0, 0, 6, 4);
    for (const r of paper) expect(Math.max(r.w / r.h, r.h / r.w)).toBeLessThan(3);
  });

  it("略過 0、負數與非數值；空輸入回空", () => {
    expect(squarify([{ value: 0, item: 1 }, { value: -2, item: 2 }, { value: NaN, item: 3 }], 0, 0, 10, 10)).toEqual([]);
    expect(squarify([], 0, 0, 10, 10)).toEqual([]);
  });
});

describe("RRG RS-Ratio／RS-Momentum", () => {
  const n = 30;
  const dates = Array.from({ length: n }, (_, i) => `2026-${String(Math.floor(i / 4) + 1).padStart(2, "0")}-${String((i % 4) * 7 + 1).padStart(2, "0")}`);
  const bench = Array.from({ length: n }, () => 100);

  it("類股與大盤同步（RS 不變）→ Ratio、Momentum 都是 100", () => {
    const pts = computeRrgSeries(dates, bench.map(() => 50), bench);
    expect(pts.length).toBe(n - RRG_MIN_WEEKS + RRG_TAIL);
    for (const p of pts) {
      expect(p.ratio).toBe(100);
      expect(p.momentum).toBe(100);
    }
  });

  it("持續跑贏且加速 → 領先象限", () => {
    const sector = Array.from({ length: n }, (_, i) => 100 * Math.exp(0.001 * i * i));
    const pts = computeRrgSeries(dates, sector, bench);
    const last = pts[pts.length - 1];
    expect(last.ratio).toBeGreaterThan(100);
    expect(rrgQuadrant(last)).toBe("leading");
  });

  it("固定數列逐值核對（手算 z 分數）", () => {
    // RS 線性上升 → 10 期視窗內最新值的 z＝(9−4.5)/sd(0..9)
    const sector = Array.from({ length: 21 }, (_, i) => 100 * Math.exp(i / 100));
    const b = sector.map(() => 100);
    const d = dates.slice(0, 21);
    const pts = computeRrgSeries(d, sector, b);
    const sd = Math.sqrt(Array.from({ length: 10 }, (_, k) => (k - 4.5) ** 2).reduce((s, x) => s + x, 0) / 10);
    // 第 10 週起有 Ratio、第 11 週起有 Δ，再要 10 筆 Δ → 第 20、21 週（索引 19、20）有點
    expect(pts.map((p) => p.date)).toEqual([d[19], d[20]]);
    for (const p of pts) {
      expect(p.ratio).toBeCloseTo(100 + 4.5 / sd, 9);
      // Ratio 恆定 → Δ 全 0 → Momentum＝100
      expect(p.momentum).toBeCloseTo(100, 9);
    }
  });

  it("資料不足或有非正數 → 空陣列", () => {
    expect(computeRrgSeries(dates.slice(0, 15), bench.slice(0, 15), bench.slice(0, 15))).toEqual([]);
    expect(computeRrgSeries(dates, bench.map((x, i) => (i === 3 ? 0 : x)), bench)).toEqual([]);
  });

  it("四象限判斷", () => {
    expect(rrgQuadrant({ ratio: 101, momentum: 99 })).toBe("weakening");
    expect(rrgQuadrant({ ratio: 99, momentum: 99 })).toBe("lagging");
    expect(rrgQuadrant({ ratio: 99, momentum: 101 })).toBe("improving");
  });

  it("每週取最後一個交易日（跨週、週中缺天）", () => {
    expect(lastTradingDayPerWeek(["2026-12-14", "2026-12-16", "2026-12-18", "2026-12-21", "2026-12-23"], 5)).toEqual(["2026-12-18", "2026-12-23"]);
    expect(lastTradingDayPerWeek(["2026-12-14", "2026-12-18", "2026-12-23"], 1)).toEqual(["2026-12-23"]);
  });
});

describe("類股指數解析（證交所 MI_INDEX type=IND 2026-12-23 真實樣本）", () => {
  const day = parseSectorIndexDay(fixture("mi_index_ind_20261223.json"), "2026-12-23")!;

  it("加權指數與類股收盤", () => {
    expect(day.bench).toBe(37271.13);
    expect(day.sectors["半導體"]).toBe(1278.45);
    expect(day.sectors["金融保險"]).toBe(2916.65);
  });

  it("排除綜合類與槓桿／反向，至少 15 個類股", () => {
    const names = Object.keys(day.sectors);
    expect(names.length).toBeGreaterThanOrEqual(15);
    expect(names).not.toContain("電子工業");
    expect(names).not.toContain("機電");
    expect(names.some((n) => /兩倍|反向/.test(n))).toBe(false);
  });

  it("buildSectorRrg：同一份資料重複 26 週 → 每個類股都在 100,100", () => {
    const days: SectorIndexDay[] = Array.from({ length: 26 }, (_, i) => ({ ...day, date: `w${String(i).padStart(2, "0")}` }));
    const rrg = buildSectorRrg(days, 26, false);
    expect(rrg.items.length).toBe(Object.keys(day.sectors).length);
    expect(rrg.items[0].tail).toHaveLength(RRG_TAIL);
    expect(rrg.items[0].tail[RRG_TAIL - 1]).toMatchObject({ ratio: 100, momentum: 100 });
  });
});

describe("法人連買天數與排行", () => {
  const t = (date: string, rows: InstiDayTable["rows"]): InstiDayTable => ({ date, rows });
  const tables = [
    t("2026-12-23", { A: [100, 0, 0], B: [-50, 10, 0], C: [0, 5, 5] }),
    t("2026-12-22", { A: [10, 0, 0], B: [-20, 0, 0], C: [3, 0, 0] }),
    t("2026-12-19", { A: [5, 0, 0], B: [30, 0, 0] }),
  ];

  it("連買／連賣天數與上限標記", () => {
    expect(instiStreak(tables, "A", "foreign")).toEqual({ days: 3, capped: true });
    expect(instiStreak(tables, "B", "foreign")).toEqual({ days: -2, capped: false });
    expect(instiStreak(tables, "C", "foreign")).toEqual({ days: 0, capped: false });
    expect(instiStreak(tables, "C", "total")).toEqual({ days: 2, capped: false });
    expect(instiStreak(tables, "Z", "foreign")).toEqual({ days: 0, capped: false });
  });

  it("單日與多日合計排行", () => {
    expect(rankInstitutional(tables, "foreign", "buy", 1, 20).map((r) => r.symbol)).toEqual(["A"]);
    expect(rankInstitutional(tables, "foreign", "sell", 1, 20).map((r) => [r.symbol, r.netShares])).toEqual([["B", -50]]);
    expect(rankInstitutional(tables, "foreign", "buy", 3, 20).map((r) => [r.symbol, r.netShares])).toEqual([
      ["A", 115],
      ["C", 3],
    ]);
    expect(rankInstitutional(tables, "total", "buy", 1, 1, new Set(["C"])).map((r) => r.symbol)).toEqual(["C"]);
  });
});

describe("法人排行解析（證交所 T86／櫃買 2026-12-23 真實樣本）", () => {
  afterEach(() => vi.unstubAllGlobals());
  const t86 = fixture("t86_20261223.trim.json");
  const num = (s: string) => Number(s.replace(/,/g, ""));

  it("上市：外資＝外陸資（不含外資自營商）＋外資自營商、投信、自營商與 T86 原始欄位逐筆一致", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(t86), { status: 200 }));
    const { getTwInstiDayTable } = await import("@/lib/data/chipsHistory");
    const table = await getTwInstiDayTable("TWSE", "20261223");
    const f = t86.fields as string[];
    for (const row of t86.data as string[][]) {
      const code = row[0].trim();
      const got = table[code];
      expect(got[0]).toBe(num(row[f.indexOf("外陸資買賣超股數(不含外資自營商)")]) + num(row[f.indexOf("外資自營商買賣超股數")]));
      expect(got[1]).toBe(num(row[f.indexOf("投信買賣超股數")]));
      expect(got[2]).toBe(num(row[f.indexOf("自營商買賣超股數")]));
      expect(got[0] + got[1] + got[2]).toBe(num(row[f.indexOf("三大法人買賣超股數")]));
    }
    // 抽查：台積電 2330 外資 −3,410,843、投信 −66,728、自營商 437,845、合計 −3,039,726
    expect(table["2330"]).toEqual([-3410843, -66728, 437845]);
    const rank = rankInstitutional([{ date: "2026-12-23", rows: table }], "total", "buy", 1, 3);
    expect(rank[0].symbol).toBe("5388"); // 中磊 合計 23,364,522 股，樣本中最大
    expect(rank[0].netShares).toBe(23364522);
  });

  it("上櫃：外資合計、投信、自營合計與三大法人合計一致", async () => {
    const { getTwInstiDayTable } = await import("@/lib/data/chipsHistory");
    const table = await getTwInstiDayTable("TPEX", "20261223");
    for (const row of tpexPayload.tables[0].data as string[][]) {
      const got = table[row[0].trim()];
      expect(got).toEqual([num(row[10]), num(row[13]), num(row[22])]);
      expect(got[0] + got[1] + got[2]).toBe(num(row[23]));
    }
  });
});

describe("類股熱力圖加權", () => {
  it("市值模式：類股漲跌幅＝Σ股數×現價 ÷ Σ股數×昨收 − 1", () => {
    const { sizeBy, sectors } = buildSectorHeatmap([
      { symbol: "1", name: "甲", sector: "半導體業", price: 110, prevClose: 100, volume: 10, sharesOutstanding: 1000 },
      { symbol: "2", name: "乙", sector: "半導體業", price: 45, prevClose: 50, volume: 10, sharesOutstanding: 2000 },
      { symbol: "3", name: "丙", sector: "航運業", price: 20, prevClose: 20, volume: 10, sharesOutstanding: 100 },
    ]);
    expect(sizeBy).toBe("marketCap");
    const semi = sectors.find((s) => s.name === "半導體業")!;
    // (1000×110 + 2000×45) / (1000×100 + 2000×50) − 1 = 200000/200000 − 1 = 0
    expect(semi.changePercent).toBe(0);
    expect(semi.size).toBe(110000 + 90000);
    expect(semi.up).toBe(1);
    expect(semi.down).toBe(1);
    expect(sectors[0].name).toBe("半導體業");
  });

  it("股數不到一半 → 改用成交值，成交值加權平均", () => {
    const { sizeBy, sectors } = buildSectorHeatmap([
      { symbol: "1", name: "甲", sector: "X", price: 110, prevClose: 100, volume: 100 },
      { symbol: "2", name: "乙", sector: "X", price: 90, prevClose: 100, volume: 300 },
    ]);
    expect(sizeBy).toBe("turnover");
    // 成交值 11000×10% + 27000×(−10%) / 38000 = −4.21%
    expect(sectors[0].changePercent).toBeCloseTo(-4.21, 2);
  });

  it("超過上限的成分股併成「其他」", () => {
    const inputs = Array.from({ length: 45 }, (_, i) => ({
      symbol: String(i),
      name: String(i),
      sector: "Y",
      price: 10,
      prevClose: 10,
      volume: 1,
      sharesOutstanding: 100 + i,
    }));
    const s = buildSectorHeatmap(inputs).sectors[0];
    expect(s.stocks).toHaveLength(40);
    expect(s.others?.count).toBe(5);
    expect(s.count).toBe(45);
  });
});

describe("上櫃類股指數", () => {
  const payload = {
    date: "20261223",
    tables: [
      {
        fields: ["類股名稱", "收市", "漲跌", "開市", "最高", "最低"],
        data: [
          ["半導體業", "183.47", "-12.94"],
          ["電子工業", "549.30", "-34.26"],
          ["電子零組件業", "1,173.11", "-11.74"],
          ["櫃買指數", "289.94", "-14.07"],
        ],
      },
    ],
  };

  it("parseOtcSectorIndexDay：基準＝櫃買指數、去掉綜合類、處理千分位", () => {
    expect(parseOtcSectorIndexDay(payload, "2026-12-23")).toEqual({ date: "2026-12-23", bench: 289.94, sectors: { 半導體業: 183.47, 電子零組件業: 1173.11 } });
  });

  it("休市日（空表）回 null", () => {
    expect(parseOtcSectorIndexDay({ tables: [{ fields: payload.tables[0].fields, data: [] }] }, "2026-12-20")).toBeNull();
  });

  it("buildSectorRrg 上櫃：標示基準與原因", () => {
    const rrg = buildSectorRrg([], 26, true, "TPEX", "櫃買中心取不到");
    expect(rrg).toMatchObject({ exchange: "TPEX", benchmark: "櫃買指數", reason: "櫃買中心取不到", items: [] });
    expect(rrg.method).toContain("櫃買中心類股指數週收盤對櫃買指數");
  });
});
