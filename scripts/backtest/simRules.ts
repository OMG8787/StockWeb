/**
 * AI 模擬組合「規則差異」回測（2026-12-28 使用者：拿別人的〈建議卡與 AI 模擬組合：完整運作規則〉跟本站比，
 * 「你先把不相同的都跑回測看看，然後將結果寫在布告欄上」；只回測、不改正式站，使用者看完再決定）。
 *
 *   npx tsx scripts/backtest/simRulesFetch.ts   # 一次性：00632R、00631L、長期加權指數
 *   npx tsx scripts/backtest/simRules.ts [is|oos|both]
 *
 * 評等資料沿用 recQuality.ts 的 loadPeriod()（正式評等核心 computeRatingCore、單日籌碼、連續 2 日確認、正式排序 selectPickGroups），
 * 在上面跑「固定資金 100 萬的組合帳本」：第 t 日收盤後決策、第 t+1 日開盤成交（停損與保護線在收盤檢查、收盤成交）。
 *
 * 基準 B0＝本站現行 AI 模擬組合（src/lib/simPortfolio/rules.ts）：候選＝當日名單前 5 檔（大盤 < MA60 名單清空）、
 * 最多 6 檔×淨值 15%、單檔上限 20%、加碼 5%、最小 2 萬；出場價＝買進時的近端停損（computeHoldingStop）固定不動；
 * 評等「建議出場」全賣、「建議減碼」賣一半（一次）；停利紀律（買進後最高賺 ≥8%、又跌回成本以下）視同減碼；無期限、無冷卻。
 *
 * 每個變體只換一項（對方規則），最後 ALL 是對方規則的整套近似。簡化處（都寫在報告裡）：
 *  - 對方「寬名單最多 400 檔、檢查前 30 檔」→ 本站名單最多 20 檔，A1／A2 用前 20 檔。
 *  - 對方期限「到期仍在名單＝續抱、超過 10% 部分賣掉」→ 只做續抱，不做部分賣出。
 *  - 對方弱市「跌破 20 日線停補位、等站回 5 日線最多 10 天」→ M1 簡化為「前一日加權 < MA20 不買新股、不加碼」。
 *  - 對方急跌「只留 3 檔、先賣報酬最差」→ H1 照做；反向 ETF 用 00632R、槓桿用 00631L（還原權息日K）。
 *  - 一年高點只用快取裡有的日K（樣本內期初約 100 根、樣本外約 125 根，不足 250 根時用現有的）。
 * 無法回測（缺歷史資料或需要改評等核心）：營收創新高面向、估值權重 0.75、法人賣超不否決、資料過舊否決、ETF 分類規則、12 種風格。
 */
import type { Candle } from "@/lib/data/types";
import { selectPickGroups } from "@/lib/ai/actionPicks";
import { computeHoldingStop } from "@/lib/ai/holdingStop";
import { OOS, type PeriodConfig } from "./regimeConfig";
import { loadCandlesFor } from "./regimeData";
import { IS_EXT, RECENT_FROM, loadDailyChips, loadPeriod, type DayChips, type PeriodData, type Row } from "./recQuality";
import { CONSERVATIVE, type ConsParams } from "@/lib/simPortfolio/profiles";

const BUY_FEE = 0.001425;
const SELL_FEE = 0.001425;
const TAX_STOCK = 0.003;
const TAX_ETF = 0.001;
const INIT = 1_000_000;
const MIN_TRADE = 20_000;
const INVERSE = "_00632R";
const LEVER = "_00631L";

export interface Variant {
  key: string;
  note: string;
  maxPos?: number; // 6
  posPct?: number; // 0.15
  candN?: number; // 5
  stop?: "near" | "atr2" | "far";
  noRatingSell?: boolean;
  expiry?: boolean;
  protect?: boolean;
  cooldown?: boolean;
  limitBuy?: boolean;
  theirMarket?: boolean;
  hedge?: boolean;
  drop30?: boolean;
  weak3day?: boolean;
  nearHighRank?: boolean;
  instDivergence?: boolean;
  /** 保守派參數（Muse 提案回測 simProposal.ts 用）；沒給＝原本寫死的數字（跟 profiles.ts CONSERVATIVE 相同） */
  cp?: ConsParams;
}

