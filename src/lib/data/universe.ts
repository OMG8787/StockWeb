import { peekCached, writeCached } from "./cache";
import type { Market } from "./types";
import { TW_UNIVERSE_SEED, US_NAME_ALIASES, US_UNIVERSE } from "./universeData";

export { US_UNIVERSE };

export interface UniverseEntry {
  symbol: string;
  market: Market;
  name: string;
  sector: string;
  currency: string;
  /**
   * Internal routing detail for TW entries only — which board this stock
   * actually trades on, used by lib/data/index.ts to pick the right
   * per-symbol fetch (TWSE 上市 vs TPEx 上櫃 vs Emerging 興櫃). Not part of
   * the public Market contract ("TW" | "US" stays as-is everywhere outside
   * this internal routing). Absent/undefined is treated as "TWSE" so every
   * pre-existing seed/US entry needs no changes.
   */
  exchange?: "TWSE" | "TPEx" | "Emerging";
  /**
   * 證券種類：沒有＝一般股票；"etf"＝ETF（2026-10-15 使用者：「ETF 似乎都沒抓到，搜尋 00406A 抓不到」）。
   * ETF 查得到、有報價／K線、出現在搜尋頁，但不進 AI 建議與技術訊號共振這類「個股」推薦池（那些用公司基本面／籌碼評分）。
   */
  kind?: "etf";
}


// Deliberately NOT lowered to the site-wide 5-min refresh standard applied
// elsewhere (fundamentals/chips/momentum/briefs/news — see
// FUNDAMENTALS_TTL_MS in lib/data/index.ts): this caches WHICH companies
// exist and their official industry classification, not any figure that
// actually moves during a trading day. A company doesn't newly list or
// change industry category between one 5-minute window and the next, so
// refetching this ~1700-company combined TWSE+TPEx listing every 5 minutes
// would be 288 refetches/day of something that changes maybe a few times a
// year, for zero real freshness gain. TW_UNIVERSE_DEGRADED_TTL_MS below is
// the one exception that already refreshes fast — that's for retrying a
// FAILED fetch quickly, not for freshness of a successful one.
const TW_UNIVERSE_TTL_MS = 24 * 60 * 60_000;
// Bounds how many TW symbols downstream code batch-fetches quotes/charts
// for at once (search results, rankings, momentum screening) — TWSE lists
// roughly 1000 companies, and rankings/momentum screens need to stay
// responsive rather than firing hundreds of concurrent requests. Capped,
// not fabricated: everything past the cap simply isn't included in THOSE
// screens, the same way an unreachable quote is omitted rather than
// replaced with a guess — this does not limit which stocks a single-stock
// lookup (by code, or by name via findSymbolByName) can find; see
// twFullCompanySnapshot above, which is never capped.
//
// Raised 200 -> 500 -> 1200. A user compared this site's TW coverage
// against TWSE's own official listing count and found ~600 real, currently-
// listed companies (roughly a third of the whole market) missing purely
// because they sorted past the 500th slot — this cap, not a data-source
// gap. TWSE's own open-data company listing (t187ap03_L) reports 1094 real
// listings; 1200 covers that with headroom for new listings without needing
// another bump soon. Confirmed live this is safe to raise: TPEx's own
// MAX_TPEX_UNIVERSE below already sits at 900 (covering TPEx's real ~891
// count) using the *same* mis.twse.com.tw chunked-batch mechanism (50
// symbols per pipe-separated request) since TPEx quotes were switched onto
// it — so 1200/50 = 24 chunks for TWSE is the same order of magnitude as
// TPEx's already-proven 900/50 = 18, not a new scale of load. Re-verified
// /api/search?market=TW still returns promptly and with correct data at
// 1200 (see PROGRESS.md for the actual measured response).
const MAX_TWSE_UNIVERSE = 1200;
// TPEx (上櫃) headroom, added alongside MAX_TWSE_UNIVERSE above when TPEx
// coverage was built. Deliberately a SEPARATE cap per exchange rather than
// one shared MAX_TW_UNIVERSE — TPEx's whole-market quote snapshot
// (fetchTpexQuoteSnapshot in tpex.ts) is always ONE request no matter how
// many TPEx symbols end up in this universe, unlike TWSE's batch fetch
// which is chunked per 50 symbols — so raising this number doesn't add any
// concurrent-request risk to TPEx's own upstream the way raising TWSE's cap
// would.
//
// Originally 300: an Opus QA pass found 信驊(5274) — a well-known, widely
// discussed TPEx chip-design stock — excluded from /api/search purely
// because it sorted past the 300th spot in fetchTpexListedCompanies' own
// paid-in-capital ordering, even though single-symbol lookups (quote/chart/
// AI chat) worked fine for it since those don't go through this cap at all.
// Raised to 900 — comfortably above TPEx's real ~891 OTC stock count — since
// there's no concurrency cost to justify capping this exchange tightly the
// way MAX_TWSE_UNIVERSE's 500 is (that one IS chunked batch requests). This
// is a ceiling for correctness/future headroom, not an active constraint:
// every real TPEx stock should now appear in search/rankings.
const MAX_TPEX_UNIVERSE = 900;
// ETF（上市＋上櫃）的上限：2026-10-15 實測上市 241、上櫃 118 檔；上市 ETF 的報價走同一個 MIS 分塊批次（50 檔一塊），約多 5 塊。
const MAX_ETF_UNIVERSE = 450;

