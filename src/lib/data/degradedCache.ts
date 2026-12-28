import { peekCached, readThroughSwr, writeCached, type SwrPolicy } from "./cache";

/**
 * 四個降級變體共用的選項。`staleWhileRevalidateMs` 語意同 cache.ts 的
 * CachedOptions：過期但在寬限期內先回舊值、背景重算。降級值（null／空／殘缺）
 * 不給寬限期，背景重算得到降級值時也不覆蓋舊的好值。不傳＝原本行為逐字不變。
 */
export interface DegradedCacheOptions {
  staleWhileRevalidateMs?: number;
  /** 同 cache.ts CachedOptions.revalidateWaitMs。 */
  revalidateWaitMs?: number;
  /** 同 cache.ts CachedOptions.staleFloorMs。 */
  staleFloorMs?: number;
}

/** 單值版本才有：背景重算拿到新值時，跟手上的舊值比較後決定要存哪一個（見 cache.ts SwrPolicy.reconcile）。 */
export interface DegradedNullCacheOptions<T> extends DegradedCacheOptions {
  reconcile?: (fresh: T | null, previous: T | null) => T | null;
}

// SWR 路徑的同 key 單飛（傳統路徑各自的 inFlight map 維持原樣不動）。
const swrInFlight = new Map<string, Promise<unknown>>();

function swrSingleFlight<S>(key: string, run: () => Promise<S>): Promise<S> {
  const pending = swrInFlight.get(key);
  if (pending) return pending as Promise<S>;
  const promise = Promise.resolve()
    .then(run)
    .finally(() => {
      swrInFlight.delete(key);
    });
  swrInFlight.set(key, promise);
  return promise;
}

function readSwr<S>(key: string, swrMs: number, load: () => Promise<S>, policy: SwrPolicy<S>): Promise<S> {
  return swrSingleFlight(key, () => readThroughSwr(key, swrMs, load, policy));
}

/**
 * `cached()` 的變體：算出來是**空清單**時只給一個很短的 TTL，真的算出資料才
 * 給正常的長 TTL。
 *
 * 2026-09-20 正式站實際踩到的 bug：AI 問答被問「有沒有 MACD 跟 KD 都黃金交叉
 * 的股票」時，連續 30 分鐘以上都回答「資料裡沒有提供台股的技術指標篩選清單，
 * 只有美股的」——台股整個區塊憑空消失。根因不是計算太慢或逾時（實測台股前 120
 * 檔的 3 個月 K 線在併發 20 下只要約 10 秒、120/120 全部成功），而是：
 * `searchStocks({market:"TW"})` 在某個瞬間因為上游（TWSE/TPEx 報價或清單）
 * 暫時性降級而回傳 0 筆，`getTechnicalScreen("TW")` 於是算出 `[]`，這個 `[]`
 * 就被 `cached()` 當成正常結果**整整存活 30 分鐘**。更糟的是每 5 分鐘一次的
 * warm-cache 排程重新呼叫時只會讀到這份快取的 `[]`，不會重算，所以系統完全
 * 沒有自我修復的機會，只能乾等 TTL 到期。
 *
 * 這跟 universe.ts 早先修過的「TW_UNIVERSE_DEGRADED_TTL_MS」是同一類問題，
 * 做法也刻意跟那邊一致：用 peekCached/writeCached 自己決定要寫多長的 TTL，
 * 並自己補一個 single-flight 旗標（`cached()` 內建的去重在這裡用不到，而這兩
 * 份資料都很昂貴，沒有去重會讓多個同時進來的 cache miss 各自重跑一次全市場
 * 掃描）。空結果仍然會被短暫快取（而不是完全不快取），是為了避免上游真的掛掉
 * 時每一個請求都去重打一次全市場掃描。
 */
const degradedEmptyInFlight = new Map<string, Promise<unknown[]>>();

