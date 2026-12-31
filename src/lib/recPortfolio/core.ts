/**
 * AI模擬優化倉（純計算，不碰資料庫；有測試 src/__tests__/recPortfolio.test.ts）。
 *
 * 2026-12-31 使用者：「我想新增一個功能叫做AI模擬優化倉，每次AI推薦的股票就在推薦的時機買賣，然後長期來看AI推薦的是否正確，
 * 就是沒有金額上限的倉，單純看他買了多少買了甚麼，讓他自己跟其他AI一起檢查該倉是否推薦正確」。
 * 使用者決定：來源＝今日建議＋AI建議清單（同一份名單，recLedger 的 ai 來源）；「每支購買一張，另外寫備註，這支股票應該佔總資產多少百分比」；
 * 賣出「照推薦的出場規則」（＝followOutcome：評等轉先不要買被移出／收盤跌破出場價／持有滿 20 個交易日）；
 * 大盤跌破 60 日線暫停新推薦時「照買『原本會推薦』的並標示」（recLedger 的 ai-paused 來源，成績分開統計）。
 *
 * 資料完全來自推薦紀錄（recLedger），不另外存一份帳：每一筆推薦＝買一張（推薦價），出場＝賣一張（followOutcome 的價格）。
 * 所以本倉與「歷史回顧」頁的「照建議操作」結果一定一致（同一個 followOutcome）。
 */
import { benchReturn, followOutcome, type RecEntry, type RecSource } from "@/lib/ai/recLedgerMath";
import { buyFee, sellFee, SIM_MAX_POSITION_PCT, SIM_NEW_POSITION_PCT } from "@/lib/simPortfolio/rules";

/** 本倉從這天開始記（之前的推薦紀錄不算進來） */
export const REC_PORTFOLIO_START = "2026-12-31";
/** 本倉收的推薦來源 */
export const REC_PORTFOLIO_SOURCES: readonly RecSource[] = ["ai", "ai-paused"];
/** 每筆推薦買一張 */
export const REC_LOT_SHARES = 1000;

/** 建議占總資產比例的規則說明（頁面、布告欄、API 共用這一句） */
export const REC_WEIGHT_RULE = `建議占總資產比例＝把握程度高 ${SIM_MAX_POSITION_PCT * 100}%、其餘 ${SIM_NEW_POSITION_PCT * 100}%（與 AI 模擬組合同一組常數）；同時持有合計超過 100% 時等比例縮小；大盤暫停中照買的建議 0%（只為驗證）`;
export const REC_PAUSED_WEIGHT_NOTE = "大盤跌破 60 日線暫停新推薦，照規則建議 0%（本倉照買只為驗證暫停規則）";

export interface RecPosition {
  entryId: string;
  symbol: string;
  name: string;
  paused: boolean;
  buyDay: string;
  buyTime: string;
  buyPrice: number;
  shares: number;
  /** 目前價格（即時價或最新收盤）與日期 */
  last: number | null;
  lastDay: string | null;
  /** 未實現損益（元，未扣賣出費用）與 % */
  pnl: number | null;
  pct: number | null;
  heldDays: number;
  stop: number | null;
  label?: string;
  confidence?: string;
  plan?: string;
  reason?: string;
  rank?: number;
  /** 建議占總資產 %（暫停中照買的是 0） */
  weightPct: number;
  weightNote: string;
}

export interface RecTrade {
  /** `${entryId}:buy` 或 `${entryId}:sell`（布告欄依這個判斷貼過沒） */
  id: string;
  entryId: string;
  side: "buy" | "sell";
  day: string;
  time: string | null;
  symbol: string;
  name: string;
  paused: boolean;
  price: number;
  shares: number;
  /** 成交金額與費用（元；手續費、證交稅照 AI 模擬組合同一套） */
  amount: number;
  fee: number;
  reason: string;
  /** 賣出才有：已實現損益（元，扣買賣費用）、報酬 %（未扣費用，跟歷史回顧一致）、同期 0050 % */
  pnl?: number;
  pct?: number | null;
  benchPct?: number | null;
  heldDays?: number;
  /** 賣出才有：賺錢、勝過 0050 */
  won?: boolean;
  beatBench?: boolean | null;
  /** 買進才有 */
  rank?: number;
  label?: string;
  confidence?: string;
  stop?: number | null;
  weightPct?: number;
  weightNote?: string;
}

export interface RecGroupStats {
  buys: number;
  sells: number;
  open: number;
  /** 已實現損益（元，扣費用）、未實現損益（元，未扣賣出費用）、目前持股成本（元） */
  realized: number;
  unrealized: number;
  openCost: number;
  /** 已結算的勝率 %、平均報酬 %、同期 0050 平均 %、勝過 0050 的比例 % */
  winRate: number | null;
  avgPct: number | null;
  benchAvgPct: number | null;
  beatBenchRate: number | null;
}

