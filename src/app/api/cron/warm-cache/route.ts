import { after, NextRequest, NextResponse } from "next/server";
import { runSmartListsDue } from "@/lib/strategy/smartList";
import { runServerAlertsDue } from "@/lib/strategy/serverAlerts";
import { runRecLedgerDaily } from "@/lib/ai/recLedger";
import { runDualBoardDue } from "@/lib/dualBoard/job";
import { HEAVY_JOBS_ON_VERCEL } from "@/lib/offload";
import { runIntradaySimChecks } from "@/lib/strategy/simIntraday";
import {
  getChips,
  getChipsRatiosBatch,
  getEarnings,
  getFundamentals,
  getIndices,
  getLastTechScreenRun,
  getMaterialAnnouncements,
  getMultiSignalStocks,
  getTaifexDayFutures,
  getTaifexNightFutures,
  getTechnicalScreen,
  searchStocks,
} from "@/lib/data";
import { getMarketHistory } from "@/lib/data/marketHistory";
import { getMarketDashboard } from "@/lib/indicators/market";
import { getConceptScreen } from "@/lib/data/conceptScreen";
import { getEventCalendar, getStockEvents } from "@/lib/data/events";
import { getSectorRrg } from "@/lib/data/sectorIndices";
import { getInstitutionalRank } from "@/lib/data/institutionalRank";
import { getDailyBrief } from "@/lib/ai/brief";
import { getActionBrief } from "@/lib/ai/actionBrief";
import { getNewsFeed } from "@/lib/ai/newsfeed";
import { runLearningUpdate } from "@/lib/ai/learning/learningStore";
import { runSimPortfolio } from "@/lib/simPortfolio/run";
import { runConservativePortfolio } from "@/lib/simPortfolio/runConservative";
import { getMarketStatus } from "@/lib/marketStatus";
import { redis } from "@/lib/data/kv";
import { runLinkageForecastDaily } from "@/lib/global/linkageForecastJob";

// Triggered every few minutes by an external scheduler (see
// .github/workflows/warm-cache.yml — Vercel's own Cron is limited to once a
// day on the Hobby plan, which is nowhere near frequent enough to keep these
// caches warm) so a real visitor's request almost always reads an
// already-computed result instead of triggering the live computation.
// Optionally protected by CRON_SECRET, same convention as api/cron/daily-brief.
//
// Every cache warmed here now shares one site-wide ~5-minute freshness
// standard (see FUNDAMENTALS_TTL_MS in lib/data/index.ts for the fuller
// reasoning) and this cron itself runs on that same ~5-minute cadence, so
// warming each of them here means a real visitor almost never pays a live
// cold-computation cost even though every one of these now expires quickly:
// - the batched market-quote maps and technical-signal screen (search/
//   highlights/homepage movers)
// - the "整個市場一次回傳" whole-market datasets behind per-symbol
//   fundamentals/chips/earnings/announcements lookups — warmed via one
//   representative TW symbol (2330) each, since the underlying cache key is
//   the whole merged TWSE+TPEx map, not per-symbol
// - the daily brief, action brief, and news feed (all AI-touching)
// 2026-10-04 由 60 拉到 120：回應最晚 RESPOND_DEADLINE_MS 就送出，沒做完的項目交給
// after() 在同一次呼叫裡繼續跑完（SWR 背景重算也是）。等待上游／AI 的牆鐘時間不算
// Active CPU，所以拉長上限不會增加 CPU 用量。
export const maxDuration = 120;

// 2026-10-02 16:22 UTC 那次排程失敗就是 curl 等滿 60 秒逾時（exit 28）——所有項目
// 一起等，最慢那項拖住整個回應，Actions 紀錄裡連哪一項慢都看不到。改成最多等這麼久
// 就先回應（沒完成的標成「仍在背景執行」），其餘交給 after() 繼續。
// 2026-10-04 再由 45 秒降到 25 秒：改用 cron-job.org（免費）觸發預熱，它的請求逾時上限是 30 秒，
// 回應必須在那之前送出，否則每次都被記成失敗；沒做完的項目一樣交給 after() 繼續。
const RESPOND_DEADLINE_MS = 25_000;

// Fundamentals/chips/earnings/announcements are cached as one whole-market
// map per category (see lib/data/index.ts), not per symbol — asking for any
// single real TW symbol's data is enough to warm that entire map for every
// other symbol's lookups too. 2330 is always listed on TWSE, so it's a safe
// constant to warm with regardless of TPEx upstream health.
const WARM_PROBE_SYMBOL = "2330";