// Kept in sync (best-effort, in the background) so the synchronous
// findInUniverse/sectorsFor helpers below get the fuller official list as
// soon as it's been fetched once, without every caller having to await it.
// Two separate snapshots on purpose: `twUniverseSnapshot` is capped (see
// MAX_TW_UNIVERSE) for anything that batch-fetches live quotes for the whole
// list (search/rankings/momentum) — that cap exists to protect TWSE's
// unofficial batch-quote endpoint from too much concurrent load, a real
// constraint. But `findSymbolByName`/`findInUniverse` never batch-fetch
// anything themselves — they're a single dictionary lookup — so capping
// *them* to the same 200 was an unnecessary side effect of reusing one
// snapshot for both jobs. A user reported the AI/chat/search-by-name
// couldn't find "many stocks" and their P/E, monthly revenue etc. came back
// missing; the underlying data endpoints (BWIBBU_ALL, monthly revenue,
// quarterly EPS — see twse.ts) already cover the full ~1000-company listing
// regardless of this cap, so the actual bug was that the *name lookup*
// itself never got past the first 200 whenever a real stock's Chinese name
// was typed into chat/search instead of its numeric code.
let twUniverseSnapshot: UniverseEntry[] = TW_UNIVERSE_SEED;
let twFullCompanySnapshot: UniverseEntry[] = TW_UNIVERSE_SEED;
/** 一個可以拿來在文字裡比對的名稱（公司全名、去掉 Inc./Corp. 後的簡稱，或
 *  美股的中文俗名），以及它對應到哪一檔股票。 */
interface NameLookupTerm {
  /** 已經轉成小寫，比對時不用每次再轉一遍。 */
  term: string;
  entry: UniverseEntry;
}

// Pre-built and pre-sorted (longest *term* first) once per getTwUniverse()
// refresh, not on every findSymbolByName() call — that function runs on
// every chat message, and re-sorting ~1000+ entries per call would be
// wasted work repeated on a hot path for a list that only actually changes
// once a day.
//
// Sorted by the length of each individual match term rather than by
// entry.name.length: those two used to disagree whenever a match candidate
// wasn't the full legal name, and adding Chinese aliases for US stocks
// (US_NAME_ALIASES) made that gap matter. A 3-character alias like 「特斯拉」
// hangs off an entry whose name ("Tesla Inc.") is 10 characters long, so
// ordering by entry.name.length would let it be tried *before* a longer,
// more specific Taiwanese company name — exactly the "shorter name steals
// the match" failure findAllSymbolsByName's claimed-range logic exists to
// prevent. Ordering by the term actually being searched for keeps the
// "longest, most specific match wins" rule true for every candidate form.
let nameLookupTerms: NameLookupTerm[] | undefined;