export interface RecPortfolio {
  start: string;
  weightRule: string;
  positions: RecPosition[];
  /** 新到舊 */
  trades: RecTrade[];
  stats: { all: RecGroupStats; normal: RecGroupStats; paused: RecGroupStats };
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const isHighConfidence = (c?: string) => !!c && /把握程度：高/.test(c);

/** 同期 0050：推薦日收盤 → 出場日收盤 %（任一天沒有 0050 收盤就 null） */
function benchBetween(bench: Record<string, number>, from: string, to: string | null): number | null {
  if (!to) return null;
  const a = bench[from];
  const b = bench[to];
  return a && b ? (b / a - 1) * 100 : null;
}

/** 一般持股的原始建議比例（暫停中照買的是 0） */
export function rawWeightPct(e: Pick<RecEntry, "source" | "confidence">): number {
  if (e.source === "ai-paused") return 0;
  return (isHighConfidence(e.confidence) ? SIM_MAX_POSITION_PCT : SIM_NEW_POSITION_PCT) * 100;
}

function groupStats(trades: RecTrade[], positions: RecPosition[]): RecGroupStats {
  const sells = trades.filter((t) => t.side === "sell");
  const pcts = sells.map((t) => t.pct).filter((x): x is number => x != null);
  const benches = sells.map((t) => t.benchPct).filter((x): x is number => x != null);
  const beat = sells.filter((t) => t.beatBench != null);
  return {
    buys: trades.filter((t) => t.side === "buy").length,
    sells: sells.length,
    open: positions.length,
    realized: Math.round(sells.reduce((a, t) => a + (t.pnl ?? 0), 0)),
    unrealized: Math.round(positions.reduce((a, p) => a + (p.pnl ?? 0), 0)),
    openCost: Math.round(positions.reduce((a, p) => a + p.buyPrice * p.shares, 0)),
    winRate: sells.length ? (sells.filter((t) => t.won).length / sells.length) * 100 : null,
    avgPct: avg(pcts),
    benchAvgPct: avg(benches),
    beatBenchRate: beat.length ? (beat.filter((t) => t.beatBench).length / beat.length) * 100 : null,
  };
}

/**
 * 從推薦紀錄算出本倉：entries＝readRecLedger 的全部紀錄（會自己篩來源與起始日）；live＝代號大寫→即時價（沒有就用最新收盤）。
 */
export function buildRecPortfolio(
  entries: readonly RecEntry[],
  bench: Record<string, number>,
  live: Record<string, number> = {},
  start: string = REC_PORTFOLIO_START,
): RecPortfolio {
  const mine = entries
    .filter((e) => REC_PORTFOLIO_SOURCES.includes(e.source) && e.day >= start && e.price > 0)
    .sort((a, b) => a.at.localeCompare(b.at));
  const trades: RecTrade[] = [];
  const positions: RecPosition[] = [];
  for (const e of mine) {
    const paused = e.source === "ai-paused";
    const shares = REC_LOT_SHARES;
    const amount = Math.round(e.price * shares);
    const bFee = buyFee(e.price, shares);
    trades.push({
      id: `${e.id}:buy`,
      entryId: e.id,
      side: "buy",
      day: e.day,
      time: e.time,
      symbol: e.symbol,
      name: e.name,
      paused,
      price: e.price,
      shares,
      amount,
      fee: bFee,
      reason: `${paused ? "大盤暫停中、原本會推薦" : "AI 建議名單"}第 ${e.rank ?? "?"} 名${e.label ? `（${e.label}）` : ""}`,
      rank: e.rank,
      label: e.label,
      confidence: e.confidence,
      stop: e.stop ?? null,
    });
    const o = followOutcome(e, live[e.symbol.toUpperCase()]);
    if (o.closed && o.price != null && o.price > 0) {
      const sAmount = Math.round(o.price * shares);
      const sFee = sellFee(o.price, shares);
      const pnl = sAmount - amount - bFee - sFee;
      const benchPct = benchBetween(bench, e.day, o.day) ?? (o.heldDays > 0 ? benchReturn(bench, e, o.heldDays) : null);
      const pct = o.pct != null ? round2(o.pct) : null;
      trades.push({
        id: `${e.id}:sell`,
        entryId: e.id,
        side: "sell",
        day: o.day ?? e.day,
        time: null,
        symbol: e.symbol,
        name: e.name,
        paused,
        price: o.price,
        shares,
        amount: sAmount,
        fee: sFee,
        reason: o.reason,
        pnl,
        pct,
        benchPct: benchPct != null ? round2(benchPct) : null,
        heldDays: o.heldDays,
        won: pnl > 0,
        beatBench: pct != null && benchPct != null ? pct > benchPct : null,
      });
    } else {
      positions.push({
        entryId: e.id,
        symbol: e.symbol,
        name: e.name,
        paused,
        buyDay: e.day,
        buyTime: e.time,
        buyPrice: e.price,
        shares,
        last: o.price,
        lastDay: o.day,
        pnl: o.price != null ? Math.round((o.price - e.price) * shares) : null,
        pct: o.pct != null ? round2(o.pct) : null,
        heldDays: o.heldDays,
        stop: e.stop ?? null,
        label: e.label,
        confidence: e.confidence,
        plan: e.plan,
        reason: e.reason,
        rank: e.rank,
        weightPct: rawWeightPct(e),
        weightNote: "",
      });
    }
  }
  // 建議比例：一般持股合計超過 100% 就等比例縮小
  const total = positions.reduce((a, p) => a + p.weightPct, 0);
  const scale = total > 100 ? 100 / total : 1;
  for (const p of positions) {
    if (p.paused) {
      p.weightNote = REC_PAUSED_WEIGHT_NOTE;
      continue;
    }
    const raw = p.weightPct;
    p.weightPct = round2(raw * scale);
    p.weightNote = `建議占總資產 ${p.weightPct}%（${isHighConfidence(p.confidence) ? "把握程度高" : "一般"} ${raw}%${scale < 1 ? `，同時持有 ${positions.filter((x) => !x.paused).length} 檔合計 ${round2(total)}% 超過 100%，等比例縮小` : ""}）`;
  }
  // 買進交易也帶「買進當下」的建議比例（以當時已持有的一般持股計算，之後不再回頭改，布告欄貼的就是這個數字）
  const openAt = (day: string, at: string) =>
    mine.filter((x) => x.source === "ai" && x.at <= at && !closedBy(x, day, trades)).reduce((a, x) => a + rawWeightPct(x), 0);
  for (const t of trades) {
    if (t.side !== "buy") continue;
    const e = mine.find((x) => x.id === t.entryId)!;
    if (t.paused) {
      t.weightPct = 0;
      t.weightNote = REC_PAUSED_WEIGHT_NOTE;
      continue;
    }
    const raw = rawWeightPct(e);
    const sum = openAt(e.day, e.at);
    const w = sum > 100 ? round2((raw * 100) / sum) : raw;
    t.weightPct = w;
    t.weightNote = `建議占總資產 ${w}%（${isHighConfidence(e.confidence) ? "把握程度高" : "一般"} ${raw}%${sum > 100 ? `，買進時一般持股合計 ${round2(sum)}% 超過 100%，等比例縮小` : ""}）`;
  }
  trades.sort((a, b) => (b.day + (b.time ?? "99:99")).localeCompare(a.day + (a.time ?? "99:99")) || (a.side === "sell" ? -1 : 1));
  positions.sort((a, b) => b.buyDay.localeCompare(a.buyDay) || (a.rank ?? 99) - (b.rank ?? 99));
  return {
    start,
    weightRule: REC_WEIGHT_RULE,
    positions,
    trades,
    stats: {
      all: groupStats(trades, positions),
      normal: groupStats(trades.filter((t) => !t.paused), positions.filter((p) => !p.paused)),
      paused: groupStats(trades.filter((t) => t.paused), positions.filter((p) => p.paused)),
    },
  };
}

/** 這筆推薦在 day 之前（含）是否已經賣出 */
function closedBy(e: RecEntry, day: string, trades: readonly RecTrade[]): boolean {
  const s = trades.find((t) => t.id === `${e.id}:sell`);
  return !!s && s.day < day;
}

const fmtMoney = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x)).toLocaleString("en-US")}`;
const fmtPct = (x: number | null | undefined) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`);

