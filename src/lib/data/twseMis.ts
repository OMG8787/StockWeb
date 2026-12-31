/**
 * 證交所盤中即時報價（mis.twse.com.tw getStockInfo，2026-12-31 從 twse.ts 拆出）：MIS 列解析、快照新鮮度與重抓、盤前試撮判斷、單檔與批次報價。
 * 上櫃（tpex.ts）共用 fetchMisRows／試撮判斷；日K、基本面、籌碼等官方日資料仍在 twse.ts。
 */

import { chunk, fetchWithTimeout, mapWithConcurrency } from "./cache";
import { NO_TRADE_MID_ESTIMATE_NOTE, PRE_OPEN_TRIAL_NOTE } from "./types";
import type { Quote } from "./types";
import { findInUniverse } from "./universe";
import { isTwQuoteWindow } from "@/lib/pollingSchedule";

interface MisRow {
  /** 1＝試撮（開盤前 08:30～09:00 與收盤前集合競價的模擬撮合），0＝一般 */
  ts?: string;
  c: string; // code
  n: string; // name
  z: string; // current price, "-" if no trade yet today
  y: string; // previous close
  o: string; // open
  h: string; // high
  l: string; // low
  v: string; // 累積成交量，單位是「張」（1 張 = 1000 股），需乘 1000 才能跟 STOCK_DAY 的股數對齊
  b?: string; // 揭示買價，最多 5 檔、以 "_" 分隔，第一檔是目前最佳買價
  a?: string; // 揭示賣價，最多 5 檔、以 "_" 分隔，第一檔是目前最佳賣價
  // 最近一筆實際成交（時間+價格），漲跌停鎖住時最可靠的「目前價格」來源——
  // 見下方 rowToQuote 內的說明。
  trade?: { z?: string };
  // 這筆資料所屬的交易日（YYYYMMDD）。非交易時段判斷 MIS 資料可不可信靠它，
  // 見 pollingSchedule.ts 的 classifyTwQuoteTradeDate()。
  d?: string;
  // 最近一筆成交的時間：t＝台北時間 "HH:MM:SS"，tlong＝epoch 毫秒（字串）。
  t?: string;
  tlong?: string;
}

/**
 * MIS 一列的「上游資料時間」（ISO）：優先用 tlong（epoch 毫秒），沒有才用 `d`＋`t`（台北時間）組。
 * 兩者都沒有或不合理（非有限數、早於 2020 年、晚於現在 5 分鐘以上）就回 undefined——寧可不顯示，
 * 也不顯示錯的資料時間。twse.ts／tpex.ts 共用。
 */
export function misTradeTimeIso(row: { d?: string; t?: string; tlong?: string }, now: number = Date.now()): string | undefined {
  let ms = row.tlong && /^\d{10,}$/.test(row.tlong) ? Number(row.tlong) : NaN;
  if (!Number.isFinite(ms) && row.d && /^\d{8}$/.test(row.d) && row.t && /^\d{1,2}:\d{2}:\d{2}$/.test(row.t)) {
    const [h, m, s] = row.t.split(":");
    ms = Date.parse(`${row.d.slice(0, 4)}-${row.d.slice(4, 6)}-${row.d.slice(6, 8)}T${h.padStart(2, "0")}:${m}:${s}+08:00`);
  }
  if (!Number.isFinite(ms) || ms < Date.parse("2020-01-01T00:00:00Z") || ms > now + 5 * 60_000) return undefined;
  return new Date(ms).toISOString();
}

/**
 * MIS getStockInfo 的請求網址（上市／上櫃／指數共用，tpex.ts 也用這個）。`exCh` 是 "tse_2330.tw|otc_6488.tw" 這種
 * 管線分隔清單。帶 `_=<現在毫秒>` 跟 MIS 官方網頁一致（2026-10-06 在正式站實測：有無這個參數、
 * 瀏覽器 UA、session cookie 回的資料完全相同，**落後不是快取造成的**，見 fetchMisRows）。
 */