/**
 * Built on first use rather than eagerly at module load. buildNameLookupTerms
 * reads CORP_SUFFIX_PATTERN and US_NAME_ALIASES, both `const`s declared
 * further down this file — a `const` is in its temporal dead zone until its
 * own declaration statement runs, so evaluating this at the top of the module
 * would throw a ReferenceError the instant anything imported this file. (The
 * old entry-based pool got away with eager initialization only because it
 * sorted on `entry.name.length` and touched neither of those constants.)
 */
function getNameLookupTerms(): NameLookupTerm[] {
  if (!nameLookupTerms) nameLookupTerms = buildNameLookupTerms(TW_UNIVERSE_SEED);
  return nameLookupTerms;
}

const MIN_NAME_MATCH_LENGTH = 2;

// Same problem as STOPWORDS above, just on the Chinese-name side instead of
// the English-ticker side: a company's OFFICIAL short name can coincide with
// an everyday word, and a plain substring match then hijacks any sentence
// that happens to use that word in its ordinary sense. Confirmed via a real
// production incident (Opus QA, 2026-09-21): asking "殖利率最高的有哪些股票？
// 請附上殖利率數字" got misread as naming 數字(5287, TPEx) purely because the
// question ends with the word "數字" ("number/figure") — verified directly
// against the exchange's own listing (`/api/symbol-lookup?q=數字` on this
// site) that "數字" genuinely IS 5287's real, official short name, not a bug
// in how this file derives it. Because targets.length becomes non-zero, the
// whole ranking-screen grounding path never runs and the model has to answer
// "no data" for a question the site could actually answer — same failure
// shape as "MACD/RSI got treated as unknown US tickers" that STOPWORDS
// exists to prevent, just triggered by an ordinary Chinese word instead of a
// technical acronym.
//
// A blanket length increase (e.g. requiring 3+ characters) isn't a safe fix
// here: plenty of real, commonly-referenced TW companies have genuinely
// 2-character short names people actually type as-is (台泥, 中鋼, 台塑, 統一,
// 鴻海, 台達, 廣達…) — raising the floor would break all of those instead of
// just this one collision. So this is a small, curated exclusion list in the
// same spirit as STOPWORDS: only add a name here once it's been confirmed to
// (a) be a real official short name that (b) also reads as ordinary
// vocabulary common enough that a sentence using the word in its normal
// sense is far more likely than someone actually meaning this specific,
// otherwise-obscure company. Excluding a term here only blocks *name-based*
// sentence parsing (guessSymbolsFromText/findAllSymbolsByName/
// findSymbolByName) — the numeric code (e.g. "5287") still resolves fine
// through SYMBOL_PATTERN in symbolResolve.ts, and the search box's own
// separate contains-match function is untouched, so someone who deliberately
// types "數字" into the search box to find this company can still find it.
const AMBIGUOUS_CN_NAME_STOPWORDS = new Set(["數字"]);

function buildNameLookupTerms(twCompanies: UniverseEntry[]): NameLookupTerm[] {
  const terms: NameLookupTerm[] = [];
  for (const entry of [...twCompanies, ...US_UNIVERSE]) {
    for (const candidate of matchCandidates(entry)) {
      if (candidate.length >= MIN_NAME_MATCH_LENGTH && !AMBIGUOUS_CN_NAME_STOPWORDS.has(candidate)) {
        terms.push({ term: candidate.toLowerCase(), entry });
      }
    }
  }
  return terms.sort((a, b) => b.term.length - a.term.length);
}

/**
 * The full TW stock universe, sourced from TWSE's official open-data
 * company listing (see fetchTwseListedCompanies in ./twse) instead of a
 * small hand-picked list. Falls back to the seed list if the official
 * endpoint is unreachable — never a fabricated one.
 */
/**
 * Applies MAX_TW_UNIVERSE without letting the cap decide *which* stocks
 * survive by accident. TWSE's listing comes back ordered by 公司代號, so a
 * plain `slice(0, 100)` keeps codes 1101-~1800 (水泥/食品/塑膠/紡織…) and
 * drops every stock a Taiwanese user actually looks for — 2330 台積電,
 * 2317 鴻海, 2454 聯發科, 2412 中華電 and the whole 28xx 金融 block are all
 * above the cut. That silently emptied the TW side of the site of anything
 * recognizable: 焦點排行, 漲跌幅榜, 成交量榜, 技術訊號共振股 and the daily
 * brief were ranking only obscure traditional-industry small caps.
 *
 * So the hand-curated seed (the well-known large caps) is placed first and
 * the rest of the official list fills the remaining slots. Entries still
 * carry TWSE's own official name/industry — the seed only decides priority,
 * never the data itself, and a seed symbol that isn't actually listed
 * anymore simply doesn't appear.
 */
