import type { IndicatorType } from "./indicatorCatalog";
import { NO_DATA, OP_OPTIONS, WHO_OPTIONS, cmp, fmt, n, netOf, opText, whoText } from "./indicatorHelpers";

/** 參考指標定義：籌碼與基本面（法人、大戶、本益比、殖利率、淨值比、營收）（2026-12-31 從 indicatorCatalog.ts 拆出；INDICATOR_TYPES 依 技術面→籌碼基本面→本站 的順序合併，順序即畫面順序）。 */
export const DATA_INDICATOR_TYPES: IndicatorType[] = [
  {
    id: "inst_streak",
    label: "法人連續買賣超",
    group: "籌碼面",
    description: "外資／投信／自營商（或合計）連續 N 個交易日買超或賣超。",
    params: [
      { key: "who", label: "法人", type: "select", default: "foreign", options: WHO_OPTIONS },
      { key: "dir", label: "方向", type: "select", default: "buy", options: [{ value: "buy", label: "買超" }, { value: "sell", label: "賣超" }] },
      { key: "days", label: "連續天數", type: "number", default: 3, min: 1, max: 20 },
    ],
    needs: ["chips"],
    twOnly: true,
    describe: (p) => `${whoText(p.who)}連續 ${n(p.days, 3)} 日${p.dir === "sell" ? "賣超" : "買超"}`,
    evaluate(ctx, p) {
      const days = n(p.days, 3);
      const recent = (ctx.chipsDays ?? []).slice(-days);
      if (recent.length < days) return NO_DATA;
      const nets = recent.map((d) => netOf(d, p.who));
      if (nets.some((x) => x == null)) return NO_DATA;
      const ok = nets.every((x) => (p.dir === "sell" ? x! < 0 : x! > 0));
      return { pass: ok, detail: `近 ${days} 日：${nets.map((x) => fmt(x! / 1000, 0)).join("、")} 張` };
    },
  },
  {
    id: "inst_sum",
    label: "法人累計買賣超",
    group: "籌碼面",
    description: "外資／投信／自營商（或合計）最近 N 日累計買賣超張數高於或低於某值（負數＝賣超）。",
    params: [
      { key: "who", label: "法人", type: "select", default: "foreign", options: WHO_OPTIONS },
      { key: "days", label: "天數", type: "number", default: 5, min: 1, max: 20 },
      { key: "op", label: "條件", type: "select", default: "gt", options: OP_OPTIONS },
      { key: "lots", label: "張數", type: "number", default: 1000, min: -1000000, max: 1000000, unit: "張" },
    ],
    needs: ["chips"],
    twOnly: true,
    describe: (p) => `${whoText(p.who)} ${n(p.days, 5)} 日累計買賣超 ${opText(p.op)} ${n(p.lots, 1000)} 張`,
    evaluate(ctx, p) {
      const days = n(p.days, 5);
      const recent = (ctx.chipsDays ?? []).slice(-days);
      if (recent.length < days) return NO_DATA;
      const nets = recent.map((d) => netOf(d, p.who));
      if (nets.some((x) => x == null)) return NO_DATA;
      const lots = (nets as number[]).reduce((a, x) => a + x, 0) / 1000;
      return { pass: cmp(lots, p.op, n(p.lots, 1000)), detail: `${days} 日累計 ${fmt(lots, 0)} 張` };
    },
  },
  {
    id: "major_holding_change",
    label: "大戶持股增減",
    group: "籌碼面",
    description:
      "集保大戶（持股 1,000 張以上）持股比例較上一週增加或減少幾個百分點。集保每週公布一次（週資料）。沒有逐日歷史，回測時列為「不能回測的指標」；沒有上一週資料時視為資料不足。",
    params: [
      { key: "dir", label: "方向", type: "select", default: "up", options: [{ value: "up", label: "增加" }, { value: "down", label: "減少" }] },
      { key: "value", label: "至少幾個百分點", type: "number", default: 0.5, min: 0, max: 100, step: 0.1, unit: "百分點" },
    ],
    needs: ["majorHolders"],
    twOnly: true,
    describe: (p) => `大戶持股較上週${p.dir === "down" ? "減少" : "增加"} ≥ ${n(p.value, 0.5)} 百分點`,
    evaluate(ctx, p) {
      const m = ctx.majorHolding;
      if (!m) return { pass: null, detail: "資料不足：沒有集保大戶持股資料" };
      if (m.prevHoldingPercent == null) return { pass: null, detail: `資料不足：大戶持股 ${fmt(m.holdingPercent)}%（${m.date}），沒有上一週資料可比` };
      const change = Math.round((m.holdingPercent - m.prevHoldingPercent) * 100) / 100;
      const moved = p.dir === "down" ? -change : change;
      return {
        pass: moved > 0 && moved >= n(p.value, 0.5),
        detail: `大戶持股 ${fmt(m.holdingPercent)}%（前週 ${fmt(m.prevHoldingPercent)}%，${change > 0 ? "+" : ""}${fmt(change)} 百分點；${m.date} 週資料）`,
      };
    },
  },
  {
    id: "pe_percentile",
    label: "本益比百分位",
    group: "基本面",
    description:
      "目前本益比在這檔股票自己過去幾年本益比裡的百分位（0～100，越低代表比自己的歷史越便宜；算法與個股頁的本益比河流圖相同）。虧損、ETF 或歷史取不到時視為資料不足。回測時列為「不能回測的指標」。歷史來自免費來源、有流量限制，大範圍掃描時部分股票可能暫時取不到。",
    params: [
      { key: "years", label: "看過去幾年", type: "number", default: 5, min: 1, max: 5, unit: "年" },
      { key: "op", label: "條件", type: "select", default: "lt", options: OP_OPTIONS },
      { key: "value", label: "百分位（0～100）", type: "number", default: 30, min: 0, max: 100 },
    ],
    needs: ["valuation"],
    twOnly: true,
    describe: (p) => `本益比百分位（近 ${Math.round(n(p.years, 5))} 年）${opText(p.op)} ${n(p.value, 30)}`,
    evaluate(ctx, p) {
      const v = ctx.perPercentile;
      if (!v) return { pass: null, detail: "資料不足：本益比歷史取不到或太短" };
      if (v.per == null) return { pass: null, detail: `資料不足：目前虧損或沒有本益比（${v.asOf}）` };
      const years = Math.round(n(p.years, 5));
      const w = v.byYears[years];
      if (!w) return { pass: null, detail: `資料不足：近 ${years} 年有效的本益比天數太少` };
      return {
        pass: cmp(w.percentile, p.op, n(p.value, 30)),
        detail: `本益比 ${fmt(v.per, 1)} 倍，近 ${years} 年第 ${w.percentile} 百分位（${v.asOf}；資料自 ${w.start}）`,
      };
    },
  },
  {
    id: "pe",
    label: "本益比",
    group: "基本面",
    description: "本益比（P/E）低於或高於某值。",
    params: [
      { key: "op", label: "條件", type: "select", default: "lt", options: OP_OPTIONS },
      { key: "value", label: "數值", type: "number", default: 15, min: 0, max: 500 },
    ],
    needs: ["fundamentals"],
    describe: (p) => `本益比 ${opText(p.op)} ${n(p.value, 15)}`,
    evaluate(ctx, p) {
      const v = ctx.fundamentals?.peRatio;
      if (v == null || !(v > 0)) return NO_DATA;
      return { pass: cmp(v, p.op, n(p.value, 15)), detail: `本益比 ${fmt(v, 1)}` };
    },
  },
  {
    id: "dividend_yield",
    label: "殖利率",
    group: "基本面",
    description: "現金殖利率高於或低於某個百分比。",
    params: [
      { key: "op", label: "條件", type: "select", default: "gt", options: OP_OPTIONS },
      { key: "value", label: "百分比", type: "number", default: 4, min: 0, max: 50, unit: "%" },
    ],
    needs: ["fundamentals"],
    describe: (p) => `殖利率 ${opText(p.op)} ${n(p.value, 4)}%`,
    evaluate(ctx, p) {
      const v = ctx.fundamentals?.dividendYield;
      if (v == null) return NO_DATA;
      return { pass: cmp(v, p.op, n(p.value, 4)), detail: `殖利率 ${fmt(v)}%` };
    },
  },
  {
    id: "pb",
    label: "股價淨值比",
    group: "基本面",
    description: "股價淨值比（P/B）低於或高於某值。",
    params: [
      { key: "op", label: "條件", type: "select", default: "lt", options: OP_OPTIONS },
      { key: "value", label: "數值", type: "number", default: 1.5, min: 0, max: 100, step: 0.1 },
    ],
    needs: ["fundamentals"],
    describe: (p) => `股價淨值比 ${opText(p.op)} ${n(p.value, 1.5)}`,
    evaluate(ctx, p) {
      const v = ctx.fundamentals?.pbRatio;
      if (v == null || !(v > 0)) return NO_DATA;
      return { pass: cmp(v, p.op, n(p.value, 1.5)), detail: `股價淨值比 ${fmt(v)}` };
    },
  },
  {
    id: "revenue_yoy",
    label: "月營收年增率",
    group: "基本面",
    description: "最新月營收比去年同月成長（或衰退）超過某個百分比。",
    params: [
      { key: "op", label: "條件", type: "select", default: "gt", options: OP_OPTIONS },
      { key: "value", label: "百分比", type: "number", default: 20, min: -100, max: 1000, unit: "%" },
    ],
    needs: ["earnings"],
    twOnly: true,
    describe: (p) => `月營收年增率 ${opText(p.op)} ${n(p.value, 20)}%`,
    evaluate(ctx, p) {
      const v = ctx.earnings?.monthlyRevenueYoyPercent;
      if (v == null) return NO_DATA;
      return { pass: cmp(v, p.op, n(p.value, 20)), detail: `${ctx.earnings?.monthlyRevenuePeriod ?? "最新"}年增 ${fmt(v, 1)}%` };
    },
  },
  {
    id: "revenue_mom",
    label: "月營收月增率",
    group: "基本面",
    description: "最新月營收比上個月成長（或衰退）超過某個百分比。",
    params: [
      { key: "op", label: "條件", type: "select", default: "gt", options: OP_OPTIONS },
      { key: "value", label: "百分比", type: "number", default: 10, min: -100, max: 1000, unit: "%" },
    ],
    needs: ["earnings"],
    twOnly: true,
    describe: (p) => `月營收月增率 ${opText(p.op)} ${n(p.value, 10)}%`,
    evaluate(ctx, p) {
      const v = ctx.earnings?.monthlyRevenueMomPercent;
      if (v == null) return NO_DATA;
      return { pass: cmp(v, p.op, n(p.value, 10)), detail: `${ctx.earnings?.monthlyRevenuePeriod ?? "最新"}月增 ${fmt(v, 1)}%` };
    },
  },
];