export const VARIANTS: Variant[] = [
  { key: "B0 本站現行", note: "前5候選、6檔×15%、近端停損、評等轉弱會賣、無期限" },
  { key: "A1 10檔×10%、前20候選", note: "對方部位與候選寬度", maxPos: 10, posPct: 0.1, candN: 20 },
  { key: "A2 6檔×15%、前20候選", note: "只放寬候選", candN: 20 },
  { key: "A3 10檔×10%、前5候選", note: "只改部位", maxPos: 10, posPct: 0.1 },
  { key: "S1 停損＝買價−2×ATR", note: "對方停損", stop: "atr2" },
  { key: "S2 停損＝遠端支撐", note: "建議卡出場價（本站名單回測用的）", stop: "far" },
  { key: "E1 評等轉弱不賣", note: "只靠停損、停利紀律出場", noRatingSell: true },
  { key: "X1 20日期限＋每週延長", note: "到期不在名單就賣（大盤強再抱最多20天）", expiry: true },
  { key: "P1 獲利保護線", note: "最高賺≥15%後，跌破成本＋最高獲利30%就賣", protect: true },
  { key: "C1 停損後冷卻20日", note: "停損賣出後20個交易日不買回", cooldown: true },
  { key: "B1 掛昨日低點買", note: "開盤跌2%用開盤價、碰到用掛價、沒碰到用收盤", limitBuy: true },
  { key: "M1 對方大盤規則", note: "不套用MA60暫停；加權<MA20不買新股不加碼；弱且<MA250買1/4", theirMarket: true },
  { key: "H1 急跌避險＋急漲槓桿", note: "20日跌>5%留3檔、其餘買00632R；20日漲>5%買00631L", hedge: true },
  { key: "R1 排除離一年高點跌>30%", note: "對方否決條件", drop30: true },
  { key: "R2 大盤60日報酬<0要連3天", note: "對方確認天數", weak3day: true },
  { key: "R3 排序：接近一年高點優先", note: "對方排序（缺營收創新高）", nearHighRank: true },
  { key: "R4 法人買股價跌否決", note: "近10日法人7天以上買超且合計為正、股價跌5%以上", instDivergence: true },
  {
    key: "ALL 對方整套近似",
    note: "A1+S1+E1+X1+P1+C1+B1+M1+H1+R1+R2+R3+R4",
    maxPos: 10, posPct: 0.1, candN: 20, stop: "atr2", noRatingSell: true, expiry: true, protect: true, cooldown: true,
    limitBuy: true, theirMarket: true, hedge: true, drop30: true, weak3day: true, nearHighRank: true, instDivergence: true,
  },
];

interface Holding {
  sym: string;
  shares: number;
  cost: number; // 均價（含加碼）
  invested: number; // 投入金額（含買進手續費）
  entryK: number; // 成交日的 cal 索引
  stop: number | null;
  reduced: boolean;
  peak: number;
  segStart: number;
  expiryK: number;
  graceUntil: number | null;
  lastAddK: number;
}

interface Result {
  total: number;
  mdd: number;
  buys: number;
  closed: number;
  winRate: number;
  avgHold: number;
  exposure: number;
  hedgeDays: number;
  leverDays: number;
  /** 每個交易日收盤後的淨值（跟 dates 一一對應；依市況分開回測 regimeVariants.ts 用） */
  dates: string[];
  navs: number[];
}

function atr14(cs: Candle[], i: number): number | null {
  if (i < 15) return null;
  let s = 0;
  for (let k = i - 13; k <= i; k++) s += Math.max(cs[k].high - cs[k].low, Math.abs(cs[k].high - cs[k - 1].close), Math.abs(cs[k].low - cs[k - 1].close));
  return s / 14;
}

const maOf = (cl: number[], k: number, n: number) => (k + 1 >= n ? cl.slice(k + 1 - n, k + 1).reduce((a, b) => a + b, 0) / n : null);