/**
 * Applied per-exchange (see MAX_TWSE_UNIVERSE/MAX_TPEX_UNIVERSE above) so
 * TPEx entries can never crowd out TWSE's existing, already-tuned slice (or
 * vice versa) — a single shared cap over the concatenated list would let
 * whichever exchange's companies happen to come first fill most of the
 * budget.
 */
function capOne(companies: UniverseEntry[], seed: UniverseEntry[], max: number): UniverseEntry[] {
  const official = new Map(companies.map((e) => [e.symbol, e]));
  const picked = new Map<string, UniverseEntry>();
  for (const s of seed) {
    const match = official.get(s.symbol);
    if (match) picked.set(match.symbol, match);
  }
  for (const entry of companies) {
    if (picked.size >= max) break;
    if (!picked.has(entry.symbol)) picked.set(entry.symbol, entry);
  }
  return Array.from(picked.values()).slice(0, max);
}

/**
 * 興櫃（exchange === "Emerging"）**刻意完全不進入這個回傳值**，這是產品決策
 * 不是遺漏，理由三個，都跟「這個網站是給沒有股市背景的家人看的」直接相關：
 *
 * 1. 興櫃沒有漲跌幅限制，單日 ±30% 是常態。這個回傳值餵的是漲跌幅排行、
 *    成交量榜、技術訊號共振股、今日建議——只要把興櫃混進去，這些「今天漲最多」
 *    的榜單幾乎每天都會被興櫃股洗版，而使用者看榜單時的預期是上市櫃。
 * 2. 興櫃是議價交易、流動性極低（實測某個交易日 361 檔裡有 18 檔整天 0 成交），
 *    均線/RSI/MACD 這類技術指標套在這種成交結構上算出來的數字沒有意義。
 * 3. 興櫃是「準備上市櫃的過渡階段」，風險本來就明顯高於上市櫃，不適合出現在
 *    一個會直接給「建議買進」的清單裡。
 *
 * **但興櫃股票完全查得到**：getTwUniverse() 回傳前會把含興櫃的完整清單寫進
 * twFullCompanySnapshot，所以搜尋框、代號/中文名查詢、個股頁、AI 問答全部都
 * 認得興櫃股票（那些路徑走的是單檔查詢，不是這裡的批次報價清單）。要改這個
 * 決策的話，要連同上面三點一起重新評估，不要只因為「看起來少收了東西」就加。
 */
function capUniverse(companies: UniverseEntry[]): UniverseEntry[] {
  const twse = companies.filter((e) => e.kind !== "etf" && (e.exchange == null || e.exchange === "TWSE"));
  const tpex = companies.filter((e) => e.kind !== "etf" && e.exchange === "TPEx");
  // ETF 自己一組上限（不跟公司搶 MAX_TWSE_UNIVERSE 的名額）；上市約 240、上櫃約 120 檔
  const etfs = companies.filter((e) => e.kind === "etf").slice(0, MAX_ETF_UNIVERSE);
  // TW_UNIVERSE_SEED is all-TWSE, so it only ever matches (and only ever
  // needs to be checked against) the twse partition; tpex has no hand-picked
  // seed — fetchTpexListedCompanies' own paid-in-capital sort already puts
  // its well-known large caps first, so a plain cap-to-N does the
  // equivalent job for that partition.
  return [...capOne(twse, TW_UNIVERSE_SEED, MAX_TWSE_UNIVERSE), ...capOne(tpex, [], MAX_TPEX_UNIVERSE), ...etfs];
}