export function misQuoteUrl(exCh: string, now: number = Date.now()): string {
  return `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${exCh}&json=1&delay=0&_=${now}`;
}

/**
 * MIS 回應裡「這份快照是幾點的」（queryTime.sysDate＋sysTime，台北時間）→ epoch 毫秒；缺值回 undefined。
 */
export function misSnapshotMs(data: { queryTime?: { sysDate?: string; sysTime?: string } }): number | undefined {
  const { sysDate, sysTime } = data.queryTime ?? {};
  if (!sysDate || !sysTime || !/^\d{8}$/.test(sysDate) || !/^\d{1,2}:\d{2}:\d{2}$/.test(sysTime)) return undefined;
  const [h, m, s] = sysTime.split(":");
  const ms = Date.parse(`${sysDate.slice(0, 4)}-${sysDate.slice(4, 6)}-${sysDate.slice(6, 8)}T${h.padStart(2, "0")}:${m}:${s}+08:00`);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * 2026-10-06 使用者「盤中報價不夠即時」追查的第二層根因：MIS 後端有多台節點，**資料新舊不一**。
 * 在正式站函式內直接連打 MIS（2317，每次 `_` 都不同）：同一支股票，09:57:24 回 sysTime 09:57:18，
 * 09:57:54 卻回 sysTime 09:56:02（比上一次還舊、落後 112 秒）；有無 `_`、瀏覽器 UA、session cookie 結果相同，
 * 所以不是我們或 CDN 的快取，是打到落後的節點。對策：只在盤中、只對「指定幾檔」的請求（單檔、關注清單批次，
 * 不含全市場 40 塊）——回應快照時間比「這個 instance 看過最新的 MIS 快照」落後超過 STALE_TOLERANCE_MS 時，
 * 立刻再打（最多 MIS_STALE_RETRIES 次、間隔 MIS_STALE_RETRY_GAP_MS），挑快照最新的那份回傳。
 * 不會因此無限重打：重試次數有上限，且只有「確定落後」才重試。
 */
const MIS_STALE_TOLERANCE_MS = 15_000;
const MIS_STALE_RETRIES = 2;
const MIS_STALE_RETRY_GAP_MS = 250;
/**
 * 連續撮合時段（開盤後 1 分鐘～收盤前 5 分鐘）內，快照比現在落後超過這麼久就視為落後節點
 * （不需要參考任何歷史：冷啟動的 instance 第一次請求就打到落後節點時也能擋）。健康節點實測
 * 落後現在 0~20 秒；13:25 之後與 09:01 之前快照可能暫停更新，不套用這條。
 */
const MIS_WALL_CLOCK_STALE_MS = 35_000;
function inContinuousTrading(ms: number): boolean {
  if (!isTwQuoteWindow(new Date(ms))) return false;
  const taipei = new Date(ms + 8 * 3_600_000);
  const minutes = taipei.getUTCHours() * 60 + taipei.getUTCMinutes();
  return minutes >= 9 * 60 + 1 && minutes <= 13 * 60 + 25;
}
/**
 * 2026-10-07 盤中實驗（正式站 Vercel 函式內 12 種請求變體 × 多輪）的根因：MIS 後端**依 ex_ch 字串各自快取一份快照**，
 * 同一字串重打回同一份舊快照（快照年齡中位 46 秒、最大 100+ 秒）；`_` 時間戳、UA、Referer、session cookie、
 * delay、no-cache header、http 皆無影響。在 ex_ch 末端加一個隨機的不存在代號（rows 不會回傳該代號）＝
 * 唯一快取鍵，每次都拿到剛產生的快照（快照年齡≈0，成交資料年齡中位 46→約 14 秒）。
 * 只用在「指定幾檔」的請求（useGuard）；全市場表維持穩定字串，避免 40 塊全部繞過後端快取。
 */
export function withUniqueMisKey(exCh: string): string {
  return `${exCh}|tse_9${Math.floor(1000 + Math.random() * 9000)}.tw`;
}

/** 這個 instance 看過最新的 MIS 快照時間（跨請求共用）。 */
let freshestMisSnapshotMs = 0;

/** 測試用：重置模組內的「最新快照」記憶。 */
export function resetMisSnapshotMemory(): void {
  freshestMisSnapshotMs = 0;
}

/**
 * 抓 MIS 一個 ex_ch 清單的列。`retryStale` 為 true 且在盤中時，遇到落後的節點會重打並挑最新快照。
 * 失敗（逾時、HTTP 錯誤）照舊往外丟，由呼叫端處理。
 */
export async function fetchMisRows<T = MisRow>(
  exCh: string,
  timeoutMs: number,
  opts: { retryStale?: boolean } = {}
): Promise<T[]> {
  const startedAt = Date.now();
  const useGuard = opts.retryStale === true && isTwQuoteWindow(new Date(startedAt));
  let best: { rows: T[]; snapshot: number } | undefined;
  for (let attempt = 0; ; attempt++) {
    const res = await fetchWithTimeout(misQuoteUrl(useGuard ? withUniqueMisKey(exCh) : exCh), timeoutMs, {
      headers: { Referer: "https://mis.twse.com.tw/stock/index.jsp" },
    });
    const data = (await res.json()) as { msgArray?: T[]; queryTime?: { sysDate?: string; sysTime?: string } };
    const rows = data.msgArray ?? [];
    const snapshot = misSnapshotMs(data);
    if (snapshot === undefined) return rows; // 沒有快照時間：沒辦法判斷新舊，照用
    if (!best || snapshot > best.snapshot) best = { rows, snapshot };
    freshestMisSnapshotMs = Math.max(freshestMisSnapshotMs, snapshot);
    const behind =
      freshestMisSnapshotMs - best.snapshot > MIS_STALE_TOLERANCE_MS ||
      (inContinuousTrading(Date.now()) && Date.now() - best.snapshot > MIS_WALL_CLOCK_STALE_MS);
    // 已經耗掉大半逾時額度就不再重打（輪詢請求最多等 6 秒）。
    const tooSlow = Date.now() - startedAt > timeoutMs / 2;
    if (!useGuard || !behind || attempt >= MIS_STALE_RETRIES || tooSlow) return best.rows;
    await new Promise((r) => setTimeout(r, MIS_STALE_RETRY_GAP_MS));
  }
}

/** MIS 的 `d`（YYYYMMDD）→ ISO 日期；格式不對就 undefined。twse.ts/tpex.ts 共用。 */
export function misDateToIso(d: string | undefined): string | undefined {
  return d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : undefined;
}

/** First (best) price out of MIS's "_"-separated bid/ask depth string. */
function bestDepthPrice(depth: string | undefined): number | undefined {
  if (!depth) return undefined;
  const value = parseFloat(depth.split("_")[0]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * 開盤前試撮：ts＝1 且今天成交量 0（收盤前集合競價也標 ts＝1，但那時已有成交量，不算）。
 * 上市（rowToQuote）與上櫃（tpex.ts rowToOtcQuote）共用這個判斷與報價組法。
 */
export function isMisPreOpenTrial(row: { ts?: string; v?: string }): boolean {
  return row.ts === "1" && (parseInt(row.v ?? "", 10) || 0) === 0;
}

/** 試撮列 → 以昨收頂上、標 preOpenTrial（之後由 twOffHoursQuote 換成前一交易日官方日行情）。 */
export function misPreOpenTrialQuote(row: { c: string; n?: string; y: string; d?: string }, prevClose: number): Quote {
  const p = round2(prevClose);
  return {
    symbol: row.c,
    market: "TW",
    name: row.n || findInUniverse(row.c, "TW")?.name || row.c,
    price: p,
    change: 0,
    changePercent: 0,
    open: p,
    high: p,
    low: p,
    prevClose: p,
    volume: 0,
    currency: "TWD",
    updatedAt: new Date().toISOString(),
    priceNote: PRE_OPEN_TRIAL_NOTE,
    tradeDate: misDateToIso(row.d),
    noTradeYet: true,
    preOpenTrial: true,
  };
}

function rowToQuote(row: MisRow): Quote | null {
  const prevClose = parseFloat(row.y);
  if (!Number.isFinite(prevClose)) return null; // no real data at all for this code — not a real listed stock
  if (isMisPreOpenTrial(row)) return misPreOpenTrialQuote(row, prevClose);

  // `z` (last trade) sits at "-" for most stocks most of the time — TWSE
  // only updates it when a trade actually prints, which for anything but
  // the most liquid names can mean long stretches with no update even
  // while the bid/ask book keeps moving. Falling back straight to
  // yesterday's close (as this used to) made ~90% of stocks read a flat
  // 0.00% all session and let the displayed price sit outside the
  // (correctly live-updating) high/low range. The midpoint of the current
  // best bid/ask is a live, TWSE-sourced approximation of where the stock
  // actually is trading right now.
  //
  // Confirmed live: a stock locked at its 漲停/跌停 (limit up/down) price can
  // hit BOTH fallbacks at once — top-level `z` blanks to "-" right in the
  // gap between prints, AND the opposite side of the book is empty (e.g.
  // limit-up: no one is willing to sell, so `a` reads "-") while the
  // remaining side's best entry can itself be a "0.0000" sentinel that
  // `bestDepthPrice` correctly rejects (`value > 0`) — so `bid`/`ask` are
  // BOTH undefined too, and this used to fall all the way through to
  // `prevClose`, misreporting a stock genuinely locked +10% as a flat 0%
  // change (caught live on 驊宏資/6148 while it was limit-up-locked).
  // `trade.z` — the last actually-executed trade — stays populated through
  // exactly this gap, so it's tried before resorting to the bid/ask
  // midpoint, which is only a live *approximation* anyway.
  let last = parseFloat(row.z);
  let noTradeYet = false;
  if (!Number.isFinite(last) || row.z === "-" || row.z === "") {
    const tradeLast = row.trade?.z ? parseFloat(row.trade.z) : NaN;
    if (Number.isFinite(tradeLast) && tradeLast > 0) {
      last = tradeLast;
    } else {
      const bid = bestDepthPrice(row.b);
      const ask = bestDepthPrice(row.a);
      last = bid != null && ask != null ? (bid + ask) / 2 : bid ?? ask ?? prevClose;
      noTradeYet = bid == null && ask == null;
    }
  }
  const change = last - prevClose;
  const known = findInUniverse(row.c, "TW");
  // MIS's v is in 張 (board lots); STOCK_DAY's 成交股數 (used for chart
  // volume) is in raw shares. Normalize to shares here so a stock's
  // headline volume and its chart's volume bars are the same unit and
  // don't disagree by 1000x.
  const volumeShares = (parseInt(row.v, 10) || 0) * 1000;

  return {
    symbol: row.c,
    market: "TW",
    name: row.n || known?.name || row.c,
    price: round2(last),
    change: round2(change),
    changePercent: prevClose ? round2((change / prevClose) * 100) : 0,
    open: round2(parseFloat(row.o) || last),
    high: round2(parseFloat(row.h) || last),
    low: round2(parseFloat(row.l) || last),
    prevClose: round2(prevClose),
    volume: volumeShares,
    currency: "TWD",
    updatedAt: new Date().toISOString(),
    // 今天一張都沒成交的冷門股，上面算出來的 last/change 其實是委買賣中價
    // 估算，不是真的成交價變動——沒有這個註記，畫面/AI會把估算值講成好像
    // 真的漲跌過。見 NO_TRADE_MID_ESTIMATE_NOTE 定義處的說明。
    priceNote: volumeShares === 0 ? NO_TRADE_MID_ESTIMATE_NOTE : undefined,
    tradeDate: misDateToIso(row.d),
    tradeTime: misTradeTimeIso(row),
    ...(noTradeYet ? { noTradeYet: true } : {}),
  };
}

export async function fetchTwseQuote(stockNo: string): Promise<Quote> {
  const rows = await fetchMisRows<MisRow>(`tse_${stockNo}.tw`, 4000, { retryStale: true });
  const row = rows[0];
  const quote = row && rowToQuote(row);
  if (!quote) throw new Error(`No TWSE quote for ${stockNo}`);
  return quote;
}

/**
 * MIS supports querying many stocks in one request via a pipe-separated
 * ex_ch list. Listing pages (search/highlights/homepage movers) were each
 * calling fetchTwseQuote() per stock — 20+ concurrent requests to an
 * endpoint meant for single-stock lookups, which tends to get rate-limited
 * or time out under that load and silently fall back to mock data for the
 * whole list. One batched request is far more likely to actually succeed.
 *
 * Now that the universe can run into the low hundreds of stocks (see
 * getTwUniverse in ./universe), a single request would build an
 * enormous query string, so the symbol list is chunked into a handful of
 * parallel requests instead of one unbounded one. Kept well under what
 * MIS has been observed to accept in one request — better to fire a few
 * more small parallel chunks than risk one oversized request getting
 * truncated or rejected outright.
 */
const QUOTE_BATCH_CHUNK_SIZE = 50;

/**
 * 同時最多幾塊在飛。原本是無上限的 `Promise.all(chunks.map(...))`，也就是一次
 * 全市場報價更新就對 `mis.twse.com.tw` 開約 22 個同時連線；`tpex.ts` 的
 * `fetchTpexQuotesBatch()` 打的是**同一台主機**、又同時開約 18 個
 * （兩者在 `marketQuoteMap.ts` 裡是並行的），合計約 40 個。
 *
 * 2026-09-21 追查「`/api/indices` 間歇性獨缺 TAIEX」時實測確認：MIS 被併發量
 * 惹到時不會回 429，而是靜默關掉連線（Node 端 `fetch failed / other side
 * closed`）或直接卡到逾時，而且會把來源 IP 短暫封鎖數分鐘——夾在同一波併發裡
 * 送出的單檔 t00 查詢因此常常是被丟掉的那一個。完整根因見
 * `marketIndices.ts` 的 `getIndices()` 說明。
 *
 * 這個上限套用在**每一個呼叫端**，所以 TWSE+TPEx 同時跑時真正的天花板是
 * 兩倍（16 個），不是 8 個——刻意用兩個獨立的 `mapWithConcurrency` 而不是一個
 * 跨檔案的共用號誌，是為了不讓全市場批次把「使用者正在看的那一檔個股報價」
 * 也一起排隊卡住。16 相對於原本的 40 已經是 2.5 倍的收斂，而分波送出對這個
 * 端點的實測總耗時影響很小（每塊本來就是幾百毫秒等級）。
 *
 * 這也跟這個檔案裡 `MONTH_FETCH_CONCURRENCY`、以及 `cache.ts` 的
 * `mapWithConcurrency()` 說明所寫的同一個原則一致：對單一上游無上限扇出，
 * 正是會把整站連坐拖進限流的那種行為。
 */
export const MIS_BATCH_CONCURRENCY = 8;

/** `retryStale`：只有「指定幾檔」的呼叫端（關注清單）開，全市場表不開（40 塊重打會變成請求風暴），見 fetchMisRows。 */
export async function fetchTwseQuotesBatch(stockNos: string[], opts: { retryStale?: boolean } = {}): Promise<Map<string, Quote>> {
  const map = new Map<string, Quote>();
  if (stockNos.length === 0) return map;

  const chunks = chunk(stockNos, QUOTE_BATCH_CHUNK_SIZE);
  const results = await mapWithConcurrency(chunks, MIS_BATCH_CONCURRENCY, async (group) => {
    const chExpr = group.map((s) => `tse_${s}.tw`).join("|");
    try {
      return await fetchMisRows<MisRow>(chExpr, 6000, opts);
    } catch {
      return [];
    }
  });
  for (const row of results.flat()) {
    const quote = rowToQuote(row);
    if (quote) map.set(row.c, quote);
  }
  return map;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
