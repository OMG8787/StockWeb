import { getIndices } from "@/lib/data/marketIndices";
import { getMarketHistory, getTaiexDailyCloses } from "@/lib/data/marketHistory";
import type { DailyClose } from "@/lib/data/marketHistoryStats";
import { getMarketMarginTotals, type MarketMarginTotals } from "@/lib/data/chipsRatios";
import { getLatestMarketBreadth, type MarketBreadth } from "@/lib/data/marketBreadth";
import { peekTechnicalScreen, type TechScreenItem } from "@/lib/data/techScreen";
import { getFuturesPositioning, getPutCallHistory, recordRetailRatio, type FuturesPositioning, type PutCallDay } from "@/lib/data/taifexOpenData";
import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import type { IndexQuote } from "@/lib/data/types";
import {
  BREADTH_DIVERGENCE_GAP,
  FOREIGN_TX_CHANGE_FULL_SCALE,
  INDEX_CHANGE_FULL_SCALE_PCT,
  MARKET_INST_5D_FULL_SCALE_YI,
  MARKET_INST_DAY_FULL_SCALE_YI,
  MARKET_MARGIN_5D_FULL_SCALE_PCT,
  MARKET_MARGIN_USE_SCORE_PER_PCT,
  MARKET_SHORT_TO_MARGIN_SCORE_PER_PCT,
  RETAIL_RATIO_FULL_SCALE,
  averageScores,
  fmtNum,
  linearScore,
  makeGauge,
  marketMascot,
  percentileRank,
  retailLongShortRatio,
  round1,
  signed,
  taipeiStamp,
  usageScore,
} from "./score";
import { gaugeImpact } from "@/lib/global/fundFlow";
import type { Gauge, GaugeComponent, MarketDashboard } from "./types";

/**
 * 市場儀表板（大盤總覽）：恐懼指數、散戶指數、主力動向、融資／融券使用率、大盤指數＋吉祥物。
 * 唯一入口 getMarketDashboard()；/api/indicators/market、首頁儀表板都讀這一份。
 * 分數、等級、解說句全部由程式算好（score.ts 刻度），畫面與 AI 只呈現。
 */

/** 重的部分（恐懼、散戶、主力、融資券）快取 5 分鐘；有任一儀表暫缺只快取 60 秒。 */
const MARKET_TTL_MS = 5 * 60_000;
const MARKET_DEGRADED_TTL_MS = 60_000;
/** 每一段資料最多等多久（冷快取時 P/C 比要逐月查官網），超過就當這段暫缺（背景仍會跑完寫進快取）。 */
const PART_BUDGET_MS = 12_000;

function withBudget<T>(p: Promise<T>, fallback: T, ms = PART_BUDGET_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.catch(() => fallback),
    new Promise<T>((resolve) => (timer = setTimeout(() => resolve(fallback), ms))),
  ]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// 恐懼指數（純函式，有測試）
// ---------------------------------------------------------------------------

export const MOMENTUM_MA_DAYS = 125;
export const VOLATILITY_DAYS = 20;
/** P/C 比用 5 日平均（仿 CNN Fear & Greed）。 */
export const PUT_CALL_AVG_DAYS = 5;

/** 收盤相對 n 日均線的偏離（%）序列（只含算得出均線的日子）。 */
export function maDeviationSeries(closes: number[], n: number): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= n) sum -= closes[i - n];
    if (i >= n - 1) out.push((closes[i] / (sum / n) - 1) * 100);
  }
  return out;
}

/** 近 n 日日報酬標準差年化（%）序列。 */
export function volatilitySeries(closes: number[], n: number): number[] {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]));
  const out: number[] = [];
  for (let i = n; i <= rets.length; i++) {
    const w = rets.slice(i - n, i);
    const mean = w.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
    out.push(sd * Math.sqrt(252) * 100);
  }
  return out;
}

export function movingAverage(values: number[], n: number): number[] {
  const out: number[] = [];
  for (let i = n - 1; i < values.length; i++) out.push(values.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n);
  return out;
}

export interface FearInputs {
  closes: DailyClose[];
  breadth: MarketBreadth | null;
  /** 技術篩選快照（成交金額前 120 檔，含 aboveMa20）；沒有就空陣列 */
  screen: Array<Pick<TechScreenItem, "state">>;
  putCall: PutCallDay[];
  /** 上市融資餘額（億元，新到舊；getMarketHistory().margin） */
  marginNewestFirst: Array<{ date: string; balance: number }>;
}