// "-v4": this key's SHAPE changed when TPEx was merged in (TWSE-only ->
// TWSE+TPEx) — bumping the key (same pattern as news-feed:v1 -> v2
// elsewhere in this codebase) forces every instance to recompute on next
// read instead of serving whatever pre-TPEx list this key already holds in
// Redis for up to its full 24h TTL. Went through v2 and v3 first: v2 was
// bumped when TPEx first merged in, but real traffic hit (and cached, for
// the full 24h TTL) a TWSE-only result in the window before
// fetchTpexListedCompanies' reliability was actually fixed; v3 was bumped
// right after that fix landed, but got unlucky and ALSO cached a TWSE-only
// result on its very first computation (the ~1MB company-listing fetch can
// still fail outright even with a large byte-resume budget). That second
// poisoning is what motivated the asymmetric-TTL logic below — from v4
// onward, a degraded (TPEx-empty) result is no longer trusted with the
// full 24h TTL a genuine success deserves.
// "-v5": bumped again when 興櫃 (Emerging) entries joined this merged list —
// same reasoning as the v2->v4 history above, this key's CONTENT shape
// changed, and without a bump every instance would keep serving the
// pre-興櫃 list out of Redis for up to the full 24h TTL, making emerging
// stocks look like they still aren't covered.
// "-v6"：2026-10-15 加入 ETF（kind: "etf"），內容形狀改變，同上理由升版。
const TW_UNIVERSE_CACHE_KEY = "tw-universe-full-raw-v7"; // v7（2026-12-28）：丟掉證交所失敗時存了 24 小時的 SEED 版
// How long a DEGRADED (TPEx came back empty — meaning its fetch almost
// certainly failed, since a real company listing is never actually empty)
// merge result is trusted before the next request gets a fresh attempt.
// Deliberately much shorter than TW_UNIVERSE_TTL_MS: a genuine 24h-cacheable
// success and "we don't have TPEx data yet, retry soon" are different
// enough situations that they shouldn't share a TTL.
const TW_UNIVERSE_DEGRADED_TTL_MS = 5 * 60_000;

// Single-flight guard for the (relatively expensive, whole-market) compute
// below — getTwUniverse() is called on most search/chat/momentum requests,
// and without this, several concurrent cache-miss callers would each kick
// off their own redundant TWSE+TPEx fetch. peekCached/writeCached (unlike
// cached()) don't provide this on their own, since they're the "read what's
// there, or compute-and-write-with-a-chosen-TTL" building blocks used here
// specifically to support the asymmetric TTL above.
let universeComputePromise: Promise<UniverseEntry[]> | undefined;

