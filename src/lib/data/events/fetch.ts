/**
 * 事件資料的抓取與快取（整包報表、一天抓少數幾次；不每檔一個請求）。
 * 抓失敗回 null 只短快取（cachedWithDegradedNullTtl），不會把「抓不到」長時間當成「沒有事件」。
 */
import { fetchWithTimeout } from "../cache";
import { cachedWithDegradedNullTtl } from "../degradedCache";
import { fetchTpexJson } from "../tpex";
import { getTwDailyBar } from "../twOffHoursQuote";
import {
  latestAttention,
  parseDayTradeTables,
  parseMopsInvestorConferences,
  parseTpexDisposal,
  parseTpexExDividend,
  parseTpexSbl,
  parseTpexWarning,
  parseTwseExDividend,
  parseTwseNotice,
  parseTwsePunish,
  parseTwseSbl,
} from "./parse";
import { addDays, taipeiTodayIso } from "./risk";
import type { AttentionStock, DayTradeStat, DisposalStock, ExDividendEvent, InvestorConference, SblShortStat, TwBoard } from "./types";

const MIN = 60_000;
/** 處置／注意公告：交易所盤後（傍晚）公布，30 分鐘足以跟上。 */
const ANNOUNCE_TTL_MS = 30 * MIN;
/** 除權息預告：一天變動幾次而已。 */
const EX_DIVIDEND_TTL_MS = 6 * 60 * MIN;
/** 當沖、借券：盤後資料，資料日是今天時短快取（交易所當天可能修正），否則長一點。 */
const SAME_DAY_TTL_MS = 30 * MIN;
const CLOSED_DAY_TTL_MS = 6 * 60 * MIN;
/** 法說會月表。 */
const MOPS_TTL_MS = 12 * 60 * MIN;
/** 抓失敗只快取 2 分鐘。 */
const DEGRADED_TTL_MS = 2 * MIN;

const UA = { "User-Agent": "Mozilla/5.0 (compatible; StockWeb/1.0)" };

function compact(iso: string): string {
  return iso.replaceAll("-", "");
}

async function twseJson<T>(url: string): Promise<T> {
  const res = await fetchWithTimeout(url, 10_000, { headers: UA });
  return (await res.json()) as T;
}