/** 組成的 label 常數（背離判斷用）。 */
export const FEAR_LABEL_MOMENTUM = `股價動能（加權相對 ${MOMENTUM_MA_DAYS} 日均線）`;
export const FEAR_LABEL_BREADTH = "市場廣度（上市股票漲跌家數）";
export const FEAR_LABEL_MA20 = "市場寬度（成交金額前 120 檔站上 20 日均線比例）";

export function fearComponents(input: FearInputs): GaugeComponent[] {
  const closes = input.closes.map((c) => c.close).filter((c) => c > 0);

  const dev = maDeviationSeries(closes, MOMENTUM_MA_DAYS);
  const lastDev = dev[dev.length - 1];
  const momentum: GaugeComponent = {
    label: FEAR_LABEL_MOMENTUM,
    score: lastDev != null ? percentileRank(dev, lastDev) : null,
    text: lastDev != null ? `${lastDev >= 0 ? "高於" : "低於"}均線 ${Math.abs(lastDev).toFixed(1)}%（近 1 年百分位）` : "資料暫缺",
  };

  const vol = volatilitySeries(closes, VOLATILITY_DAYS);
  const lastVol = vol[vol.length - 1];
  const volPct = lastVol != null ? percentileRank(vol, lastVol) : null;
  const volatility: GaugeComponent = {
    label: `波動度（${VOLATILITY_DAYS} 日，越高越恐懼）`,
    score: volPct != null ? round1(100 - volPct) : null,
    text: lastVol != null ? `年化波動 ${lastVol.toFixed(1)}%（近 1 年百分位 ${volPct ?? "—"}）` : "資料暫缺",
  };

  const b = input.breadth;
  const breadthTotal = b ? b.up + b.down : 0;
  const breadth: GaugeComponent = {
    label: FEAR_LABEL_BREADTH,
    score: b && breadthTotal > 0 ? round1((b.up / breadthTotal) * 100) : null,
    text: b ? `${b.date.slice(5)} 上漲 ${fmtNum(b.up)}／下跌 ${fmtNum(b.down)}（漲停 ${b.limitUp}、跌停 ${b.limitDown}）` : "資料暫缺",
  };

  const flags = input.screen.map((s) => s.state.aboveMa20).filter((v): v is boolean => v != null);
  const above = flags.filter(Boolean).length;
  const ma20: GaugeComponent = {
    label: FEAR_LABEL_MA20,
    score: flags.length >= 30 ? round1((above / flags.length) * 100) : null,
    text: flags.length >= 30 ? `${above}／${flags.length} 檔站上 20 日均線` : "資料暫缺",
  };

  const pcAvg = movingAverage(input.putCall.map((d) => d.volumeRatio), PUT_CALL_AVG_DAYS);
  const lastPc = pcAvg[pcAvg.length - 1];
  const pcPct = lastPc != null ? percentileRank(pcAvg, lastPc) : null;
  const lastDay = input.putCall[input.putCall.length - 1];
  const putCall: GaugeComponent = {
    label: `選擇權 Put/Call（${PUT_CALL_AVG_DAYS} 日均成交量比，越高越恐懼）`,
    score: pcPct != null ? round1(100 - pcPct) : null,
    text:
      lastPc != null && lastDay
        ? `${PUT_CALL_AVG_DAYS} 日均 ${lastPc.toFixed(1)}%（${lastDay.date.slice(5)} 當日 ${lastDay.volumeRatio}%、未平倉比 ${lastDay.oiRatio}%；近 ${pcAvg.length} 日百分位）`
        : "資料暫缺",
  };

  const m = input.marginNewestFirst;
  const m5 = m.length >= 6 && m[5].balance > 0 ? ((m[0].balance - m[5].balance) / m[5].balance) * 100 : null;
  const margin: GaugeComponent = {
    label: "融資餘額近 5 日變化（上市）",
    score: m5 != null ? linearScore(m5, MARKET_MARGIN_5D_FULL_SCALE_PCT) : null,
    text: m5 != null ? `${signed(m5, 2)}%（${fmtNum(m[0].balance, 0)} 億；固定刻度 ±${MARKET_MARGIN_5D_FULL_SCALE_PCT}%）` : "資料暫缺",
  };

  return [momentum, volatility, breadth, ma20, putCall, margin];
}

/**
 * 指數動能與市場寬度背離（台積電權重逾四成，加權指數容易被少數權值股拉動）：
 * 動能分數與寬度（漲跌家數、站上均線比例的平均）相差 ≥ BREADTH_DIVERGENCE_GAP 時回一句提醒，否則 null。
 */