export async function getTwUniverse(): Promise<UniverseEntry[]> {
  const { fetchTwseListedCompanies } = await import("./twse");
  const { fetchTpexListedCompanies } = await import("./tpex");
  const { fetchEmergingListedCompanies } = await import("./emerging");
  const { fetchTwseEtfList } = await import("./twse");
  const { fetchTpexEtfList } = await import("./tpex");
  // Cache holds the FULL uncapped official list (TWSE + TPEx merged) — the
  // cap is applied fresh on every read (cheap: an in-memory filter over an
  // already-fetched array), so the raw full list is always available for
  // name lookups even though this function's own return value stays capped
  // for callers that batch-fetch live quotes for everything it returns.
  // Each exchange's fetch is wrapped in its own try/catch (not one try
  // around both) so a TPEx outage never takes down TWSE's listing or vice
  // versa — matching the "degrade gracefully per source" pattern already
  // used for e.g. getIndices' per-index try/catch. No symbol-collision risk
  // merging the two: TW stock codes are allocated from one shared national
  // registry, TWSE and TPEx never reuse the same code for different
  // companies.
  const cachedValue = await peekCached<UniverseEntry[]>(TW_UNIVERSE_CACHE_KEY);
  let full: UniverseEntry[];
  if (cachedValue) {
    full = cachedValue;
  } else if (universeComputePromise) {
    full = await universeComputePromise;
  } else {
    universeComputePromise = (async () => {
      const [twse, tpex, emerging, twseEtf, tpexEtf] = await Promise.all([
        fetchTwseListedCompanies().catch(() => []),
        fetchTpexListedCompanies().catch(() => []),
        fetchEmergingListedCompanies().catch(() => []),
        fetchTwseEtfList().catch(() => []),
        fetchTpexEtfList().catch(() => []),
      ]);
      // TWSE failing outright falls back to the hand-curated (all-TWSE) seed
      // as before — TPEx succeeding independently must never be the reason
      // every TWSE stock silently vanishes from the universe.
      const twseFinal = twse.length > 0 ? twse : TW_UNIVERSE_SEED;
      // ETF（上市＋上櫃）接在各自公司清單後面；同一代號只留第一次出現（公司清單優先）
      const seenCodes = new Set<string>();
      const merged = [...twseFinal, ...twseEtf, ...tpex, ...tpexEtf, ...emerging].filter((e) => {
        if (seenCodes.has(e.symbol)) return false;
        seenCodes.add(e.symbol);
        return true;
      });
      // 降級 TTL 的判斷條件只看 TPEx（維持原本的行為）：那份清單空掉幾乎必然
      // 代表抓取失敗，而且它會直接讓上櫃股從排行/搜尋消失，屬於嚴重降級。興櫃
      // 清單空掉的影響小得多（興櫃本來就不進排行，只影響「查不查得到」），且
      // 它跟 TPEx 共用同一個上游主機、失敗原因通常也一樣，所以 TPEx 成功時
      // 沒必要因為興櫃單獨失敗就把整份清單的信任期縮到 5 分鐘、害整個 TW
      // universe 每 5 分鐘重抓一次全市場。
      // 2026-12-28 補：證交所清單失敗（退回內建 SEED）也要用降級 TTL——原本只看 TPEx，
      // 正式站證交所抓失敗時 SEED 被存 24 小時，5388 中磊等上市股整天查不到（FB66d7da）。
      const ttl = twse.length > 0 && tpex.length > 0 ? TW_UNIVERSE_TTL_MS : TW_UNIVERSE_DEGRADED_TTL_MS;
      await writeCached(TW_UNIVERSE_CACHE_KEY, merged, ttl);
      return merged;
    })();
    try {
      full = await universeComputePromise;
    } finally {
      universeComputePromise = undefined;
    }
  }
  twFullCompanySnapshot = full;
  nameLookupTerms = buildNameLookupTerms(full);
  const capped = capUniverse(full);
  twUniverseSnapshot = capped;
  return capped;
}

/**
 * 呼叫這個函式一次，確保 `findInUniverse()`／`searchUniverseByQuery()`／
 * `sectorsFor()` 這幾個同步讀取函式讀到的是真正完整的官方股票清單，不是一份
 * 只有幾十檔的內建SEED清單。
 *
 * 為什麼需要這個：上面 `twFullCompanySnapshot`／`twUniverseSnapshot` 這兩個
 * 模組層級變數只有在 `getTwUniverse()` 真的執行完一次之後才會是完整清單，在那
 * 之前是很小的SEED。這幾個同步函式的簽名完全看不出這個前置條件，是這個檔案
 * 最容易被忘記的一個地雷——2026-09-14（`searchUniverseByQuery`，美利達查不到）
 * 跟 2026-09-22（`findInUniverse`，關注清單產業別查不到信驊等股票）已經各自在
 * 不同呼叫端咬過一次。與其要求每個新呼叫端都自己記得寫`await getTwUniverse()
 * .catch(() => undefined)`這串（現有的`/api/sectors`、`/api/symbol-lookup`、
 * `symbolResolve.ts`都是各自手寫這行，容易漏），統一呼叫這個具名函式，之後
 * `grep -rn "ensureTwUniverseWarm"` 就能一眼看出哪些進入點已經處理過。
 *
 * 這份資料是 Redis 快取（跨所有無伺服器實例共用），非冷啟動時這裡幾乎是免費的
 * 快取命中，可以放心在任何用得到上述三個函式的 async 進入點呼叫，不用擔心效能。
 */
export async function ensureTwUniverseWarm(): Promise<void> {
  await getTwUniverse().catch(() => undefined);
}

/**
 * 名稱近似比對用（ai/fuzzyName.ts）：台股全部公司，熱門的（上限內的精選＋大型股）排前面。
 * 呼叫前必須先 `await ensureTwUniverseWarm()`。
 */
export function twCompaniesByPopularity(): UniverseEntry[] {
  const seen = new Set(twUniverseSnapshot.map((e) => e.symbol));
  return [...twUniverseSnapshot, ...twFullCompanySnapshot.filter((e) => !seen.has(e.symbol))];
}