/** 一筆交易寫成布告欄的一行（程式組字，不經 AI） */
export function tradeLine(t: RecTrade): string {
  const tag = t.paused ? "［大盤暫停中照買］" : "";
  if (t.side === "buy") {
    return `${tag}買進 ${t.symbol} ${t.name} 1 張 @${t.price}（${t.day.slice(5).replace("-", "/")} ${t.time ?? ""}；${t.reason}${t.confidence ? `；${t.confidence.replace(/^本站/, "")}` : ""}${t.stop ? `；出場價 ${t.stop}` : ""}；${t.weightNote ?? ""}）`;
  }
  return `${tag}賣出 ${t.symbol} ${t.name} 1 張 @${t.price}（${t.day.slice(5).replace("-", "/")}；${t.reason}；持有 ${t.heldDays ?? 0} 個交易日；損益 ${fmtMoney(t.pnl ?? 0)} 元（${fmtPct(t.pct)}，同期 0050 ${fmtPct(t.benchPct)}）→ ${t.won ? "賺" : "賠"}${t.beatBench == null ? "" : t.beatBench ? "、勝過 0050" : "、輸給 0050"}）`;
}

/** 統計寫成一行 */
export function statsLine(label: string, s: RecGroupStats): string {
  return `${label}：買進 ${s.buys} 筆、賣出 ${s.sells} 筆、持有中 ${s.open} 檔；已實現 ${fmtMoney(s.realized)} 元、未實現 ${fmtMoney(s.unrealized)} 元；勝率 ${s.winRate == null ? "—" : `${s.winRate.toFixed(0)}%`}、平均 ${fmtPct(s.avgPct)}（同期 0050 ${fmtPct(s.benchAvgPct)}）、勝過 0050 ${s.beatBenchRate == null ? "—" : `${s.beatBenchRate.toFixed(0)}%`}`;
}