export function simulate(d: PeriodData, v: Variant, from: string, to: string): Result {
  const maxPos = v.maxPos ?? 6;
  const posPct = v.posPct ?? 0.15;
  const candN = v.candN ?? 5;
  const P: ConsParams = v.cp ?? (CONSERVATIVE as ConsParams);
  const dates = d.cal.filter((x) => x >= from && x <= to);
  const idxOf = new Map<string, Map<string, number>>();
  const ix = (sym: string, date: string) => {
    let m = idxOf.get(sym);
    if (!m) {
      const cs = sym === INVERSE || sym === LEVER ? etf.get(sym)! : d.candles.get(sym)!;
      m = new Map(cs.map((c, i) => [c.time, i]));
      idxOf.set(sym, m);
    }
    return m.get(date);
  };
  const csOf = (sym: string) => (sym === INVERSE || sym === LEVER ? etf.get(sym)! : d.candles.get(sym)!);
  // 加權指數（長期版算 MA250）
  const tw = twiiOf(d.p);
  const twIdx = new Map(tw.map((c, i) => [c.time, i]));
  const twCl = tw.map((c) => c.close);
  const mkt = (date: string) => {
    const k = twIdx.get(date);
    if (k == null) return null;
    const c = twCl[k];
    return {
      close: c,
      ma5: maOf(twCl, k, 5), ma10: maOf(twCl, k, 10), ma20: maOf(twCl, k, 20), ma60: maOf(twCl, k, 60), ma250: maOf(twCl, k, 250),
      r20: k >= 20 ? (c / twCl[k - 20] - 1) * 100 : null,
      r3: k >= 3 ? (c / twCl[k - 3] - 1) * 100 : null,
      r60: k >= 60 ? (c / twCl[k - 60] - 1) * 100 : null,
    };
  };
  const chipsCache = new Map<string, DayChips[] | null>();
  const chipsOf = (sym: string) => {
    if (!chipsCache.has(sym)) chipsCache.set(sym, loadDailyChips(d.p, sym));
    return chipsCache.get(sym)!;
  };

  /** 當日名單（前 20）與候選（前 candN） */
  const listOf = (date: string): Row[] => {
    const m = mkt(date);
    let rows = d.rowsByDate.get(date) ?? [];
    if (v.drop30)
      rows = rows.filter((r) => {
        const cs = d.candles.get(r.sym)!;
        const hi = Math.max(...cs.slice(Math.max(0, r.i - 249), r.i + 1).map((c) => c.high));
        return cs[r.i].close >= hi * (1 - P.drop52wPct / 100);
      });
    if (v.weak3day && m?.r60 != null && m.r60 < 0) rows = rows.filter((r) => r.conf === "高");
    if (v.instDivergence)
      rows = rows.filter((r) => {
        const ch = chipsOf(r.sym);
        const cs = d.candles.get(r.sym)!;
        if (!ch || r.i < P.instLookback) return true;
        const last = ch.filter((x) => x.date <= date).slice(-P.instLookback);
        const buyDays = last.filter((x) => x.inst > 0).length;
        const sum = last.reduce((a, x) => a + x.inst, 0);
        const ret10 = (cs[r.i].close / cs[r.i - P.instLookback].close - 1) * 100;
        return !(last.length === P.instLookback && buyDays >= P.instBuyDays && sum > 0 && ret10 <= -P.instDivergeDropPct);
      });
    let ranked = selectPickGroups(rows.map((r) => ({ symbol: r.sym, name: r.sym, rating: r.rating, r })), Number.MAX_SAFE_INTEGER).buy.map((x) => x.r);
    if (v.nearHighRank) {
      const near = (r: Row) => {
        const cs = d.candles.get(r.sym)!;
        return cs[r.i].close / Math.max(...cs.slice(Math.max(0, r.i - 249), r.i + 1).map((c) => c.high));
      };
      ranked = ranked.map((r, k) => ({ r, k, n: near(r) })).sort((a, b) => b.n - a.n || a.k - b.k).map((x) => x.r);
    }
    const paused = !v.theirMarket && d.weak.has(date);
    return paused ? [] : ranked.slice(0, 20);
  };

  let cash = INIT;
  const hold = new Map<string, Holding>();
  const etfHold = new Map<string, { shares: number; invested: number }>();
  const cooldownUntil = new Map<string, number>();
  const lastPx = new Map<string, number>();
  const navs: number[] = [];
  let peakNav = INIT, mdd = 0, buys = 0, closed = 0, wins = 0, holdSum = 0, expSum = 0, hedgeDays = 0, leverDays = 0;
  let crash = false;
  type Pending = { kind: "sell"; sym: string; frac: number; why: string } | { kind: "buy"; sym: string; budget: number; row: Row } | { kind: "add"; sym: string; budget: number } | { kind: "etf"; sym: string; budget: number } | { kind: "etfSell"; sym: string };
  let pending: Pending[] = [];
  const realizedOf = new Map<string, number>();

  const sellAt = (h: Holding, frac: number, px: number, k: number) => {
    const sh = frac >= 1 ? h.shares : h.shares * frac;
    const gross = sh * px;
    const net = gross * (1 - SELL_FEE - TAX_STOCK);
    const costPart = h.invested * (sh / h.shares);
    cash += net;
    realizedOf.set(h.sym, (realizedOf.get(h.sym) ?? 0) + net - costPart);
    h.invested -= costPart;
    h.shares -= sh;
    if (h.shares <= 1e-9 || frac >= 1) {
      hold.delete(h.sym);
      closed++;
      if ((realizedOf.get(h.sym) ?? 0) > 0) wins++;
      realizedOf.delete(h.sym);
      holdSum += k - h.entryK;
    }
  };
  const navAt = () => {
    let s = cash;
    for (const h of hold.values()) s += h.shares * (lastPx.get(h.sym) ?? h.cost);
    for (const [sym, e] of etfHold) s += e.shares * (lastPx.get(sym) ?? 0);
    return s;
  };

  dates.forEach((date, k) => {
    const prevDate = k > 0 ? dates[k - 1] : null;
    // ── 開盤：執行前一日收盤的決策 ──
    for (const o of pending) {
      if (o.kind === "sell") {
        const h = hold.get(o.sym);
        const i = ix(o.sym, date);
        if (!h || i == null) continue;
        sellAt(h, o.frac, csOf(o.sym)[i].open, k);
        if (o.frac < 1) h.reduced = true;
      } else if (o.kind === "etfSell") {
        const e = etfHold.get(o.sym);
        const i = ix(o.sym, date);
        if (!e || i == null) continue;
        cash += e.shares * csOf(o.sym)[i].open * (1 - SELL_FEE - TAX_ETF);
        etfHold.delete(o.sym);
      }
    }
    for (const o of pending) {
      if (o.kind === "buy" || o.kind === "add") {
        const cs = csOf(o.sym);
        const i = ix(o.sym, date);
        if (i == null || !cs[i - 1]) continue;
        let px = cs[i].open;
        if (o.kind === "buy" && v.limitBuy) {
          const limit = o.row ? csOf(o.sym)[o.row.i].low : px;
          if (cs[i].open <= cs[i - 1].close * (1 - P.openDropPct / 100) || cs[i].open <= limit) px = cs[i].open;
          else if (cs[i].low <= limit) px = limit;
          else px = cs[i].close;
        }
        const budget = Math.min(o.budget, cash / (1 + BUY_FEE));
        if (budget < MIN_TRADE) continue;
        const sh = budget / px;
        cash -= budget * (1 + BUY_FEE);
        if (o.kind === "add") {
          const h = hold.get(o.sym);
          if (!h) continue;
          h.cost = (h.cost * h.shares + px * sh) / (h.shares + sh);
          h.shares += sh;
          h.invested += budget * (1 + BUY_FEE);
          h.lastAddK = k;
          continue;
        }
        const r = o.row;
        let stop: number | null;
        if (v.stop === "atr2") {
          const a = atr14(cs, r.i);
          stop = a != null ? px - P.atrMultiple * a : null;
        } else if (v.stop === "far") stop = r.farExit;
        else stop = computeHoldingStop({ candles: cs.slice(0, r.i + 1), price: cs[r.i].close, market: "TW" })?.price ?? null;
        hold.set(o.sym, { sym: o.sym, shares: sh, cost: px, invested: budget * (1 + BUY_FEE), entryK: k, stop, reduced: false, peak: px, segStart: k, expiryK: k + P.expiryDays, graceUntil: null, lastAddK: -1 });
        buys++;
      } else if (o.kind === "etf") {
        const i = ix(o.sym, date);
        if (i == null) continue;
        const px = csOf(o.sym)[i].open;
        const budget = Math.min(o.budget, cash / (1 + BUY_FEE));
        if (budget < MIN_TRADE) continue;
        cash -= budget * (1 + BUY_FEE);
        const e = etfHold.get(o.sym) ?? { shares: 0, invested: 0 };
        e.shares += budget / px;
        e.invested += budget;
        etfHold.set(o.sym, e);
      }
    }
    pending = [];

    // ── 收盤：更新價格、停損／保護線（收盤成交） ──
    for (const sym of [...hold.keys(), ...etfHold.keys()]) {
      const i = ix(sym, date);
      if (i != null) lastPx.set(sym, csOf(sym)[i].close);
    }
    const soldToday = new Set<string>();
    for (const h of [...hold.values()]) {
      const i = ix(h.sym, date);
      if (i == null) continue;
      const c = csOf(h.sym)[i];
      h.peak = Math.max(h.peak, c.high);
      let line = h.stop;
      if (v.protect && (h.peak / h.cost - 1) * 100 >= P.protectTriggerPct) {
        const pl = h.cost + P.protectKeep * (h.peak - h.cost);
        line = line == null ? pl : Math.max(line, pl);
      }
      if (line != null && c.close <= line) {
        const isStop = h.stop != null && c.close <= h.stop;
        sellAt(h, 1, c.close, k);
        soldToday.add(h.sym);
        if (v.cooldown && isStop) cooldownUntil.set(h.sym, k + P.cooldownDays);
      }
    }

    const nav = navAt();
    navs.push(nav);
    peakNav = Math.max(peakNav, nav);
    mdd = Math.min(mdd, (nav / peakNav - 1) * 100);
    let invested = 0;
    for (const h of hold.values()) invested += h.shares * (lastPx.get(h.sym) ?? h.cost);
    expSum += invested / nav;
    if (etfHold.has(INVERSE)) hedgeDays++;
    if (etfHold.has(LEVER)) leverDays++;
    if (k === dates.length - 1) return;

    // ── 收盤後決策（明天開盤成交） ──
    const m = mkt(date);
    const list = listOf(date);
    const inList = new Set(list.map((r) => r.sym));
    const willSell = new Set<string>();
    const weekEnd = !dates[k + 1] || isoWeek(dates[k + 1]) !== isoWeek(date);
    for (const h of hold.values()) {
      const i = ix(h.sym, date);
      if (i == null) continue;
      const c = csOf(h.sym)[i];
      const code = d.holdBy.get(h.sym)?.get(date);
      const takeProfit = (h.peak / h.cost - 1) * 100 >= P.takeProfitPeakPct && c.close <= h.cost;
      let sell: number | null = null;
      if (!v.noRatingSell && code === "exit") sell = 1;
      else if (!h.reduced && (takeProfit || (!v.noRatingSell && code === "reduce"))) sell = 0.5;
      if (v.expiry && sell !== 1) {
        if (weekEnd && inList.has(h.sym)) h.expiryK = Math.min(k + P.expiryDays, h.segStart + P.maxSegmentDays);
        if (h.graceUntil != null) {
          if ((m?.ma20 != null && m.close < m.ma20) || k >= h.graceUntil) sell = 1;
        } else if (k >= h.expiryK) {
          if (inList.has(h.sym)) {
            h.segStart = k;
            h.expiryK = k + P.expiryDays;
          } else if (m?.ma20 != null && m.close > m.ma20) h.graceUntil = k + P.graceDays;
          else sell = 1;
        }
      }
      if (sell != null) {
        pending.push({ kind: "sell", sym: h.sym, frac: sell, why: "" });
        if (sell >= 1) willSell.add(h.sym);
      }
    }
    // 急跌避險／急漲槓桿
    let posCap = maxPos;
    if (v.hedge && m?.r20 != null) {
      if (!crash && m.r20 < P.crashRet20Pct) crash = true;
      else if (crash && ((m.r3 != null && m.r3 >= P.reboundPct) || m.r20 >= P.crashRet20Pct)) crash = false;
      if (crash) {
        posCap = P.crashKeepPositions;
        const keep = [...hold.values()].filter((h) => !willSell.has(h.sym));
        const extra = keep.sort((a, b) => (lastPx.get(a.sym)! / a.cost) - (lastPx.get(b.sym)! / b.cost)).slice(0, Math.max(0, keep.length - P.crashKeepPositions));
        let freed = 0;
        for (const h of extra) {
          pending.push({ kind: "sell", sym: h.sym, frac: 1, why: "急跌" });
          willSell.add(h.sym);
          freed += h.shares * (lastPx.get(h.sym) ?? h.cost);
        }
        if (freed > 0) pending.push({ kind: "etf", sym: INVERSE, budget: freed * 0.99 });
      } else if (etfHold.has(INVERSE)) pending.push({ kind: "etfSell", sym: INVERSE });
      const surge = m.r20 > P.surgeRet20Pct && m.ma20 != null && m.ma60 != null && m.close > m.ma20 && m.ma20 >= m.ma60;
      if (etfHold.has(LEVER) && (!surge || (m.ma10 != null && m.close < m.ma10))) pending.push({ kind: "etfSell", sym: LEVER });
    }
    // 新買進
    const weakNoBuy = v.theirMarket && m?.ma20 != null && m.close < m.ma20;
    const quarter = v.theirMarket && m?.r60 != null && m.r60 < P.weakRet60Pct && m.ma250 != null && m.close < m.ma250;
    let cashLeft = cash;
    for (const o of pending) if (o.kind === "sell") { const h = hold.get(o.sym); if (h) cashLeft += h.shares * o.frac * (lastPx.get(h.sym) ?? h.cost) * (1 - SELL_FEE - TAX_STOCK); }
    let count = [...hold.keys()].filter((s) => !willSell.has(s)).length;
    if (!weakNoBuy) {
      for (const r of list.slice(0, candN)) {
        if (count >= posCap) break;
        if (hold.has(r.sym) || soldToday.has(r.sym) || willSell.has(r.sym)) continue;
        if (v.cooldown && (cooldownUntil.get(r.sym) ?? -1) >= k) continue;
        const budget = Math.min(posPct * nav * (quarter ? P.quarterFactor : 1), cashLeft / (1 + BUY_FEE));
        if (budget < MIN_TRADE) continue;
        pending.push({ kind: "buy", sym: r.sym, budget, row: r });
        cashLeft -= budget * (1 + BUY_FEE);
        count++;
      }
      // 加碼
      for (const h of hold.values()) {
        if (willSell.has(h.sym) || h.lastAddK === k || h.entryK === k) continue;
        if (d.holdBy.get(h.sym)?.get(date) !== "add") continue;
        const room = P.maxPositionPct * nav - h.shares * (lastPx.get(h.sym) ?? h.cost);
        const budget = Math.min(room, P.addPositionPct * nav, cashLeft / (1 + BUY_FEE));
        if (budget < MIN_TRADE) continue;
        pending.push({ kind: "add", sym: h.sym, budget });
        cashLeft -= budget * (1 + BUY_FEE);
      }
    }
    if (v.hedge && m?.r20 != null && !crash) {
      const surge = m.r20 > P.surgeRet20Pct && m.ma20 != null && m.ma60 != null && m.close > m.ma20 && m.ma20 >= m.ma60 && !(m.ma10 != null && m.close < m.ma10);
      const spare = cashLeft - posPct * nav;
      if (surge && spare >= MIN_TRADE) pending.push({ kind: "etf", sym: LEVER, budget: spare });
    }
    void prevDate;
  });
  const last = navAt();
  return {
    total: (last / INIT - 1) * 100,
    mdd,
    buys,
    closed,
    winRate: closed ? (wins / closed) * 100 : NaN,
    avgHold: closed ? holdSum / closed : NaN,
    exposure: (expSum / Math.max(1, dates.length)) * 100,
    hedgeDays,
    leverDays,
    dates,
    navs,
  };
}