export function breadthDivergenceNote(components: GaugeComponent[]): string | null {
  const momentum = components.find((c) => c.label === FEAR_LABEL_MOMENTUM)?.score;
  const width = averageScores(components.filter((c) => c.label === FEAR_LABEL_BREADTH || c.label === FEAR_LABEL_MA20));
  if (momentum == null || width == null || Math.abs(momentum - width) < BREADTH_DIVERGENCE_GAP) return null;
  return momentum > width
    ? "指數強、多數個股弱（寬度背離）：可能是少數權值股（如台積電）撐盤，指數看起來比實際氣氛樂觀"
    : "指數弱、多數個股強（寬度背離）：權值股拖累指數，實際個股氣氛比指數好";
}

const FEAR_SUMMARY: Record<string, string> = {
  極低: "極度恐懼：大家都很怕，歷史上常是逆勢分批布局的觀察點",
  偏低: "偏恐懼：市場保守，追高的人少",
  中性: "中性：恐懼與貪婪大致平衡",
  偏高: "偏貪婪：氣氛熱絡，留意追高風險",
  極高: "極度貪婪：市場過熱，歷史上常是要開始保守的時候",
};

export function fearGauge(input: FearInputs): Gauge {
  const components = fearComponents(input);
  const g = makeGauge({
    key: "fear",
    label: "恐懼指數",
    score: averageScores(components),
    summary: "",
    asOf: input.closes[input.closes.length - 1]?.date ?? null,
    frequency: "每日",
    source: "本站計算（證交所、期交所、Yahoo 加權日K）",
    components,
  });
  const divergence = breadthDivergenceNote(components);
  g.summary = g.level ? `${FEAR_SUMMARY[g.level]}（0＝極度恐懼、100＝極度貪婪）${divergence ? `；${divergence}` : ""}` : "資料暫缺";
  return g;
}

// ---------------------------------------------------------------------------
// 散戶指數（小台／微台散戶多空比）
// ---------------------------------------------------------------------------

function retailComponent(label: string, pos: FuturesPositioning["mtx"] | undefined): GaugeComponent {
  const ratio = pos ? retailLongShortRatio(pos.institutionalNetOI, pos.totalOI) : null;
  return {
    label,
    score: ratio != null ? linearScore(ratio, RETAIL_RATIO_FULL_SCALE) : null,
    text:
      ratio != null && pos?.totalOI != null
        ? `${signed(ratio, 2)}%（法人淨未平倉 ${signed(pos.institutionalNetOI)} 口／總未平倉 ${fmtNum(pos.totalOI)} 口）`
        : "資料暫缺",
  };
}

export function retailGauge(pos: FuturesPositioning | null, prevMtx: number | null | undefined): Gauge {
  const mtx = pos?.mtx ? retailLongShortRatio(pos.mtx.institutionalNetOI, pos.mtx.totalOI) : null;
  const components = [retailComponent("小台散戶多空比", pos?.mtx ?? undefined), retailComponent("微台散戶多空比", pos?.tmf ?? undefined)];
  const score = averageScores(components);
  const tilt = score == null ? "" : score > 60 ? "散戶偏多" : score < 40 ? "散戶偏空" : "散戶多空大致平衡";
  const contrarian = score == null ? "" : score > 60 ? "反向指標偏空，留意追高" : score < 40 ? "反向指標偏多，殺低要小心" : "反向指標沒有明顯訊號";
  const g = makeGauge({
    key: "retail",
    label: "散戶指數",
    score,
    summary: score == null ? "資料暫缺" : `${tilt}：${contrarian}（散戶多空比＝−法人淨未平倉÷總未平倉；50＝中性，是反向指標）`,
    asOf: pos?.date ?? null,
    frequency: "每日",
    source: "期交所（三大法人期貨、每日行情）",
    components,
  });
  if (mtx != null) g.raw = { value: mtx, unit: "%", text: `小台散戶多空比 ${signed(mtx, 2)}%` };
  if (mtx != null && prevMtx != null) {
    const d = Math.round((mtx - prevMtx) * 100) / 100;
    g.change = { value: d, text: `較前一交易日 ${signed(d, 2)} 個百分點` };
  }
  return g;
}

// ---------------------------------------------------------------------------
// 主力動向（大盤）
// ---------------------------------------------------------------------------

