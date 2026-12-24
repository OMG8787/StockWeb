import type { Candle } from "@/lib/data/types";
import type { TwChipsDay } from "@/lib/data/chipsHistory";
import { ETF_PREMIUM_WARN_PCT, type EtfPremium } from "@/lib/data/etfPremium";
import { computeMaSeries, computeRsiSeries } from "@/lib/indicators";
import { formatPercent, formatPrice } from "@/lib/format";
import { netOf, whoText } from "./indicatorCatalog";
import { ALERT_KIND_MAP, alertRuleSignature, SERVER_ALERT_LIMITS, type AlertTiming, type ServerAlertRule } from "./serverAlertKinds";

/**
 * 伺服器端警示的純判斷（不抓資料、不碰資料庫；資料由 serverAlerts.ts 準備）。
 * 數值一律用站內唯一來源：均線 computeMaSeries、RSI computeRsiSeries（券商 Wilder 版）、
 * 法人買賣超 netOf、ETF 折溢價 getEtfPremium 的 premiumPct、漲跌幅用報價的 changePercent。
 */

export interface AlertInputs {
  /** 即時（盤中）或最新報價；沒有就用日K最後一根 */
  quote?: { price: number; changePercent: number; prevClose: number } | null;
  /** 日K（舊到新）；盤中最後一根是用即時價補上的今天 */
  candles?: Candle[] | null;
  chipsDays?: TwChipsDay[] | null;
  /** 停損用：關注清單裡這檔的持股成本（每股） */
  costBasis?: number | null;
  etf?: EtfPremium | null;
  /**
   * 手動評估用：最新一天的法人／融資還沒公布時，改用前一個交易日已公布的資料（說明裡會寫資料日）。
   * 排程不用這個——排程要等當天的資料。
   */
  allowPreviousDay?: boolean;
}

export interface AlertReading {
  /** 條件成立與否；資料不足＝null */
  met: boolean | null;
  value: number | null;
  threshold: number | null;
  /** 判斷用的資料日（YYYY-MM-DD）；同一條規則同一個資料日只觸發一次 */
  dataDate: string;
  /** 沒觸發時也看得懂的一句話（例如「現價 1,045.0，還沒跌破 1,000」），給稽核「為什麼沒觸發」 */
  detail: string;
  /** 觸發時的通知句（含代號、名稱）；met 不是 true 時為空字串 */
  message: string;
}

const price = (v: number) => formatPrice(v, "TWD");
const pct2 = (v: number) => formatPercent(v);
const lots = (shares: number) => Math.round(shares / 1000).toLocaleString("zh-TW");
const mmdd = (d: string) => (d.length >= 10 ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : d);
const num = (r: ServerAlertRule, k: string, d: number) => {
  const v = Number(r.params[k]);
  return Number.isFinite(v) ? v : d;
};
const dayOf = (c: Candle | undefined) => (c ? c.time.slice(0, 10) : "");

function noData(dataDate: string, detail: string): AlertReading {
  return { met: null, value: null, threshold: null, dataDate, detail, message: "" };
}

/** 逐日籌碼；手動評估時最後一天還沒公布就先拿掉那一天（只拿一天：再往前還缺就是抓不到，照實說沒有資料） */
function publishedDays(input: AlertInputs, has: (d: TwChipsDay) => boolean): TwChipsDay[] {
  const days = input.chipsDays ?? [];
  const last = days[days.length - 1];
  return input.allowPreviousDay && last && !has(last) ? days.slice(0, -1) : days;
}