async function orNull<T>(label: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (err) {
    console.warn(`[events] ${label} 抓取失敗：`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** 處置股原始清單（上市＋上櫃，含近 40 天公告；有效期間由呼叫端用 activeDisposals 篩）。v2（2026-12-29）：原因欄去 HTML 標籤（parse.ts plainText）。 */
export async function fetchDisposalsRaw(): Promise<{ twse: DisposalStock[] | null; tpex: DisposalStock[] | null }> {
  const today = taipeiTodayIso();
  const [twse, tpex] = await Promise.all([
    cachedWithDegradedNullTtl(`events:twse-punish:${compact(today)}:v2`, ANNOUNCE_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("證交所處置股", async () =>
        parseTwsePunish(
          await twseJson(`https://www.twse.com.tw/rwd/zh/announcement/punish?response=json&startDate=${compact(addDays(today, -40))}&endDate=${compact(today)}`)
        )
      )
    ),
    cachedWithDegradedNullTtl(`events:tpex-disposal:v2`, ANNOUNCE_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("櫃買處置股", async () => parseTpexDisposal(await fetchTpexJson("https://www.tpex.org.tw/openapi/v1/tpex_disposal_information", 10_000)))
    ),
  ]);
  return { twse, tpex };
}

/** 注意股（上市＋上櫃，各自最近一個公布日）。 */
export async function fetchAttention(): Promise<{ twse: AttentionStock[] | null; tpex: AttentionStock[] | null }> {
  const today = taipeiTodayIso();
  const [twse, tpex] = await Promise.all([
    cachedWithDegradedNullTtl(`events:twse-notice:${compact(today)}:v2`, ANNOUNCE_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("證交所注意股", async () =>
        latestAttention(
          parseTwseNotice(
            await twseJson(`https://www.twse.com.tw/rwd/zh/announcement/notice?response=json&startDate=${compact(addDays(today, -7))}&endDate=${compact(today)}`)
          )
        )
      )
    ),
    cachedWithDegradedNullTtl(`events:tpex-warning:v2`, ANNOUNCE_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("櫃買注意股", async () => latestAttention(parseTpexWarning(await fetchTpexJson("https://www.tpex.org.tw/openapi/v1/tpex_trading_warning_information", 10_000))))
    ),
  ]);
  return { twse, tpex };
}

/** 除權除息預告（上市＋上櫃）。 */
export async function fetchExDividends(): Promise<ExDividendEvent[]> {
  const [twse, tpex] = await Promise.all([
    cachedWithDegradedNullTtl(`events:twse-exdiv:v1`, EX_DIVIDEND_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("證交所除權息預告", async () => parseTwseExDividend(await twseJson("https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL")))
    ),
    cachedWithDegradedNullTtl(`events:tpex-exdiv:v1`, EX_DIVIDEND_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("櫃買除權息預告", async () => parseTpexExDividend(await fetchTpexJson("https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost", 10_000)))
    ),
  ]);
  return [...(twse ?? []), ...(tpex ?? [])];
}

function dayTtl(date: string): number {
  return date >= taipeiTodayIso() ? SAME_DAY_TTL_MS : CLOSED_DAY_TTL_MS;
}

/**
 * 個股當沖成交股數（上市＋上櫃最新一個交易日）。
 * 上市要帶日期：用盤後日行情整包（twOffHoursQuote 的快取）裡台積電的資料日當作最新交易日，
 * 這樣當沖股數跟成交量是同一天，算比率才對得上。
 */
export async function fetchDayTrades(): Promise<DayTradeStat[]> {
  const ref = await getTwDailyBar("2330", "TWSE").catch(() => undefined);
  const twseDate = ref?.date;
  const [twse, tpex] = await Promise.all([
    twseDate
      ? cachedWithDegradedNullTtl(`events:twse-daytrade:${compact(twseDate)}:v1`, dayTtl(twseDate), DEGRADED_TTL_MS, () =>
          orNull("證交所當沖", async () =>
            parseDayTradeTables(await twseJson(`https://www.twse.com.tw/rwd/zh/dayTrading/TWTB4U?response=json&date=${compact(twseDate)}&selectType=All`), "TWSE")
          )
        )
      : Promise.resolve(null),
    cachedWithDegradedNullTtl(`events:tpex-daytrade:v1`, SAME_DAY_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("櫃買當沖", async () => parseDayTradeTables(await fetchTpexJson("https://www.tpex.org.tw/www/zh-tw/intraday/stat?type=Daily&response=json", 10_000), "TPEx"))
    ),
  ]);
  return [...(twse?.rows ?? []), ...(tpex?.rows ?? [])];
}

/** 借券賣出餘額（上市＋上櫃最新一個交易日）。 */
export async function fetchSbl(): Promise<SblShortStat[]> {
  const [twse, tpex] = await Promise.all([
    cachedWithDegradedNullTtl(`events:twse-sbl:${compact(taipeiTodayIso())}:v1`, SAME_DAY_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("證交所借券賣出", async () => {
        const rows = parseTwseSbl(await twseJson("https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U?response=json"));
        return rows.length ? rows : null;
      })
    ),
    cachedWithDegradedNullTtl(`events:tpex-sbl:v1`, SAME_DAY_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull("櫃買借券賣出", async () => {
        const rows = parseTpexSbl(await fetchTpexJson("https://www.tpex.org.tw/openapi/v1/tpex_margin_sbl", 15_000));
        return rows.length ? rows : null;
      })
    ),
  ]);
  return [...(twse ?? []), ...(tpex ?? [])];
}

/** 法說會（公開資訊觀測站月表；一個市場一個月一個請求，12 小時快取）。 */
export async function fetchInvestorConferences(year: number, month: number): Promise<InvestorConference[]> {
  const boards: Array<[TwBoard, string]> = [
    ["TWSE", "sii"],
    ["TPEx", "otc"],
  ];
  const out: InvestorConference[] = [];
  // 循序（不並發）打公開資訊觀測站，降低被限流機率。
  for (const [board, typek] of boards) {
    const list = await cachedWithDegradedNullTtl(`events:mops-conf:${typek}:${year}${String(month).padStart(2, "0")}:v1`, MOPS_TTL_MS, DEGRADED_TTL_MS, () =>
      orNull(`法說會 ${typek} ${year}/${month}`, async () => {
        const body = new URLSearchParams({ encodeURIComponent: "1", step: "1", firstin: "1", off: "1", TYPEK: typek, year: String(year - 1911), month: String(month), co_id: "" });
        const res = await fetchWithTimeout("https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1", 15_000, {
          method: "POST",
          headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" },
          body: body.toString(),
        });
        const html = await res.text();
        // 查無資料時頁面沒有表格，回空陣列是正常結果；頁面格式整個不對（例如被擋）才算失敗。
        if (!html.includes("myTable")) return html.includes("查無") ? [] : null;
        return parseMopsInvestorConferences(html, board);
      })
    );
    if (list) out.push(...list);
  }
  return out;
}

/** 某檔的成交量（股）與資料日，算當沖比用（盤後日行情整包快取，不多打請求）。 */
export async function dailyVolumeOf(symbol: string, board: TwBoard): Promise<{ date: string; volume: number } | undefined> {
  const bar = await getTwDailyBar(symbol, board).catch(() => undefined);
  return bar ? { date: bar.date, volume: bar.volume } : undefined;
}
