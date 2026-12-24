import { cached, fetchWithTimeout } from "./cache";
import type { Candle } from "./types";

/**
 * 加權指數日 K 用證交所官方資料補缺。Yahoo 的 ^TWII 有時整根是空的（2026-12-24 那根收盤是 null），
 * 大盤閘門、市況、1 週漲跌都會停在前一天（2026-12-25 驗證抓到：閘門寫 37,271，實際收盤 38,040）。
 * 只補缺的日子，不改 Yahoo 已經有的；證交所抓不到就用原本的。
 */
export const TAIEX_SYMBOL = "^TWII";
const TTL_MS = 10 * 60_000;
/** 每月前幾天也要看上個月，補月底那幾根 */
const PREV_MONTH_UNTIL_DAY = 10;

/** 民國日期 115/12/24 → 2026-12-24；千分位去掉；不合法的列略過 */
export function parseTaiexMonth(json: unknown): Candle[] {
  const rows = (json as { data?: string[][] } | null)?.data ?? [];
  return rows.flatMap((r) => {
    const m = /^(\d{2,3})\/(\d{2})\/(\d{2})$/.exec((r[0] ?? "").trim());
    const [open, high, low, close] = r.slice(1, 5).map((x) => Number(String(x).replace(/,/g, "")));
    if (!m || ![open, high, low, close].every((x) => x > 0)) return [];
    return [{ time: `${Number(m[1]) + 1911}-${m[2]}-${m[3]}`, open, high, low, close, volume: 0 }];
  });
}

export function fillMissingCandles(candles: Candle[], official: Candle[]): Candle[] {
  if (candles.length === 0) return candles;
  const have = new Set(candles.map((c) => c.time.slice(0, 10)));
  const add = official.filter((c) => !have.has(c.time) && c.time > candles[0].time);
  return add.length ? [...candles, ...add].sort((a, b) => a.time.localeCompare(b.time)) : candles;
}

function fetchMonth(ym: string): Promise<Candle[]> {
  return cached(`taiex-official:v1:${ym}`, TTL_MS, async () => {
    const res = await fetchWithTimeout(`https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_HIST?date=${ym}01&response=json`, 5000);
    return parseTaiexMonth(await res.json());
  });
}

export async function fillTaiexGaps(candles: Candle[], now = new Date()): Promise<Candle[]> {
  const day = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
  const months = [day.slice(0, 7)];
  if (Number(day.slice(8)) <= PREV_MONTH_UNTIL_DAY) {
    const [y, m] = months[0].split("-").map(Number);
    months.push(m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`);
  }
  const rows = await Promise.all(months.map((m) => fetchMonth(m.replace("-", "")).catch(() => [] as Candle[])));
  return fillMissingCandles(candles, rows.flat());
}
