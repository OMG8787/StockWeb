import { readSimArchive, type SimArchivedTrade, type SimDecisionRecord } from "./archive";
import type { SimHolding, SimTrade } from "./types";

/**
 * AI 模擬持股「為什麼買、為什麼還抱著」（2026-12-24 使用者：看模擬持股數據從何而來、為何能抓到起漲股，判斷依據要在持股旁邊列出）。
 * 全部取自下單當下就存好的紀錄（archive.ts 的決策快照），不是事後重算或 AI 補寫；早期沒有快照的只有理由文字。
 */

/** 各面向判斷用的資料從哪來（跟 actionScoring.ts 實際讀的來源一致） */
export const FACET_SOURCES: Record<string, string> = {
  技術面: "日K（證交所／櫃買、Yahoo 股市）算出的均線、KD、MACD、RSI、量能",
  籌碼面: "證交所 T86／櫃買三大法人買賣超（收盤後公布，盤中用前一交易日）",
  基本面: "證交所／櫃買本益比、股價淨值比、殖利率",
  財報面: "公開資訊觀測站月營收與每股盈餘",
  持股結構面: "集保戶股權分散表（大戶持股比例，每週公布）",
};

export interface SimBuyBasis {
  at: string;
  price: number;
  shares: number;
  /** 第一次買進或加碼 */
  kind: "買進" | "加碼";
  /** 當時本站評等 */
  label: string;
  reason: string;
  /** 當時各面向判斷；早期紀錄沒有快照是 null */
  facets: Record<string, string> | null;
  supportCount: number | null;
  againstCount: number | null;
  /** 當時的買點區間、出場價 */
  zone: { low: number; high: number } | null;
  exit: number | null;
  riskNote: string | null;
  marketNote: string | null;
}

export interface SimHoldingBasis {
  buys: SimBuyBasis[];
  /** 最近一次檢視：評等、動作與原因 */
  latest: { at: string; label: string; action: string; why: string } | null;
  /** 目前訊號是否仍成立：評等沒有轉為出場／減碼，而且現價在出場價之上 */
  stillValid: boolean;
  stillValidNote: string;
  sources: Record<string, string>;
}

const filledBuy = (t: SimTrade, h: SimHolding) => t.side === "buy" && t.status !== "rejected" && t.symbol === h.symbol && t.day >= h.buyDay;

/** 一句話買進理由（列表用）：第一次買進當時的評等與理由；紀錄已滾掉回 null */
export function buyReason(h: SimHolding, trades: readonly SimTrade[]): string | null {
  const first = trades.filter((t) => filledBuy(t, h)).sort((a, b) => a.at.localeCompare(b.at))[0];
  if (!first) return null;
  // 列表只放重點（哪些面向支持）；價位、短線風險、大盤提示在完整依據裡
  return `${first.day} 以 ${first.price} 買進，當時評等「${first.ratingLabel.replace(/（.*$/, "")}」：${first.reason.split("；")[0].replace(/，現價.*$/, "")}`;
}

export function buildBasis(h: SimHolding, price: number, trades: readonly SimArchivedTrade[], decisions: readonly SimDecisionRecord[]): SimHoldingBasis {
  const buys = trades
    .filter((t) => filledBuy(t, h))
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((t, i): SimBuyBasis => ({
      at: t.at, price: t.price, shares: t.shares, kind: i === 0 ? "買進" : "加碼", label: t.ratingLabel, reason: t.reason,
      facets: t.rating?.facets ?? null,
      supportCount: t.rating?.supportCount ?? null,
      againstCount: t.rating?.againstCount ?? null,
      zone: t.rating?.zone ?? null,
      exit: t.rating?.exit ?? null,
      riskNote: t.rating?.riskNote ?? null,
      marketNote: t.rating?.marketNote ?? null,
    }));
  let latest: SimHoldingBasis["latest"] = null;
  for (const d of decisions) {
    const item = d.holdings.find((x) => x.symbol === h.symbol);
    if (item && d.day >= h.buyDay && (!latest || d.at > latest.at)) latest = { at: d.at, label: item.label, action: item.action, why: item.why };
  }
  const label = h.lastLabel ?? latest?.label ?? "";
  const broken = h.stopPrice != null && price <= h.stopPrice;
  const weak = /出場|賣出|減碼|停損/.test(label);
  return {
    buys,
    latest,
    stillValid: !broken && !weak,
    stillValidNote: broken
      ? `現價 ${price} 已到出場價 ${h.stopPrice}，下一個交易時點會賣出`
      : weak
        ? `評等已轉為「${label}」`
        : `仍成立：評等「${label || "—"}」${h.stopPrice != null ? `，現價 ${price} 在出場價 ${h.stopPrice} 之上` : ""}`,
    sources: FACET_SOURCES,
  };
}

/** 從 from 到 to（YYYY-MM-DD）跨到的月份 */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const end = to.slice(0, 7);
  for (let i = 0; i < 36; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > end) break;
    out.push(key);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

let memo: { key: string; trades: SimArchivedTrade[]; decisions: SimDecisionRecord[] } | null = null;

/** 讀封存（同一次執行結果只讀一次；每個交易日最多執行 4 次，讀取量很小） */
export async function readBasisRecords(holdings: readonly SimHolding[], today: string, runKey: string): Promise<{ trades: SimArchivedTrade[]; decisions: SimDecisionRecord[] }> {
  if (holdings.length === 0) return { trades: [], decisions: [] };
  const from = holdings.map((h) => h.buyDay).sort()[0];
  const months = monthsBetween(from, today);
  const key = `${runKey}|${months.join()}`;
  if (memo?.key === key) return memo;
  const [trades, thisMonth] = await Promise.all([
    Promise.all(months.map((m) => readSimArchive("trades", m))).then((x) => x.flat()),
    readSimArchive("decisions", today.slice(0, 7)),
  ]);
  // 月初還沒執行過：最近一次檢視在上個月
  const decisions = thisMonth.length || months.length < 2 ? thisMonth : await readSimArchive("decisions", months[months.length - 2]);
  memo = { key, trades, decisions };
  return memo;
}