export async function cachedListWithDegradedEmptyTtl<T>(
  key: string,
  ttlMs: number,
  degradedTtlMs: number,
  load: () => Promise<T[]>,
  opts: DegradedCacheOptions = {}
): Promise<T[]> {
  const swrMs = opts.staleWhileRevalidateMs ?? 0;
  if (swrMs > 0) {
    return readSwr(key, swrMs, load, {
      ttlFor: (value) => (value.length > 0 ? ttlMs : degradedTtlMs),
      isDegraded: (value) => value.length === 0,
      revalidateWaitMs: opts.revalidateWaitMs,
      staleFloorMs: opts.staleFloorMs,
    });
  }
  const hit = await peekCached<T[]>(key);
  if (hit) return hit;
  const pending = degradedEmptyInFlight.get(key);
  if (pending) return (await pending) as T[];
  const promise = (async () => {
    const value = await load();
    await writeCached(key, value, value.length > 0 ? ttlMs : degradedTtlMs);
    return value;
  })();
  degradedEmptyInFlight.set(key, promise as Promise<unknown[]>);
  try {
    return await promise;
  } finally {
    degradedEmptyInFlight.delete(key);
  }
}

/**
 * 同一個概念的單值版本：抓到資料才給正常 TTL，抓不到（`null`）只給一個很短的
 * 降級 TTL。
 *
 * 2026-09-21 為了修 `/api/indices` 間歇性漏掉台股加權指數（TAIEX）而加。原本
 * `getIndices()` 是用 `cached()` 逐檔快取，抓失敗時 `catch` 回傳的 `null`
 * **會被當成正常結果**寫進記憶體快取**跟共用的 Redis**，存活整個 TTL
 * （台股盤中 60 秒、其餘 20 秒）。也就是說上游只要掉一次連線，全站每一位
 * 訪客的首頁大盤卡片就會有最長 60 秒都顯示「大盤指數目前無法取得」，即使
 * 上游下一秒就恢復了也一樣——這正是那個 bug 被觀察到的樣子（同一時間直接打
 * 上游 t00 明明有資料）。
 *
 * 注意 `peekCached()` 對「沒有這個 key」回傳 `undefined`、對「這個 key 存的
 * 就是 null」回傳 `null`，兩者可以區分，所以這裡用 `!== undefined` 判斷命中，
 * 不能沿用上面陣列版的 `if (hit)`（`null` 是 falsy，會被誤判成 miss、讓降級
 * 快取形同不存在）。
 */
const degradedNullInFlight = new Map<string, Promise<unknown>>();

export async function cachedWithDegradedNullTtl<T>(
  key: string,
  ttlMs: number,
  degradedTtlMs: number,
  load: () => Promise<T | null>,
  opts: DegradedNullCacheOptions<T> = {}
): Promise<T | null> {
  const swrMs = opts.staleWhileRevalidateMs ?? 0;
  if (swrMs > 0) {
    return readSwr<T | null>(key, swrMs, load, {
      ttlFor: (value) => (value === null ? degradedTtlMs : ttlMs),
      isDegraded: (value) => value === null,
      revalidateWaitMs: opts.revalidateWaitMs,
      staleFloorMs: opts.staleFloorMs,
      reconcile: opts.reconcile,
    });
  }
  const hit = await peekCached<T | null>(key);
  if (hit !== undefined) return hit;
  const pending = degradedNullInFlight.get(key);
  if (pending) return (await pending) as T | null;
  const promise = (async () => {
    const value = await load();
    await writeCached(key, value, value === null ? degradedTtlMs : ttlMs);
    return value;
  })();
  degradedNullInFlight.set(key, promise);
  try {
    return (await promise) as T | null;
  } finally {
    degradedNullInFlight.delete(key);
  }
}

/**
 * 第三個變體：`Map` 版本，「降級」不是「完全空的」而是**筆數遠低於預期規模**
 * （`isDegraded` 自己判斷，通常是「回傳筆數 < 預期規模的一半」這種寬鬆門檻，
 * 只抓真的很嚴重的降級、不誤判成交量小年節前後這種正常波動）。
 *
 * 2026-09-21 追查「台股候選池（`searchStocks({market:"TW", sortBy:"turnover"})`）
 * 間歇性大幅縮水」（曾經在不同時刻分別回傳過 0筆／50筆／1535筆）時發現：這條
 * 路徑背後的 `getMarketQuoteMap()` 用的是普通 `cachedMap()`，代表萬一某次
 * 全市場批次抓取只成功一部分（例如只抓到50檔），這份殘缺的報價表會被當成
 * 正常結果整個快取滿 TTL（盤中60秒／盤後120秒）——跟 `/api/indices` 那次的
 * 放大器問題是同一個模式，只是這裡的「壞」不是 null／空陣列，而是「筆數異常
 * 偏低」。這個函式補上這一層防護：篩數正常才給正常 TTL，篩數異常偏低只給短
 * 命的 `degradedTtlMs`，讓系統能盡快自我修復，不用乾等一整個正常 TTL。
 *
 * 儲存格式比照 `cachedMap()`：轉成 `Array<[K, V]>` 存（Map 本身不能直接
 * JSON 序列化），讀出來再轉回 Map。
 */