/** 呼叫前必須先 `await ensureTwUniverseWarm()`（見上方說明），否則市場為 "TW"
 *  時查到的可能只是SEED清單、漏掉大量非超大型權值股。 */
export function findInUniverse(symbol: string, market?: Market): UniverseEntry | undefined {
  const upper = symbol.toUpperCase();
  const pool = market === "US" ? US_UNIVERSE : market === "TW" ? twFullCompanySnapshot : [...twFullCompanySnapshot, ...US_UNIVERSE];
  return pool.find((e) => e.symbol.toUpperCase() === upper);
}

// US entries carry full legal names ("Apple Inc.", "Alphabet Inc."), but
// nobody types the legal suffix when asking about a stock — matching only
// the literal full name meant "Apple" (or "apple", any case) never matched
// "Apple Inc." at all, and the AI fell back to only recognizing the bare
// ticker "AAPL". Stripped names are tried as an additional candidate rather
// than replacing the full name, so exact full-name matches (rare but
// possible) still work too.
/** 台股官方簡稱結尾的標記：「*」／全形「＊」、「-KY」（含全形連字號）。 */
const TW_NAME_MARK_PATTERN = /(?:[*＊]+|[-－]KY)$/i;
const CORP_SUFFIX_PATTERN = /[,.]?\s+(inc|corp|corporation|co|ltd|plc|company|holdings?|group)\.?$/i;


function matchCandidates(entry: UniverseEntry): string[] {
  const { name } = entry;
  const stripped = name.replace(CORP_SUFFIX_PATTERN, "").trim();
  const candidates = stripped && stripped !== name ? [name, stripped] : [name];
  // 台股官方簡稱常帶標記：結尾「*」（例：國巨*）、「-KY」（例：臻鼎-KY）。使用者打字時不會帶這些，
  // 2026-10-05 使用者📝回報「為什麼沒有國巨資料」：AI 問答完全解析不到「國巨」，因為清單裡只有「國巨*」。
  if (entry.market === "TW") {
    const plain = name.replace(TW_NAME_MARK_PATTERN, "").trim();
    if (plain && plain !== name && !candidates.includes(plain)) candidates.push(plain);
  }
  const aliases = entry.market === "US" ? US_NAME_ALIASES[entry.symbol.toUpperCase()] : undefined;
  return aliases ? [...candidates, ...aliases] : candidates;
}

/**
 * Finds a stock by scanning free-form text for a known company name as a
 * substring (e.g. picks "鴻海" out of "鴻海現在多少錢" or "台積電" out of a
 * longer sentence, or "Apple"/"apple" out of "Apple現在股價多少" via
 * matchCandidates above). Names are checked longest-first so a specific
 * match (e.g. "台積電") wins over any shorter name that happens to also be a
 * substring of the text. Comparison is case-insensitive throughout (matters
 * for English names only — lowercasing Chinese text is a no-op). Used to
 * ground the AI chat when a user types a company name instead of a
 * ticker/code.
 */
export function findSymbolByName(text: string): UniverseEntry | undefined {
  const lowerText = text.toLowerCase();
  return getNameLookupTerms().find(({ term }) => lowerText.includes(term))?.entry;
}

/**
 * Like findSymbolByName, but collects every distinct company name found in
 * the text (up to `limit`), not just the first — needed for comparison
 * questions ("A跟B比較", "2330和2454哪個好") that name more than one company
 * at once. Still checked longest-name-first (same pool ordering as
 * findSymbolByName) so a specific name is preferred over a shorter one that
 * happens to also be a substring, and results are deduped by symbol.
 *
 * Also tracks which character ranges of the text have already been claimed
 * by a longer match, and skips any shorter name whose only occurrence falls
 * entirely inside an already-claimed range — without this, "聯發科比較"
 * matches BOTH "聯發科"(2454) and "聯發"(1459, a real but unrelated textile
 * company, "聯發紡織") purely because "聯發" is a substring of "聯發科",
 * turning a two-stock comparison into an incorrect three-stock one. Only
 * checks the first occurrence of each name; a name that appears again
 * elsewhere in the text outside any claimed range is a rare enough phrasing
 * that this doesn't try to handle it specially.
 */