/**
 * 記下最近 20 次呼叫（時間、來源 user-agent、跑了哪些項目）：確認外部排程（cron-job.org）真的有在打、
 * 以及每次實際做了多少事。只多 2 個 Redis 指令；記錄失敗不影響預熱。
 */
const CALL_LOG_KEY = "warm-cache:log:v1";
async function recordCall(req: NextRequest, info: { full: boolean; ran: string[] }) {
  if (!redis) return;
  try {
    const prev = (await redis.get<unknown[]>(CALL_LOG_KEY)) ?? [];
    const entry = { at: new Date().toISOString(), ua: (req.headers.get("user-agent") ?? "").slice(0, 60), full: info.full, ran: info.ran.length };
    await redis.set(CALL_LOG_KEY, [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, 20), { ex: 7 * 86400 });
  } catch {
    // 記錄失敗就算了
  }
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }

  // Each entry degrades independently (logged, not thrown) so one slow/failed
  // upstream — e.g. a TPEx hiccup — never takes the whole warm-up run down
  // with it; real visitors still get correct (just possibly slower) data
  // computed on demand for whichever piece didn't warm successfully.
  // 每一項的實際結果也會回報在 HTTP 回應裡（不只寫進 console）——2026-09-20 查
  // 「AI 問答說沒有台股技術指標清單」這個 bug 時，唯一能拿到的線索就是
  // console.error，而正式站的 serverless log 在排查當下拿不到，只能靠間接量測
  // 反覆猜測是「算出空的」還是「整個拋錯」。把結果直接回在這支 cron 的回應裡，
  // 之後同類問題可以一眼看出是哪一項壞掉、壞在哪裡，不用再猜。
  const outcomes: Record<string, string> = {};
  // 每一項附上耗時（牆鐘時間，非 CPU 時間；各項同時起跑、共用上游與快取，只能當
  // 「誰最慢／誰在重算」的粗估）。讀到快取通常是幾十毫秒，明顯更久代表這次真的重算了。
  const pendingLabels: string[] = [];
  const warm = (label: string, task: Promise<unknown>) => {
    pendingLabels.push(label);
    const startedAt = Date.now();
    const took = () => `${Date.now() - startedAt}ms`;
    return task
      .then((value) => {
        outcomes[label] = `${Array.isArray(value) ? `ok (${value.length} 筆)` : value == null ? "ok (無資料)" : "ok"} ${took()}`;
        return value;
      })
      .catch((err) => {
        outcomes[label] = `失敗（${took()}）：${err instanceof Error ? err.message : String(err)}`.slice(0, 300);
        console.error(`[cron] warm-cache: ${label} warm-up failed:`, err);
      });
  };

  try {
    // 預熱項目分層（2026-10-08 使用者：不重要的資料不用每次都取，這樣才能 5 分鐘一次又不耗盡 Redis 免費額度）：
    //  - fast（每次）：行情表、指數、台指期夜盤——數字盤中每幾十秒就變，TTL 短。
    //  - slow（每小時才跑一次，或 ?full=1 強制）：技術篩選、概念篩選、訊號共振、市場歷史、籌碼比例、
    //    快報／新聞（AI）、基本面／籌碼／財報／公告整包——變動慢、重算貴；平常沒人看就讓「過期先回舊資料、
    //    背景更新」（swrPolicy）兜底，不必每 5 分鐘都翻一遍。
    //  - 市場別：台股盤中只更新台股項目、美股盤中只更新美股項目；兩邊都休市時兩邊的 slow 項目照常 30 分鐘一次。
    //  - 永遠執行：學習工作與 AI 模擬組合（自己會判斷時點，沒到時間幾乎不碰 Redis）。
    const full = req.nextUrl.searchParams.get("full") === "1";
    // 2026-12-29 Vercel Active CPU 30 天用到 98%：slow 層由每 30 分鐘改為每小時一次（整點後第一次觸發）。
    const slowDue = full || new Date().getUTCMinutes() < 5;
    const twOpen = getMarketStatus("TW") === "open";
    const usOpen = getMarketStatus("US") === "open";
    const twActive = full || twOpen || !usOpen;
    const usActive = full || usOpen || !twOpen;
    type Entry = { label: string; run: () => Promise<unknown>; market?: "TW" | "US"; slow?: boolean };
    const entries: Entry[] = [
      // 2026-12-29 起不預熱美股（搜尋、訊號共振、技術篩選）：省 Vercel Active CPU；有人查時才即時計算（swrPolicy 照常）。
      { label: "search TW", market: "TW", run: () => searchStocks({ market: "TW", sortBy: "changePercent", sortDir: "desc" }) },
      { label: "multi-signal TW", market: "TW", slow: true, run: () => getMultiSignalStocks("TW") },
      // AI 問答「多重技術指標篩選」用的全市場指標快照（成交金額前120/60檔各抓一次3個月K線）——這是這支 cron 裡
      // 最昂貴的一項，正是為什麼要在背景預熱：使用者問「有沒有MACD跟KD都黃金交叉的股票」時直接讀快取。
      { label: "technical screen TW", market: "TW", slow: true, run: () => getTechnicalScreen("TW") },
      // 概念篩選（抗壓性、上漲趨勢…，2026-10-07）：沿用技術篩選同一份母體與 K 線快取（同 key 單飛，不會重抓）。
      { label: "concept screen TW", market: "TW", slow: true, run: () => getConceptScreen() },
      { label: "indices", run: () => getIndices() },
      { label: "taifex night", run: () => getTaifexNightFutures() },
      { label: "taifex day", run: () => getTaifexDayFutures() },
      { label: "market history", slow: true, run: () => getMarketHistory() },
      // 市場儀表板（恐懼／散戶／主力／融資券，lib/indicators/market.ts）：5 分鐘快取，台股時段每次預熱。
      { label: "market dashboard", market: "TW", run: () => getMarketDashboard() },
      { label: "chips ratios packs", slow: true, run: () => getChipsRatiosBatch([WARM_PROBE_SYMBOL]).then((m) => m.get(WARM_PROBE_SYMBOL)) },
      { label: "daily brief", slow: true, run: () => getDailyBrief() },
      { label: "action brief", slow: true, run: () => getActionBrief() },
      { label: "news feed", slow: true, run: () => getNewsFeed() },
      { label: "fundamentals", market: "TW", slow: true, run: () => getFundamentals(WARM_PROBE_SYMBOL, "TW") },
      { label: "chips", market: "TW", slow: true, run: () => getChips(WARM_PROBE_SYMBOL, "TW") },
      { label: "earnings", market: "TW", slow: true, run: () => getEarnings(WARM_PROBE_SYMBOL, "TW") },
      { label: "announcements", market: "TW", slow: true, run: () => getMaterialAnnouncements(WARM_PROBE_SYMBOL, "TW") },
      // 事件行事曆（除權息、法說、處置／注意股；lib/data/events）：整包快取，用 2330 順帶預熱個股事件會用到的當沖、借券表。
      { label: "event calendar", market: "TW", slow: true, run: () => getEventCalendar(14) },
      { label: "stock events", market: "TW", slow: true, run: () => getStockEvents(WARM_PROBE_SYMBOL) },
      // 市場熱度頁：類股 RRG（週收盤，冷快取要呼叫 3 次才抓齊，靠 30 分鐘一次的 slow 層慢慢補）、法人排行（盤後資料）。
      { label: "sector rrg", market: "TW", slow: true, run: () => getSectorRrg() },
      { label: "sector rrg tpex", market: "TW", slow: true, run: () => getSectorRrg("TPEX") },
      { label: "institutional rank", market: "TW", slow: true, run: () => getInstitutionalRank("total", "buy", 1, "all") },
      // AI 學習循環的每日工作（評等紀錄算獎勵、更新權重／相似案例／成績看板）：盤中與當天已做完時立刻略過，
      // 實際只有收盤後第一次預熱會跑（一天一次，見 learning/learningStore.ts）。
      { label: "learning (daily)", run: () => runLearningUpdate().then((r) => `${r.status}${r.reason ? `：${r.reason}` : ""}`) },
      // AI 模擬投資組合（lib/simPortfolio）：08:30 盤前名單（不成交）、09:00～13:25 每 30 分鐘連續檢查、09:30／11:00／12:30 重點時點與 14:35 結算，當天該時點還沒做過才執行（冪等＋鎖；連續檢查沒成交只寫小摘要），
      // 其餘時間不打 Redis 直接略過。14:35 那次另寫一段 AI 檢討（一天一次 lite 呼叫）。
      // 推薦紀錄（歷史回顧）：交易日 14:40 後一天一次——記 0050 收盤、技術訊號共振股進出、補每筆紀錄的收盤價（recLedger.ts）
      { label: "rec ledger daily", run: () => runRecLedgerDaily() },
      // 小奧加權評分 × 本站評等雙榜（lib/dualBoard/job.ts）：交易日 16:50 建股票池、之後每次算一批，沒算完延續到隔天 08:00；
      // 其餘時間（含盤中）立刻略過、不碰資料庫。全程程式計算，不呼叫 AI。
      // 雙榜 2026-12-29 起改由 GitHub Actions 計算（lib/offload.ts）；HEAVY_JOBS_ON_VERCEL=1 才回到這裡
      ...(HEAVY_JOBS_ON_VERCEL ? [{ label: "dual board", run: () => runDualBoardDue() }] : []),
      // 我的智能清單：每個帳號自己設定的兩個時間到了就依策略掃描全市場（smartList.ts；沒到時間立刻略過）
      { label: "smart lists", run: () => runSmartListsDue() },
      // 伺服器警示：盤中每 5 分鐘、法人與融資資料公布後各一次檢查使用者設的規則（serverAlerts.ts；時段外立刻略過、不碰資料庫）
      { label: "server alerts", run: () => runServerAlertsDue() },
      // 策略庫「盤中型」模擬倉：08:30 盤前觀察（不成交）、09:00～13:25 每 30 分鐘連續檢查、10:00／11:30／13:00 重點時點（simIntraday.ts、simSlots.ts；時段外立刻略過）
      { label: "strategy sims intraday", run: () => runIntradaySimChecks() },
      // 跨指數連動預測帳本（linkageForecastJob.ts）：台北 08:00～08:25 一天一次——先計分到期的系統與 Muse 預測，再寫今天的系統預測
      // （連動＋類股輪動）；其他時間立刻略過、不碰 Redis。
      { label: "linkage forecast daily", run: () => runLinkageForecastDaily() },
      { label: "sim portfolio", run: () => runSimPortfolio().then((r) => `${r.status}${r.reason ? `：${r.reason}` : ""}`) },
      // 保守派 AI 模擬組合（2026-12-28；runConservative.ts）：同樣時點、獨立狀態與鎖，不在時點時只讀一次 doneMemo 就略過
      { label: "sim portfolio conservative", run: () => runConservativePortfolio().then((r) => `${r.status}${r.reason ? `：${r.reason}` : ""}`) },
      // Muse 提案影子組合（2026-12-28；proposal.ts）：保守派引擎＋提案參數，沒有提案時只讀一次狀態就略過
      { label: "sim portfolio muse", run: () => runConservativePortfolio({ profile: "muse" }).then((r) => `${r.status}${r.reason ? `：${r.reason}` : ""}`) },
    ];
    const due = entries.filter((e) => (!e.slow || slowDue) && (e.market !== "TW" || twActive) && (e.market !== "US" || usActive));
    for (const e of entries) if (!due.includes(e)) outcomes[e.label] = "本次略過（非此時段或未到更新時間）";
    const all = Promise.all(due.map((e) => warm(e.label, e.run())));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finishedInTime = await Promise.race([
      all.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), RESPOND_DEADLINE_MS);
      }),
    ]);
    clearTimeout(timer);
    if (!finishedInTime) {
      after(all);
      for (const label of pendingLabels) {
        if (!(label in outcomes)) outcomes[label] = `仍在背景執行（>${RESPOND_DEADLINE_MS / 1000}s）`;
      }
    }
    await recordCall(req, { full, ran: due.map((e) => e.label) });
    return NextResponse.json({
      ok: true,
      warmedAt: new Date().toISOString(),
      outcomes,
      // 只有這次請求真的重算過技術指標篩選時才會有內容（讀到快取就不會重算，
      // 這個欄位會是空的）——見 getLastTechScreenRun 的說明。
      techScreenRun: getLastTechScreenRun(),
    });
  } catch (err) {
    // Same philosophy as the daily-brief cron: a failed warm-up isn't an
    // outage, real visitors still get correct (just possibly slower) data
    // computed on demand — report it so it's visible in the scheduler's
    // run log, don't let it look like an unhandled crash.
    console.error("[cron] warm-cache failed:", err);
    return NextResponse.json({ ok: false, error: "預熱失敗" }, { status: 503 });
  }
}
