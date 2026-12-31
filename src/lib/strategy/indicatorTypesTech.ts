import { computeBollingerSeries, computeKdSeries, computeMacdSeries, computeMaSeries, computeRsiSeries } from "@/lib/indicators";
import type { IndicatorType } from "./indicatorCatalog";
import { DIR_OPTIONS, NO_DATA, OP_OPTIONS, cmp, crossedWithin, dirText, fmt, last, n, opText } from "./indicatorHelpers";

/** 參考指標定義：技術面（RSI、KD、MACD、均線、量價、突破、布林）（2026-12-31 從 indicatorCatalog.ts 拆出；INDICATOR_TYPES 依 技術面→籌碼基本面→本站 的順序合併，順序即畫面順序）。 */
export const TECH_INDICATOR_TYPES: IndicatorType[] = [
  {
    id: "rsi",
    label: "RSI 強弱指標",
    group: "技術面",
    description: "RSI 低於 30 常視為超賣（可能反彈），高於 70 常視為超買（可能回檔）。券商 Wilder 算法。",
    params: [
      { key: "period", label: "天數", type: "number", default: 14, min: 2, max: 60 },
      { key: "op", label: "條件", type: "select", default: "lt", options: OP_OPTIONS },
      { key: "value", label: "數值", type: "number", default: 30, min: 0, max: 100 },
    ],
    needs: ["candles"],
    describe: (p) => `RSI(${n(p.period, 14)}) ${opText(p.op)} ${n(p.value, 30)}`,
    evaluate(ctx, p) {
      const v = last(computeRsiSeries(ctx.candles, n(p.period, 14)))?.value;
      if (v == null) return NO_DATA;
      return { pass: cmp(v, p.op, n(p.value, 30)), detail: `RSI(${n(p.period, 14)})＝${fmt(v, 1)}` };
    },
  },
  {
    id: "rsi_cross",
    label: "RSI 穿越門檻（超賣反彈／超買回落）",
    group: "技術面",
    description:
      "RSI 由下往上穿越門檻（例如曾低於 30、最近重新站上 30＝超賣反彈），或由上往下跌破門檻（例如從 70 以上回落＝超買回落）。跟「RSI 強弱指標」不同：那個只看現在的數值，這個看「剛剛穿越」這件事。建議搭配止跌或趨勢條件，避免只因 RSI 穿越就進場。",
    params: [
      { key: "period", label: "RSI 天數", type: "number", default: 14, min: 2, max: 60 },
      { key: "dir", label: "方向", type: "select", default: "up", options: [{ value: "up", label: "由下往上穿越（超賣反彈）" }, { value: "down", label: "由上往下跌破（超買回落）" }] },
      { key: "level", label: "門檻", type: "number", default: 30, min: 1, max: 99 },
      { key: "within", label: "最近幾天內", type: "number", default: 5, min: 1, max: 20 },
    ],
    needs: ["candles"],
    describe: (p) =>
      p.dir === "down"
        ? `RSI(${n(p.period, 14)}) 由上往下跌破 ${n(p.level, 30)}（${n(p.within, 5)} 天內）`
        : `RSI(${n(p.period, 14)}) 曾低於 ${n(p.level, 30)} 後重新站上（${n(p.within, 5)} 天內）`,
    evaluate(ctx, p) {
      const series = computeRsiSeries(ctx.candles, n(p.period, 14));
      if (series.length < 2) return NO_DATA;
      const level = n(p.level, 30);
      const start = Math.max(1, series.length - n(p.within, 5));
      let crossed = false;
      for (let i = start; i < series.length; i++) {
        const prev = series[i - 1].value;
        const cur = series[i].value;
        if (p.dir === "down" ? prev >= level && cur < level : prev < level && cur >= level) crossed = true;
      }
      return { pass: crossed, detail: `RSI(${n(p.period, 14)})＝${fmt(series[series.length - 1].value, 1)}、前一日＝${fmt(series[series.length - 2].value, 1)}` };
    },
  },
  {
    id: "kd_cross",
    label: "KD 交叉",
    group: "技術面",
    description: "K 線穿越 D 線。黃金交叉常視為轉強、死亡交叉常視為轉弱。可限制只在低檔（K 低於某值）的黃金交叉才算。",
    params: [
      { key: "dir", label: "方向", type: "select", default: "golden", options: DIR_OPTIONS },
      { key: "within", label: "最近幾天內", type: "number", default: 3, min: 1, max: 20 },
      { key: "kLimit", label: "K 值限制（0＝不限；黃金交叉時 K 要低於、死亡交叉時 K 要高於）", type: "number", default: 0, min: 0, max: 100 },
    ],
    needs: ["candles"],
    describe: (p) =>
      `KD ${dirText(p.dir)}（${n(p.within, 3)} 天內${n(p.kLimit, 0) ? `，K ${p.dir === "dead" ? "高於" : "低於"} ${n(p.kLimit, 0)}` : ""}）`,
    evaluate(ctx, p) {
      const kd = computeKdSeries(ctx.candles);
      const crossed = crossedWithin(kd.k, kd.d, p.dir, n(p.within, 3));
      const k = last(kd.k)?.value;
      const d = last(kd.d)?.value;
      if (crossed == null || k == null || d == null) return NO_DATA;
      const limit = n(p.kLimit, 0);
      const zoneOk = !limit || (p.dir === "dead" ? k > limit : k < limit);
      return { pass: crossed && zoneOk, detail: `K＝${fmt(k, 1)}、D＝${fmt(d, 1)}` };
    },
  },
  {
    id: "macd_cross",
    label: "MACD 交叉",
    group: "技術面",
    description: "DIF（快線）穿越 DEA（訊號線）。黃金交叉常視為多方動能轉強。參數 12/26/9。",
    params: [
      { key: "dir", label: "方向", type: "select", default: "golden", options: DIR_OPTIONS },
      { key: "within", label: "最近幾天內", type: "number", default: 3, min: 1, max: 20 },
    ],
    needs: ["candles"],
    describe: (p) => `MACD ${dirText(p.dir)}（${n(p.within, 3)} 天內）`,
    evaluate(ctx, p) {
      const m = computeMacdSeries(ctx.candles);
      const crossed = crossedWithin(m.macd, m.signal, p.dir, n(p.within, 3));
      const dif = last(m.macd)?.value;
      const dea = last(m.signal)?.value;
      if (crossed == null || dif == null || dea == null) return NO_DATA;
      return { pass: crossed, detail: `DIF＝${fmt(dif)}、DEA＝${fmt(dea)}` };
    },
  },
  {
    id: "ma_cross",
    label: "均線交叉",
    group: "技術面",
    description: "短天期均線穿越長天期均線，例如 5 日線向上穿越 20 日線（黃金交叉）。",
    params: [
      { key: "short", label: "短天期", type: "number", default: 5, min: 2, max: 120 },
      { key: "long", label: "長天期", type: "number", default: 20, min: 3, max: 240 },
      { key: "dir", label: "方向", type: "select", default: "golden", options: DIR_OPTIONS },
      { key: "within", label: "最近幾天內", type: "number", default: 3, min: 1, max: 20 },
    ],
    needs: ["candles"],
    describe: (p) => `${n(p.short, 5)} 日線與 ${n(p.long, 20)} 日線${dirText(p.dir)}（${n(p.within, 3)} 天內）`,
    evaluate(ctx, p) {
      const s = computeMaSeries(ctx.candles, n(p.short, 5));
      const l = computeMaSeries(ctx.candles, n(p.long, 20));
      const crossed = crossedWithin(s, l, p.dir, n(p.within, 3));
      if (crossed == null) return NO_DATA;
      return { pass: crossed, detail: `MA${n(p.short, 5)}＝${fmt(last(s)!.value)}、MA${n(p.long, 20)}＝${fmt(last(l)!.value)}` };
    },
  },
  {
    id: "ma_alignment",
    label: "均線多頭排列",
    group: "技術面",
    description:
      "短、中、長三條均線由上到下依序排列（例如 5 日線 > 20 日線 > 60 日線）代表多頭排列，趨勢向上；可再要求中天期均線本身向上（跟幾天前比較）。均線有落後性，排列成形時股價可能已經漲了一段。",
    params: [
      { key: "short", label: "短天期", type: "number", default: 5, min: 2, max: 60 },
      { key: "mid", label: "中天期", type: "number", default: 20, min: 3, max: 120 },
      { key: "long", label: "長天期", type: "number", default: 60, min: 4, max: 240 },
      { key: "slopeDays", label: "中天期均線需向上（跟幾天前比，0＝不要求）", type: "number", default: 3, min: 0, max: 20 },
    ],
    needs: ["candles"],
    describe: (p) =>
      `均線多頭排列（${n(p.short, 5)} 日線 > ${n(p.mid, 20)} 日線 > ${n(p.long, 60)} 日線${n(p.slopeDays, 3) > 0 ? `，${n(p.mid, 20)} 日線向上` : ""}）`,
    evaluate(ctx, p) {
      const s = last(computeMaSeries(ctx.candles, n(p.short, 5)))?.value;
      const midSeries = computeMaSeries(ctx.candles, n(p.mid, 20));
      const m = last(midSeries)?.value;
      const l = last(computeMaSeries(ctx.candles, n(p.long, 60)))?.value;
      if (s == null || m == null || l == null) return NO_DATA;
      const slope = n(p.slopeDays, 3);
      let up = true;
      if (slope > 0) {
        const before = midSeries[midSeries.length - 1 - slope]?.value;
        if (before == null) return NO_DATA;
        up = m > before;
      }
      return {
        pass: s > m && m > l && up,
        detail: `MA${n(p.short, 5)}＝${fmt(s)}、MA${n(p.mid, 20)}＝${fmt(m)}、MA${n(p.long, 60)}＝${fmt(l)}${slope > 0 ? `（中天期線${up ? "向上" : "未向上"}）` : ""}`,
      };
    },
  },
  {
    id: "price_vs_ma",
    label: "股價與均線",
    group: "技術面",
    description: "收盤價在某條均線之上（偏多）或之下（偏空）。",
    params: [
      { key: "period", label: "均線天數", type: "number", default: 20, min: 2, max: 240 },
      { key: "op", label: "位置", type: "select", default: "gt", options: [{ value: "gt", label: "在均線之上" }, { value: "lt", label: "在均線之下" }] },
    ],
    needs: ["candles"],
    describe: (p) => `收盤價${p.op === "lt" ? "在" : "站上"} ${n(p.period, 20)} 日線${p.op === "lt" ? "之下" : ""}`,
    evaluate(ctx, p) {
      const ma = last(computeMaSeries(ctx.candles, n(p.period, 20)))?.value;
      const close = last(ctx.candles)?.close;
      if (ma == null || close == null) return NO_DATA;
      return { pass: cmp(close, p.op, ma), detail: `收盤 ${fmt(close)}、MA${n(p.period, 20)}＝${fmt(ma)}` };
    },
  },
  {
    id: "volume_surge",
    label: "成交量放大",
    group: "技術面",
    description: "今日成交量是過去 N 日平均量的幾倍以上（爆量）。",
    params: [
      { key: "period", label: "平均天數", type: "number", default: 20, min: 2, max: 120 },
      { key: "multiple", label: "倍數", type: "number", default: 2, min: 1, max: 20, step: 0.1 },
    ],
    needs: ["candles"],
    describe: (p) => `成交量 ≥ ${n(p.period, 20)} 日均量 ${n(p.multiple, 2)} 倍`,
    evaluate(ctx, p) {
      const period = n(p.period, 20);
      const c = ctx.candles;
      if (c.length < period + 1) return NO_DATA;
      const today = c[c.length - 1].volume ?? 0;
      const avg = c.slice(-period - 1, -1).reduce((a, x) => a + (x.volume ?? 0), 0) / period;
      if (!avg) return NO_DATA;
      return { pass: today >= avg * n(p.multiple, 2), detail: `今日量為均量 ${fmt(today / avg, 1)} 倍` };
    },
  },
  {
    id: "price_change",
    label: "N 日漲跌幅",
    group: "技術面",
    description: "最近 N 個交易日的漲跌幅高於或低於某個百分比。",
    params: [
      { key: "days", label: "天數", type: "number", default: 5, min: 1, max: 120 },
      { key: "op", label: "條件", type: "select", default: "gt", options: OP_OPTIONS },
      { key: "pct", label: "百分比", type: "number", default: 5, min: -100, max: 500, unit: "%" },
    ],
    needs: ["candles"],
    describe: (p) => `${n(p.days, 5)} 日漲跌幅 ${opText(p.op)} ${n(p.pct, 5)}%`,
    evaluate(ctx, p) {
      const days = n(p.days, 5);
      const c = ctx.candles;
      if (c.length < days + 1) return NO_DATA;
      const chg = (c[c.length - 1].close / c[c.length - 1 - days].close - 1) * 100;
      return { pass: cmp(chg, p.op, n(p.pct, 5)), detail: `${days} 日漲跌 ${fmt(chg, 1)}%` };
    },
  },
  {
    id: "breakout",
    label: "突破新高／跌破新低",
    group: "技術面",
    description: "收盤價創 N 日新高（突破）或跌破 N 日新低。",
    params: [
      { key: "days", label: "天數", type: "number", default: 20, min: 5, max: 240 },
      { key: "dir", label: "方向", type: "select", default: "high", options: [{ value: "high", label: "創新高" }, { value: "low", label: "創新低" }] },
    ],
    needs: ["candles"],
    describe: (p) => `收盤創 ${n(p.days, 20)} 日${p.dir === "low" ? "新低" : "新高"}`,
    evaluate(ctx, p) {
      const days = n(p.days, 20);
      const c = ctx.candles;
      if (c.length < days + 1) return NO_DATA;
      const prior = c.slice(-days - 1, -1).map((x) => x.close);
      const close = c[c.length - 1].close;
      const hit = p.dir === "low" ? close < Math.min(...prior) : close > Math.max(...prior);
      return { pass: hit, detail: `收盤 ${fmt(close)}，前 ${days} 日區間 ${fmt(Math.min(...prior))}～${fmt(Math.max(...prior))}` };
    },
  },
  {
    id: "bollinger",
    label: "布林通道",
    group: "技術面",
    description: "收盤價跌破下軌（超跌）或突破上軌（強勢／過熱）。參數 20 日、2 倍標準差。",
    params: [
      { key: "pos", label: "位置", type: "select", default: "below", options: [{ value: "below", label: "跌破下軌" }, { value: "above", label: "突破上軌" }] },
    ],
    needs: ["candles"],
    describe: (p) => `布林通道${p.pos === "above" ? "突破上軌" : "跌破下軌"}`,
    evaluate(ctx, p) {
      const b = computeBollingerSeries(ctx.candles);
      const up = last(b.upper)?.value;
      const lo = last(b.lower)?.value;
      const close = last(ctx.candles)?.close;
      if (up == null || lo == null || close == null) return NO_DATA;
      return { pass: p.pos === "above" ? close > up : close < lo, detail: `收盤 ${fmt(close)}，通道 ${fmt(lo)}～${fmt(up)}` };
    },
  },
];