export function findAllSymbolsByName(text: string, limit: number): UniverseEntry[] {
  const lowerText = text.toLowerCase();
  const results: UniverseEntry[] = [];
  const seen = new Set<string>();
  const claimed: Array<[number, number]> = [];
  // Terms are already sorted longest-first across every entry (see
  // nameLookupTerms), so a company's shorter alternate spellings are simply
  // later entries in the same flat list rather than an inner loop — the
  // longest unclaimed match anywhere in the text always wins.
  for (const { term, entry } of getNameLookupTerms()) {
    if (results.length >= limit) break;
    if (seen.has(entry.symbol)) continue;
    const start = lowerText.indexOf(term);
    if (start === -1) continue;
    const end = start + term.length;
    if (claimed.some(([s, e]) => start < e && end > s)) continue;
    seen.add(entry.symbol);
    claimed.push([start, end]);
    results.push(entry);
  }
  return results;
}

/**
 * 「使用者在搜尋框打了幾個字，有哪些股票對得上？」——跟上面兩個函式方向相反。
 *
 * findSymbolByName/findAllSymbolsByName 問的是「這段文字（一整句問句）裡面有沒有
 * 包含某家公司的名字」，所以是 `使用者文字.includes(公司名)`；搜尋框要的是反過來的
 * 「公司名裡面有沒有包含使用者打的這幾個字」（`公司名.includes(使用者輸入)`）——
 * 打「台灣」要列出台灣大、台灣高鐵、台灣精材…，而不是去找一家剛好就叫「台灣」的
 * 公司（那樣會一檔都找不到）。這兩種比對不能互相取代，所以另外寫一個。
 *
 * 排序（分數小的排前面）刻意讓「打得越精準的越上面」：
 *   0 代號完全相同 / 公司名完全相同（打 2330 或「台積電」）
 *   1 代號開頭相同（打 233 → 2330、2337…）
 *   2 公司名開頭相同（打「台積」→ 台積電）
 *   3 公司名中間包含（打「電」→ 台達電、中華電…）
 * 同分再讓台股排在美股前面（使用者主力是台股），最後照代號排，確保同一組輸入
 * 每次回傳的順序都一樣（不會因為底層清單重抓而跳動）。
 *
 * 比對用 matchCandidates()，所以美股的中文俗名（特斯拉、輝達…）跟去掉 Inc./Corp.
 * 的簡稱一樣都查得到，跟 AI 問答那邊認得的名稱範圍一致。
 */
/** 呼叫前必須先 `await ensureTwUniverseWarm()`，理由同 `findInUniverse()` 上方的說明。 */
export function searchUniverseByQuery(query: string, limit: number): UniverseEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: Array<{ entry: UniverseEntry; score: number }> = [];
  const seen = new Set<string>();
  for (const entry of [...twFullCompanySnapshot, ...US_UNIVERSE]) {
    const key = `${entry.market}:${entry.symbol.toUpperCase()}`;
    if (seen.has(key)) continue;
    const symbol = entry.symbol.toLowerCase();
    let score = -1;
    const consider = (candidateScore: number) => {
      if (score === -1 || candidateScore < score) score = candidateScore;
    };
    if (symbol === q) consider(0);
    else if (symbol.startsWith(q)) consider(1);
    for (const candidate of matchCandidates(entry)) {
      const name = candidate.toLowerCase();
      if (name === q) consider(0);
      else if (name.startsWith(q)) consider(2);
      else if (name.includes(q)) consider(3);
    }
    if (score === -1) continue;
    seen.add(key);
    scored.push({ entry, score });
  }
  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.entry.market !== b.entry.market) return a.entry.market === "TW" ? -1 : 1;
    return a.entry.symbol.localeCompare(b.entry.symbol);
  });
  return scored.slice(0, limit).map((s) => s.entry);
}

/** market==="TW" 時呼叫前必須先 `await ensureTwUniverseWarm()`，理由同
 *  `findInUniverse()` 上方的說明；market==="US" 讀的是靜態內建清單，不受影響。 */
export function sectorsFor(market: Market): string[] {
  const pool = market === "TW" ? twUniverseSnapshot : US_UNIVERSE;
  const set = new Set(pool.map((e) => e.sector));
  return Array.from(set).sort();
}