export function marketMainForceGauge(
  institutionalNewestFirst: Array<{ date: string; total: number; foreign: number }>,
  pos: FuturesPositioning | null
): Gauge {
  const inst = institutionalNewestFirst;
  const day = inst[0];
  const sum5 = inst.length >= 5 ? Math.round(inst.slice(0, 5).reduce((s, d) => s + d.total, 0) * 100) / 100 : null;
  const tx = pos?.tx;
  const components: GaugeComponent[] = [
    {
      label: "三大法人現貨買賣超（最新一日）",
      score: day ? linearScore(day.total, MARKET_INST_DAY_FULL_SCALE_YI) : null,
      text: day ? `${day.date.slice(5)} 合計 ${signed(day.total, 1)} 億（外資 ${signed(day.foreign, 1)} 億）` : "資料暫缺",
    },
    {
      label: "三大法人現貨買賣超（近 5 日合計）",
      score: sum5 != null ? linearScore(sum5, MARKET_INST_5D_FULL_SCALE_YI) : null,
      text: sum5 != null ? `${signed(sum5, 1)} 億` : "資料暫缺",
    },
    {
      label: "外資台指期淨未平倉變化（單日）",
      score: tx ? linearScore(tx.foreignNetChange, FOREIGN_TX_CHANGE_FULL_SCALE) : null,
      text: tx
        ? `${signed(tx.foreignNetChange)} 口（${pos!.date.slice(5)} 淨未平倉 ${signed(tx.foreignNetOI)} 口，${tx.foreignNetOI >= 0 ? "淨多單" : "淨空單"}）`
        : "資料暫缺",
    },
  ];
  const score = averageScores(components);
  const g = makeGauge({
    key: "mainForce",
    label: "主力動向",
    score,
    summary:
      score == null
        ? "資料暫缺"
        : `${score > 60 ? "法人偏買，主力偏多" : score < 40 ? "法人偏賣，主力偏空" : "法人買賣互見，主力方向不明"}（三大法人現貨＋外資台指期推估；不是券商分點資料）`,
    asOf: day?.date ?? pos?.date ?? null,
    frequency: "每日",
    source: "證交所三大法人買賣金額、期交所三大法人期貨",
    components,
  });
  if (day) g.raw = { value: day.total, unit: "億元", text: `三大法人 ${signed(day.total, 1)} 億` };
  return g;
}

// ---------------------------------------------------------------------------
// 融資／融券使用率（全市場）
// ---------------------------------------------------------------------------

function changeOf(now: number, prev: number | undefined): Gauge["change"] | undefined {
  if (prev == null) return undefined;
  const d = Math.round((now - prev) * 100) / 100;
  return { value: d, text: `較前一交易日 ${signed(d, 2)} 個百分點` };
}

export function marketMarginGauges(t: MarketMarginTotals | null): Gauge[] {
  const asOf = t?.date ?? null;
  const source = "證交所、櫃買中心融資融券餘額（全市場加總）";
  const marginUse = makeGauge({
    key: "marginUse",
    label: "融資使用率",
    score: t ? usageScore(t.marginUtilizationPercent, MARKET_MARGIN_USE_SCORE_PER_PCT) : null,
    summary: t
      ? `全市場融資餘額 ${fmtNum(t.marginBalance)} 張 ÷ 限額 ${fmtNum(t.marginQuota)} 張（${fmtNum(t.count)} 檔）；越高代表散戶槓桿越重`
      : "資料暫缺",
    asOf,
    frequency: "每日",
    source,
  });
  if (t) {
    marginUse.raw = { value: t.marginUtilizationPercent, unit: "%", text: `${t.marginUtilizationPercent.toFixed(2)}%` };
    const c = changeOf(t.marginUtilizationPercent, t.prevMarginUtilizationPercent);
    if (c) marginUse.change = c;
  }
  // 大盤融券使用率極低（沒有鑑別度），分數與主數字改用券資比；融券使用率寫在說明裡。
  const sm = t?.shortToMarginPercent ?? null;
  const su = t?.shortUtilizationPercent ?? null;
  const shortUse = makeGauge({
    key: "shortUse",
    label: "券資比",
    score: sm != null ? usageScore(sm, MARKET_SHORT_TO_MARGIN_SCORE_PER_PCT) : null,
    summary:
      t && sm != null
        ? `全市場融券 ${fmtNum(t.shortBalance)} 張 ÷ 融資 ${fmtNum(t.marginBalance)} 張；融券使用率 ${su?.toFixed(2) ?? "—"}%（券資比高＝放空多，可能有軋空行情）`
        : "資料暫缺",
    asOf,
    frequency: "每日",
    source,
  });
  if (t && sm != null) shortUse.raw = { value: sm, unit: "%", text: `券資比 ${sm.toFixed(2)}%` };
  return [marginUse, shortUse];
}