const degradedMapInFlight = new Map<string, Promise<Array<[unknown, unknown]>>>();

export async function cachedMapWithDegradedShortTtl<K, V>(
  key: string,
  ttlMs: number,
  degradedTtlMs: number,
  isDegraded: (map: Map<K, V>) => boolean,
  load: () => Promise<Map<K, V>>,
  opts: DegradedCacheOptions = {}
): Promise<Map<K, V>> {
  const swrMs = opts.staleWhileRevalidateMs ?? 0;
  if (swrMs > 0) {
    // 降級判斷要在 Map 上做（呼叫端的 isDegraded 吃 Map），存的是 entries 陣列。
    const degradedEntries = (entries: Array<[K, V]>) => isDegraded(new Map(entries));
    const entries = await readSwr<Array<[K, V]>>(key, swrMs, async () => Array.from((await load()).entries()), {
      ttlFor: (value) => (degradedEntries(value) ? degradedTtlMs : ttlMs),
      isDegraded: degradedEntries,
      revalidateWaitMs: opts.revalidateWaitMs,
      staleFloorMs: opts.staleFloorMs,
    });
    return new Map(entries);
  }
  const hit = await peekCached<Array<[K, V]>>(key);
  if (hit) return new Map(hit);
  const pending = degradedMapInFlight.get(key);
  if (pending) return new Map((await pending) as Array<[K, V]>);
  const promise = (async () => {
    const value = await load();
    const entries = Array.from(value.entries());
    await writeCached(key, entries, isDegraded(value) ? degradedTtlMs : ttlMs);
    return entries;
  })();
  degradedMapInFlight.set(key, promise as Promise<Array<[unknown, unknown]>>);
  try {
    return new Map(await promise);
  } finally {
    degradedMapInFlight.delete(key);
  }
}

/**
 * 第四個變體：一般物件版本，「降級」由呼叫端的 `isDegraded` 判斷（例如一包資料裡
 * 有幾項沒抓到）。2026-09-30 為 FRED 總經資料（macro.ts）新增：一包 9 個序列只要有
 * 一個暫時抓失敗，不該讓「缺一項」的結果存活整整幾小時的正常 TTL。值必須能過 JSON。
 */
const degradedPredicateInFlight = new Map<string, Promise<unknown>>();

export async function cachedWithDegradedPredicate<T>(
  key: string,
  ttlMs: number,
  degradedTtlMs: number,
  isDegraded: (value: T) => boolean,
  load: () => Promise<T>,
  opts: DegradedCacheOptions = {}
): Promise<T> {
  const swrMs = opts.staleWhileRevalidateMs ?? 0;
  if (swrMs > 0) {
    return readSwr<T>(key, swrMs, load, {
      ttlFor: (value) => (isDegraded(value) ? degradedTtlMs : ttlMs),
      isDegraded,
      revalidateWaitMs: opts.revalidateWaitMs,
      staleFloorMs: opts.staleFloorMs,
    });
  }
  const hit = await peekCached<T>(key);
  if (hit !== undefined && hit !== null) return hit;
  const pending = degradedPredicateInFlight.get(key);
  if (pending) return (await pending) as T;
  const promise = (async () => {
    const value = await load();
    await writeCached(key, value, isDegraded(value) ? degradedTtlMs : ttlMs);
    return value;
  })();
  degradedPredicateInFlight.set(key, promise);
  try {
    return (await promise) as T;
  } finally {
    degradedPredicateInFlight.delete(key);
  }
}