/** 判斷一條規則。label＝「2330 台積電」這種前綴（停損「所有持股」時由呼叫端逐檔帶入） */
export function evaluateAlertRule(rule: ServerAlertRule, input: AlertInputs, label: string): AlertReading {
  const candles = input.candles ?? [];
  const lastC = candles[candles.length - 1];
  const dataDate = dayOf(lastC);
  const px = input.quote?.price ?? lastC?.close ?? null;
  const pxWord = !lastC || lastC.live ? "現價" : "收盤價";
  const dayWord = !lastC || lastC.live ? "今日" : `${mmdd(dataDate)} `;
  const out = (met: boolean, value: number, threshold: number, detail: string, hit: string): AlertReading => ({
    met,
    value,
    threshold,
    dataDate,
    detail,
    message: met ? `${label} ${hit}` : "",
  });

  switch (rule.kind) {
    case "price_above":
    case "price_below": {
      const t = num(rule, "price", 0);
      if (px == null) return noData(dataDate, "報價暫時抓不到");
      const up = rule.kind === "price_above";
      const met = up ? px >= t : px <= t;
      const gap = ((px - t) / t) * 100;
      return out(
        met,
        px,
        t,
        `${pxWord} ${price(px)}，${met ? (up ? "已漲到" : "已跌到") : up ? "還沒漲到" : "還沒跌到"} ${price(t)}（差 ${pct2(gap)}）`,
        `${pxWord} ${price(px)} ${up ? "漲到" : "跌到"}設定價 ${price(t)}（${pct2(gap)}）`,
      );
    }
    case "change_above":
    case "change_below": {
      const t = Math.abs(num(rule, "pct", 5));
      let chg = input.quote?.changePercent ?? null;
      if (chg == null && candles.length >= 2) chg = (lastC.close / candles[candles.length - 2].close - 1) * 100;
      if (chg == null || !Number.isFinite(chg)) return noData(dataDate, "漲跌幅暫時抓不到");
      const up = rule.kind === "change_above";
      const met = up ? chg >= t : chg <= -t;
      return out(
        met,
        chg,
        up ? t : -t,
        `${dayWord}漲跌 ${pct2(chg)}，門檻 ${up ? "+" : "-"}${t}%`,
        `${dayWord}漲跌 ${pct2(chg)}（${pxWord} ${px != null ? price(px) : "—"}），達到${up ? "漲" : "跌"}幅門檻 ${t}%`,
      );
    }
    case "ma_cross_up":
    case "ma_cross_down": {
      const period = num(rule, "period", 20);
      const ma = computeMaSeries(candles, period);
      if (ma.length < 2 || candles.length < 2) return noData(dataDate, `日K不足 ${period + 1} 根，算不出 ${period} 日均線`);
      const maNow = ma[ma.length - 1];
      const maPrev = ma[ma.length - 2];
      const prevClose = candles.find((c) => c.time === maPrev.time)?.close;
      if (maNow.time !== lastC.time || prevClose == null) return noData(dataDate, "均線資料不足");
      const now = lastC.close;
      const up = rule.kind === "ma_cross_up";
      const met = up ? prevClose <= maPrev.value && now > maNow.value : prevClose >= maPrev.value && now < maNow.value;
      const gap = ((now - maNow.value) / maNow.value) * 100;
      const side = now > maNow.value ? "在均線之上" : now < maNow.value ? "在均線之下" : "剛好在均線上";
      return out(
        met,
        now,
        maNow.value,
        `${pxWord} ${price(now)}、${period} 日均線 ${price(maNow.value)}（${side}；前一日收盤 ${price(prevClose)}、均線 ${price(maPrev.value)}）`,
        `${pxWord} ${price(now)} ${up ? "站上" : "跌破"} ${period} 日均線 ${price(maNow.value)}（${pct2(gap)}）`,
      );
    }
    case "rsi_above":
    case "rsi_below": {
      const period = num(rule, "period", 14);
      const t = num(rule, "value", rule.kind === "rsi_above" ? 70 : 30);
      const last = computeRsiSeries(candles, period).at(-1);
      if (!last || last.time !== lastC?.time) return noData(dataDate, `日K不足，算不出 RSI(${period})`);
      const up = rule.kind === "rsi_above";
      const met = up ? last.value > t : last.value < t;
      return out(
        met,
        last.value,
        t,
        `RSI(${period})＝${last.value.toFixed(1)}，門檻 ${up ? "高於" : "低於"} ${t}`,
        `RSI(${period})＝${last.value.toFixed(1)}，${up ? "高於" : "低於"} ${t}（${pxWord} ${price(lastC.close)}）`,
      );
    }
    case "insti_buy_streak": {
      const need = num(rule, "days", 3);
      const who = String(rule.params.who ?? "total");
      const whoLabel = whoText(who);
      const days = publishedDays(input, (d) => netOf(d, who) != null);
      const lastD = days[days.length - 1];
      if (!lastD) return noData(dataDate, "法人資料暫時抓不到");
      const lastNet = netOf(lastD, who);
      if (lastNet == null) return noData(lastD.date, `${mmdd(lastD.date)} 法人資料尚未公布或抓不到`);
      let streak = 0;
      for (let i = days.length - 1; i >= 0; i--) {
        const v = netOf(days[i], who);
        if (v == null || v <= 0) break;
        streak++;
      }
      const recent = days.slice(-Math.min(Math.max(need, 3), 5));
      const recentText = recent
        .map((d) => {
          const v = netOf(d, who);
          return `${mmdd(d.date)} ${v == null ? "—" : lots(v)}`;
        })
        .join("、");
      const met = streak >= need;
      return {
        met,
        value: streak,
        threshold: need,
        dataDate: lastD.date,
        detail: `${whoLabel}${streak > 0 ? `連買 ${streak} 日` : ` ${mmdd(lastD.date)} ${lastNet < 0 ? "賣超" : "未買超"}`}，門檻 ${need} 日（近 ${recent.length} 日 ${recentText} 張）`,
        message: met ? `${label} ${whoLabel}連續買超 ${streak} 日（${mmdd(lastD.date)} 買超 ${lots(lastNet)} 張；近 ${recent.length} 日 ${recentText} 張）` : "",
      };
    }
    case "margin_surge": {
      const n = num(rule, "days", 5);
      const t = num(rule, "pct", 10);
      const days = publishedDays(input, (d) => d.marginBalance != null);
      const withBal = days.filter((d) => d.marginBalance != null);
      const lastD = withBal[withBal.length - 1];
      const allLast = days.at(-1);
      if (!lastD) return noData(allLast?.date ?? dataDate, "融資餘額資料暫時抓不到");
      if (allLast && allLast.date !== lastD.date) return noData(allLast.date, `${mmdd(allLast.date)} 融資資料尚未公布或抓不到`);
      const base = withBal[withBal.length - 1 - n];
      if (!base || !base.marginBalance) return noData(lastD.date, `融資餘額逐日資料不足 ${n + 1} 天`);
      const chg = ((lastD.marginBalance! - base.marginBalance) / base.marginBalance) * 100;
      const met = chg >= t;
      const lotsText = `${base.marginBalance.toLocaleString("zh-TW")} → ${lastD.marginBalance!.toLocaleString("zh-TW")} 張`;
      return {
        met,
        value: chg,
        threshold: t,
        dataDate: lastD.date,
        detail: `融資餘額 ${n} 日 ${pct2(chg)}（${lotsText}），門檻 +${t}%`,
        message: met ? `${label} 融資餘額 ${n} 日增加 ${pct2(chg)}（${mmdd(base.date)}～${mmdd(lastD.date)}：${lotsText}）` : "",
      };
    }
    case "stop_loss": {
      const t = num(rule, "pct", 10);
      const cost = input.costBasis;
      if (!cost || !(cost > 0)) return noData(dataDate, "關注清單沒有填這檔的持股成本");
      if (px == null) return noData(dataDate, "報價暫時抓不到");
      const chg = (px / cost - 1) * 100;
      const met = chg <= -t;
      return out(
        met,
        chg,
        -t,
        `${pxWord} ${price(px)}、成本 ${price(cost)}（${pct2(chg)}），停損門檻 -${t}%`,
        `${pxWord} ${price(px)} 低於持股成本 ${price(cost)}（${pct2(chg)}），觸及停損門檻 -${t}%`,
      );
    }
    case "etf_premium": {
      const t = num(rule, "pct", ETF_PREMIUM_WARN_PCT);
      const dir = String(rule.params.dir ?? "both");
      const e = input.etf;
      if (!e) return noData(dataDate, "抓不到這檔的估計淨值（不是 ETF，或證交所資料暫時抓不到）");
      const p = e.premiumPct;
      const met = (dir !== "discount" && p >= t) || (dir !== "premium" && p <= -t);
      const word = p >= 0 ? "溢價" : "折價";
      return {
        met,
        value: p,
        threshold: dir === "discount" ? -t : t,
        dataDate: e.asOf.slice(0, 10),
        detail: `成交價 ${price(e.price)}、估計淨值 ${price(e.nav)}，${word} ${Math.abs(p).toFixed(2)}%，門檻 ${t}%（${e.asOf.slice(11, 16) || e.asOf}）`,
        message: met
          ? `${label} ${word} ${Math.abs(p).toFixed(2)}%（成交價 ${price(e.price)}、估計淨值 ${price(e.nav)}，${e.asOf.slice(5, 16)}）`
          : "",
      };
    }
  }
}