function isoWeek(date: string): string {
  const t = new Date(`${date}T00:00:00Z`);
  const day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day + 3);
  const y = t.getUTCFullYear();
  const w = Math.floor((t.getTime() - Date.UTC(y, 0, 4)) / 86400000 / 7);
  return `${y}-${w}`;
}

const etf = new Map<string, Candle[]>();
const twiiCache = new Map<string, Candle[]>();
function twiiOf(p: PeriodConfig): Candle[] {
  if (!twiiCache.has(p.key)) twiiCache.set(p.key, loadCandlesFor(p, "_TWII_long") ?? loadCandlesFor(p, "_TWII")!);
  return twiiCache.get(p.key)!;
}

function bench(d: PeriodData, from: string, to: string): { total: number; mdd: number } {
  const cl = d.bench.filter((c) => c.time >= from && c.time <= to).map((c) => c.close);
  let pk = cl[0], mdd = 0;
  for (const c of cl) {
    pk = Math.max(pk, c);
    mdd = Math.min(mdd, (c / pk - 1) * 100);
  }
  return { total: (cl[cl.length - 1] / cl[0] - 1) * 100, mdd };
}

const f1 = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(1)}` : "—");

/** 載入一段期間的評等與資料（含避險／槓桿 ETF 日K），給 simulate 用。 */
export function loadSimPeriod(p: PeriodConfig): PeriodData {
  const d = loadPeriod(p);
  for (const s of [INVERSE, LEVER]) {
    const cs = loadCandlesFor(p, s);
    if (!cs) throw new Error(`缺 ${s}，先跑 simRulesFetch.ts`);
    etf.set(s, cs);
  }
  return d;
}

/** 保守派引擎（ALL 整套）＋指定參數的變體：部位、候選寬度、所有門檻都照參數（Muse 提案回測用）。 */
export function variantFromParams(key: string, cp: ConsParams): Variant {
  const all = VARIANTS.find((v) => v.key.startsWith("ALL"))!;
  return { ...all, key, note: "保守派引擎＋參數", maxPos: cp.maxPositions, posPct: cp.newPositionPct, candN: cp.candidateCount, cp };
}

function run(p: PeriodConfig, splits: Array<[string, string, string]>) {
  const t0 = Date.now();
  const d = loadSimPeriod(p);
  console.error(`${p.label} 評等完成 ${((Date.now() - t0) / 1000).toFixed(0)}s，${d.used} 檔`);
  for (const [label, from, to] of splits) {
    const b = bench(d, from, to);
    const days = d.cal.filter((x) => x >= from && x <= to);
    const weak = days.filter((x) => d.weak.has(x)).length;
    console.log(`\n## ${label}（${d.used} 檔、${days.length} 個交易日、加權<MA60 ${((weak / days.length) * 100).toFixed(0)}%）\n`);
    console.log(`0050 買進持有：累積 ${f1(b.total)}%、最大回撤 ${f1(b.mdd)}%\n`);
    console.log("| 方案 | 說明 | 累積報酬% | 最大回撤% | 相對B0 | 買進次數 | 平倉勝率 | 平均持有日 | 平均持股比重 | 00632R天數 | 00631L天數 |");
    console.log("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
    let base = NaN;
    for (const v of VARIANTS) {
      const r = simulate(d, v, from, to);
      if (v.key.startsWith("B0")) base = r.total;
      console.log(`| ${v.key} | ${v.note} | ${f1(r.total)} | ${f1(r.mdd)} | ${f1(r.total - base)} | ${r.buys} | ${r.winRate.toFixed(0)}% | ${r.avgHold.toFixed(1)} | ${r.exposure.toFixed(0)}% | ${r.hedgeDays} | ${r.leverDays} |`);
    }
    // 穩健度：6 檔組合很集中，一兩檔大漲股就能讓結果差上百個百分點。錯開 8 個起跑日（每隔 期間/10 個交易日）各跑一次，
    // 看年化報酬中位數與「贏 B0 的起跑日數」——同一個結論在多數起跑日都成立才算可信。
    const step = Math.max(1, Math.floor(days.length / 10));
    const starts = Array.from({ length: 8 }, (_, s) => days[s * step]).filter(Boolean);
    const ann = (tot: number, n: number) => (Math.pow(1 + tot / 100, 252 / Math.max(1, n)) - 1) * 100;
    const per = VARIANTS.map((v) => starts.map((st) => { const n = days.filter((x) => x >= st).length; const r = simulate(d, v, st, to); return { a: ann(r.total, n), mdd: r.mdd }; }));
    const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
    console.log(`\n### 穩健度：錯開 ${starts.length} 個起跑日（${starts[0]}～${starts[starts.length - 1]}）\n`);
    console.log("| 方案 | 年化報酬中位數% | 年化最差／最好% | 最大回撤中位數% | 贏B0的起跑日 |");
    console.log("|---|---:|---|---:|---:|");
    VARIANTS.forEach((v, k) => {
      const a = per[k].map((x) => x.a);
      const beat = per[k].filter((x, s) => x.a > per[0][s].a).length;
      console.log(`| ${v.key} | ${f1(med(a))} | ${f1(Math.min(...a))}／${f1(Math.max(...a))} | ${f1(med(per[k].map((x) => x.mdd)))} | ${k === 0 ? "—" : `${beat}/${starts.length}`} |`);
    });
  }
}

// 直接執行才跑報告（simProposal.ts 只 import simulate 等函式）
const isMain = /simRules\.ts$/.test(process.argv[1] ?? "");
const which = process.argv[2] ?? "both";
if (isMain && (which === "is" || which === "both"))
  run(IS_EXT, [
    ["樣本內 2024-10～2026-08", "2024-10-01", "2026-08-31"],
    ["近期 2026-09～2026-12-18", RECENT_FROM, "2026-12-18"],
  ]);
if (isMain && (which === "oos" || which === "both")) run(OOS, [["樣本外 2022-01～2024-09", "2022-01-01", "2024-09-30"]]);
