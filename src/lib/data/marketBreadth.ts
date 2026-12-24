import { cached, fetchWithTimeout } from "./cache";

/**
 * 上市股票上漲／下跌家數（證交所每日收盤行情 MI_INDEX 的「漲跌證券數合計」表，免金鑰；2026-12-24 實測
 * 12/23 股票欄：上漲 187（漲停 13）、下跌 830（跌停 26）、持平 56）。恐懼指數的「市場廣度」組成用。
 * 收盤後約 14:30 才有當天資料；已收盤的日子資料不會再變，長效快取。
 */

export interface MarketBreadth {
  /** YYYY-MM-DD */
  date: string;
  up: number;
  down: number;
  unchanged: number;
  limitUp: number;
  limitDown: number;
}

const CLOSED_DAY_TTL_MS = 30 * 24 * 60 * 60_000;
/** 當天收盤行情的公布時間（台北，保守抓 14:30）；之前不去抓今天。 */
const PUBLISH_MINUTES = 14 * 60 + 30;

interface MiIndexResponse {
  stat?: string;
  date?: string;
  tables?: Array<{ title?: string; fields?: string[]; data?: string[][] }>;
}

function parseCount(raw: string | undefined): { n: number; limit: number } | null {
  const m = raw?.replace(/,/g, "").match(/^(\d+)(?:\((\d+)\))?$/);
  return m ? { n: Number(m[1]), limit: m[2] ? Number(m[2]) : 0 } : null;
}

/** MI_INDEX JSON → 股票欄的漲跌家數（純函式，有測試）。找不到表或欄位回 null。 */
export function parseMarketBreadth(payload: MiIndexResponse, isoDate: string): MarketBreadth | null {
  const table = payload.tables?.find((t) => t.title?.includes("漲跌證券數"));
  const col = table?.fields?.indexOf("股票") ?? -1;
  if (!table?.data || col < 0) return null;
  const row = (label: string) => parseCount(table.data!.find((r) => r[0]?.startsWith(label))?.[col]);
  const up = row("上漲");
  const down = row("下跌");
  const flat = row("持平");
  if (!up || !down) return null;
  return { date: isoDate, up: up.n, down: down.n, unchanged: flat?.n ?? 0, limitUp: up.limit, limitDown: down.limit };
}

async function fetchBreadth(isoDate: string): Promise<MarketBreadth> {
  const compact = isoDate.replace(/-/g, "");
  const res = await fetchWithTimeout(`https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?response=json&date=${compact}&type=MS`, 8000);
  const payload = (await res.json()) as MiIndexResponse;
  if (payload.stat !== "OK" || payload.date !== compact) throw new Error(`MI_INDEX ${isoDate}: no data`);
  const b = parseMarketBreadth(payload, isoDate);
  if (!b) throw new Error(`MI_INDEX ${isoDate}: no breadth table`);
  return b;
}

/**
 * 最近一個已公布交易日的漲跌家數。tradingDatesNewestFirst：呼叫端給的交易日（ISO、新到舊，例如加權指數日K日期）；
 * 今天未到公布時間先跳過；最多試 3 天，全失敗回 null。
 */
export async function getLatestMarketBreadth(tradingDatesNewestFirst: string[]): Promise<MarketBreadth | null> {
  const now = new Date(Date.now() + 8 * 60 * 60_000);
  const today = now.toISOString().slice(0, 10);
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const dates = tradingDatesNewestFirst.filter((d) => d !== today || minutes >= PUBLISH_MINUTES).slice(0, 3);
  for (const d of dates) {
    const b = await cached(`mkt-breadth:${d}:v1`, CLOSED_DAY_TTL_MS, () => fetchBreadth(d)).catch(() => null);
    if (b) return b;
  }
  return null;
}