// ============================================================
// 觸發狀態：同一條規則同一個資料日只觸發一次（重新武裝的例外見 ServerAlertRule.rearm）
// ============================================================

/** fired 這次觸發／met 條件仍成立但今天通知過了／not_met 未達條件／no_data 資料不足／waiting 資料還不是今天的 */
export type RuleStatus = "fired" | "met" | "not_met" | "no_data" | "waiting";

export interface RuleState {
  /** 條件指紋（alertRuleSignature）；跟目前規則不同＝條件改過，這份狀態作廢 */
  sig?: string;
  /** 這個狀態屬於哪一個資料日 */
  day?: string;
  /** 這個資料日已觸發幾次 */
  fires?: number;
  /** false＝已觸發、等條件解除才會再通知（重新武裝） */
  armed?: boolean;
  lastFiredAt?: string;
  lastCheckAt?: string;
  lastStatus?: RuleStatus;
  lastDetail?: string;
  lastValue?: number | null;
}

/**
 * 依這次的判斷決定要不要觸發，回傳新狀態。
 * - canFire＝false（資料不是今天的）：只記錄、不觸發。
 * - 資料不足（met＝null）或這次拿到的資料日比上次還舊（上游暫時退回舊資料）：保留上次的觸發次數，
 *   不可因此歸零，不然資料恢復後同一天會重複通知。
 * 停損「所有持股」這種一條規則多檔的，由呼叫端用「規則 id：代號」各自一份狀態。
 */