// ---------------------------------------------------------------------------
// 大盤指數（直接用 getIndices() 的加權指數）
// ---------------------------------------------------------------------------

export function indexGauge(taiex: IndexQuote | undefined): Gauge {
  if (!taiex) {
    return makeGauge({ key: "index", label: "大盤指數", score: null, summary: "資料暫缺", asOf: null, frequency: "即時", source: "證交所" });
  }
  const g = makeGauge({
    key: "index",
    label: "大盤指數",
    score: linearScore(taiex.changePercent, INDEX_CHANGE_FULL_SCALE_PCT),
    summary: `加權指數 ${fmtNum(taiex.price, 2)}，${taiex.change >= 0 ? "上漲" : "下跌"} ${fmtNum(Math.abs(taiex.change), 2)} 點（${signed(taiex.changePercent, 2)}%）`,
    asOf: taipeiStamp(),
    frequency: "即時",
    source: "證交所",
  });
  g.raw = { value: taiex.price, unit: "點", text: fmtNum(taiex.price, 2) };
  g.change = { value: taiex.change, text: `${signed(taiex.change, 2)} 點（${signed(taiex.changePercent, 2)}%）` };
  return g;
}

// ---------------------------------------------------------------------------
// 組裝
// ---------------------------------------------------------------------------

async function loadHeavyGauges(): Promise<Gauge[]> {
  const closesP = withBudget(getTaiexDailyCloses(), [] as DailyClose[]);
  const breadthP = closesP.then((closes) => withBudget(getLatestMarketBreadth(closes.map((c) => c.date).reverse()), null));
  const [closes, history, breadth, screen, putCall, positioning, totals] = await Promise.all([
    closesP,
    withBudget(getMarketHistory(), null),
    breadthP,
    // 技術篩選快照由 warm-cache 每 30 分鐘預熱；只讀新鮮的那份、不觸發重算（沒有就寬度組成暫缺），不另打大量請求。
    withBudget(peekTechnicalScreen("TW"), [] as TechScreenItem[], 3000),
    withBudget(getPutCallHistory(), [] as PutCallDay[]),
    withBudget(getFuturesPositioning(), null),
    withBudget(getMarketMarginTotals(), null),
  ]);

  let prevMtx: number | null | undefined;
  if (positioning?.mtx) {
    const mtx = retailLongShortRatio(positioning.mtx.institutionalNetOI, positioning.mtx.totalOI);
    const tmf = positioning.tmf ? retailLongShortRatio(positioning.tmf.institutionalNetOI, positioning.tmf.totalOI) : null;
    prevMtx = (await recordRetailRatio({ date: positioning.date, mtx, tmf }).catch(() => undefined))?.mtx;
  }

  return [
    fearGauge({ closes, breadth, screen, putCall, marginNewestFirst: history?.margin ?? [] }),
    retailGauge(positioning, prevMtx),
    marketMainForceGauge(history?.institutional ?? [], positioning),
    ...marketMarginGauges(totals),
  ];
}

function getHeavyGauges(): Promise<Gauge[]> {
  return cachedWithDegradedPredicate(
    // v1：2026-12-24 首版
    "indicators:market:v1",
    MARKET_TTL_MS,
    MARKET_DEGRADED_TTL_MS,
    // 只有整個儀表暫缺才算降級（寬度組成要等技術篩選快照，常態會有一段時間暫缺，不因此每分鐘重算）。
    (gauges) => gauges.some((g) => g.score == null),
    loadHeavyGauges
  );
}

/**
 * 市場儀表板（唯一入口）。永遠不會 throw：抓不到的儀表 score＝null、summary「資料暫缺」。
 * 大盤指數每次即時組（getIndices 自己有 60 秒快取），其餘 5 分鐘快取。
 */
export async function getMarketDashboard(): Promise<MarketDashboard> {
  const [heavy, indices] = await Promise.all([
    getHeavyGauges().catch(() => [] as Gauge[]),
    withBudget(getIndices(), [] as IndexQuote[], 8000),
  ]);
  const taiex = indices.find((i) => i.symbol === "TAIEX");
  const gauges = [...heavy, indexGauge(taiex)].map((g) => {
    const impact = gaugeImpact(g);
    return impact ? { ...g, impact } : g;
  });
  const fear = gauges.find((g) => g.key === "fear")?.score ?? null;
  return {
    market: "TW",
    generatedAt: new Date().toISOString(),
    gauges,
    mascot: marketMascot(fear, taiex?.changePercent ?? null),
  };
}