export function decideFire(
  prevRaw: RuleState | undefined,
  reading: AlertReading,
  rule: Pick<ServerAlertRule, "symbol" | "kind" | "params" | "rearm">,
  opts: { atIso: string; today: string; canFire?: boolean },
): { fire: boolean; next: RuleState } {
  const sig = alertRuleSignature(rule);
  const prev = prevRaw?.sig === sig ? prevRaw : undefined;
  const readDay = reading.dataDate || opts.today;
  const older = !!prev?.day && readDay < prev.day;
  const keep = !!prev?.day && (reading.met === null || older);
  const day = keep ? prev!.day! : readDay;
  const same = prev?.day === day;
  let fires = same ? (prev?.fires ?? 0) : 0;
  let armed = same ? prev?.armed !== false : true;
  const cap = rule.rearm ? SERVER_ALERT_LIMITS.maxFiresPerDay : 1;
  let fire = false;
  let status: RuleStatus;
  if (reading.met === null) status = "no_data";
  else if (opts.canFire === false || older) status = "waiting";
  else if (reading.met) {
    status = "met";
    if (armed && fires < cap) {
      fire = true;
      fires++;
      armed = false;
      status = "fired";
    }
  } else {
    if (rule.rearm) armed = true;
    status = "not_met";
  }
  return {
    fire,
    next: {
      sig,
      // 還沒成功判斷過就先不記資料日，之後第一筆有效資料（不論哪一天）才能正常觸發
      day: reading.met === null ? prev?.day : day,
      fires,
      armed,
      lastFiredAt: fire ? opts.atIso : prev?.lastFiredAt,
      lastCheckAt: opts.atIso,
      lastStatus: status,
      lastDetail: reading.detail.slice(0, 200),
      lastValue: reading.value,
    },
  };
}

// ============================================================
// 時段
// ============================================================

/** 盤中 09:00～13:40（含 13:30 收盤後一次，用收盤價）；法人 16:00～18:30；融資 21:30～23:30（台北時間、週一到週五） */
export const ALERT_WINDOWS: Record<AlertTiming, { from: number; to: number }> = {
  intraday: { from: 9 * 60, to: 13 * 60 + 40 },
  insti: { from: 16 * 60, to: 18 * 60 + 30 },
  margin: { from: 21 * 60 + 30, to: 23 * 60 + 30 },
};

/** 現在台北時間落在哪個檢查時段（週末與時段外回 null，排程據此立刻略過、不碰資料庫） */
export function serverAlertSlot(now: Date = new Date()): { timing: AlertTiming; day: string; minutes: number } | null {
  const tpe = new Date(now.getTime() + 8 * 3_600_000);
  const wd = tpe.getUTCDay();
  if (wd === 0 || wd === 6) return null;
  const minutes = tpe.getUTCHours() * 60 + tpe.getUTCMinutes();
  const day = tpe.toISOString().slice(0, 10);
  for (const timing of ["intraday", "insti", "margin"] as const) {
    const w = ALERT_WINDOWS[timing];
    if (minutes >= w.from && minutes < w.to) return { timing, day, minutes };
  }
  return null;
}

/** 開著網站的瀏覽器多久來問一次有沒有新觸發：檢查時段內 1 分鐘；時段外 15 分鐘（只會有手動評估的觸發）；沒有規則 30 分鐘 */
export function hitPollSec(hasRules: boolean, now: Date = new Date()): number {
  if (!hasRules) return 1800;
  return serverAlertSlot(now) ? 60 : 900;
}

export function timingOf(rule: Pick<ServerAlertRule, "kind">): AlertTiming {
  return ALERT_KIND_MAP.get(rule.kind)?.timing ?? "intraday";
}
