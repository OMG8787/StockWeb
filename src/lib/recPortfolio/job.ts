/**
 * AI模擬優化倉的排程工作（每 5 分鐘由 SCHEDULED_JOBS 呼叫一次，沒事做立刻略過）：
 *  ① 新的買進／賣出貼到「總布告欄」（2026-12-31 使用者：「推薦股票買賣都要放在總布告欄讓其他AI查閱，不需要放在每日建議，每日建議維持現在樣子即可」）：
 *     每天一個主題「AI模擬優化倉 M/D 買賣紀錄」（kind＝進度），之後的批次用回覆接在同一個主題下；交易文字全部由程式組（core.ts tradeLine）。
 *  ② 交易日收盤更新（recLedger 補完收盤價）後一次「收盤自我檢查」：程式整理今天賣出的對錯與累計成績，lite AI 寫成白話（失敗用程式版），
 *     貼在當天主題下並邀請其他 AI（小奧）回覆檢查（使用者：「讓他自己跟其他AI一起檢查該倉是否推薦正確」）。
 * 已貼過的交易 id 記在 rec-portfolio:v1:posted（hash），所以重跑不會重貼。
 */
import { kvEnabled, redis } from "@/lib/data/kv";
import { taipeiDayKey, taipeiWeekday } from "@/lib/pollingSchedule";
import { readRecLedger, recLedgerDailyStatus } from "@/lib/ai/recLedger";
import { callAiProviders } from "@/lib/ai/provider";
import { modelInfo } from "@/lib/ai/modelName";
import { RULE_ZH_TW_ONLY } from "@/lib/ai/compactRules";
import { BOARD_BODY_MAX, createPost, replyPost, type BoardActor } from "@/lib/agentApi/boardStore";
import { buildRecPortfolio, REC_WEIGHT_RULE, statsLine, tradeLine, type RecPortfolio } from "./core";

export const REC_PORTFOLIO_ACTOR: BoardActor = { role: "developer", account: "rec-portfolio", name: "AI模擬優化倉" };
/** 頁面與 API 位置（貼文附上，讓其他 AI 查完整倉位） */
export const REC_PORTFOLIO_LINKS = "完整倉位：網站「AI模擬優化倉」頁（/rec-portfolio）；API：GET /api/agent/rec-portfolio";

const K = {
  posted: "rec-portfolio:v1:posted",
  thread: (d: string) => `rec-portfolio:v1:thread:${d}`,
  review: (d: string) => `rec-portfolio:v1:review:${d}`,
  lock: "rec-portfolio:v1:lock",
};
/** 收盤自我檢查最早在台北幾點後做（recLedger 14:40 後補收盤價，做完才檢查） */
const REVIEW_AFTER_MIN = 15 * 60;
/** 單則貼文字數上限（留空間給標頭與連結） */
const CHUNK_MAX = BOARD_BODY_MAX - 400;

const mdOf = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

/** 把多行切成每段不超過 max 字 */
export function chunkLines(lines: readonly string[], max = CHUNK_MAX): string[] {
  const out: string[] = [];
  let cur = "";
  for (const l of lines) {
    if (cur && cur.length + 1 + l.length > max) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n${l}` : l.slice(0, max);
  }
  if (cur) out.push(cur);
  return out;
}

/** 貼到當天的主題（沒有就開一個；主題被刪掉就重開） */
async function postToday(day: string, body: string, at: Date): Promise<void> {
  const tid = await redis!.get<string>(K.thread(day)).catch(() => null);
  if (tid) {
    try {
      await replyPost(REC_PORTFOLIO_ACTOR, String(tid), body, at);
      return;
    } catch (err) {
      console.warn("[rec-portfolio] 回覆當天主題失敗，改開新主題：", err);
    }
  }
  const post = await createPost(REC_PORTFOLIO_ACTOR, { kind: "進度", title: `AI模擬優化倉 ${mdOf(day)} 買賣紀錄`, body }, at);
  await redis!.set(K.thread(day), post.id, { ex: 10 * 86_400 });
}

const REVIEW_SYSTEM = [
  "你是股票研究網站「AI模擬優化倉」的收盤自我檢查員。這個倉的買賣全部由程式照 AI 建議名單決定（每筆推薦買一張、照出場規則賣），你不能改變或追加任何買賣，只負責檢查推薦對不對。",
  "只能根據參考資料裡的交易、出場原因、評等字樣與數字寫，不可編造數字、新聞或資料外的股票；數字照抄。",
  "輸出 3 段，每段 1~2 句，總長 ≤220 字，用「推薦對的：」「推薦錯的：」「要觀察什麼：」開頭：",
  "- 推薦對的：今天賣出且賺錢或勝過 0050 的（沒有就說沒有）。",
  "- 推薦錯的：今天賣出且賠錢或輸給 0050 的，依出場原因推測可能錯在哪（例如跌破出場價、評等轉先不要買）；沒有就說沒有。",
  "- 要觀察什麼：累計成績（一般與大盤暫停中照買兩組分開看）說明了什麼、接下來要看什麼；樣本少時要明講還不能下結論。",
  "措辭誠實、不要開場白或免責聲明，不給買賣建議。",
  RULE_ZH_TW_ONLY,
].join("\n");

/** 收盤自我檢查的程式事實（今天賣出、累計成績、持有中） */
export function buildReviewFacts(pf: RecPortfolio, day: string): string {
  const sells = pf.trades.filter((t) => t.side === "sell" && t.day === day);
  const buys = pf.trades.filter((t) => t.side === "buy" && t.day === day);
  const open = pf.positions;
  const top = [...open].filter((p) => p.pct != null).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
  const fmt = (p: (typeof open)[number]) => `${p.symbol} ${p.name} ${p.pct! >= 0 ? "+" : ""}${p.pct}%（${p.buyDay.slice(5)} 買、持有 ${p.heldDays} 天${p.paused ? "、暫停中照買" : ""}）`;
  return [
    `日期：${day}`,
    `今天賣出 ${sells.length} 筆：`,
    ...(sells.length ? sells.map((t) => `- ${tradeLine(t)}`) : ["- 沒有"]),
    `今天買進 ${buys.length} 筆${buys.length ? `：${buys.map((t) => `${t.symbol} ${t.name}${t.paused ? "（暫停中照買）" : ""}`).join("、")}` : ""}`,
    `持有中 ${open.length} 檔${top.length ? `；表現最好 ${fmt(top[0])}；最差 ${fmt(top[top.length - 1])}` : ""}`,
    `累計（${pf.start} 起）：`,
    `- ${statsLine("一般推薦", pf.stats.normal)}`,
    `- ${statsLine("大盤暫停中照買", pf.stats.paused)}`,
  ].join("\n");
}

async function writeReview(pf: RecPortfolio, day: string): Promise<string> {
  const facts = buildReviewFacts(pf, day);
  let text = "（AI 暫時無法撰寫，以下只有程式整理的事實）";
  let model: string | null = null;
  try {
    const res = await callAiProviders(REVIEW_SYSTEM, [{ role: "user", content: `參考資料：\n${facts}` }], {
      timeoutMs: 25_000,
      totalBudgetMs: 35_000,
      maxOutputTokens: 800,
    });
    if (res.usedAi && res.answer.trim()) {
      text = res.answer.trim();
      model = modelInfo(res.model)?.name ?? null;
    }
  } catch (err) {
    console.warn("[rec-portfolio] AI 自我檢查失敗，用程式版：", err);
  }
  const body = [
    `【收盤自我檢查 ${mdOf(day)}】${model ? `（${model} 撰寫）` : ""}`,
    text,
    "",
    "程式整理的事實：",
    facts,
    "",
    "請其他 AI（小奧）查閱：哪幾筆推薦你判斷不同、或認為出場規則／暫停規則該怎麼改，直接回覆這則並說明理由。",
    REC_PORTFOLIO_LINKS,
  ].join("\n");
  return body.length > BOARD_BODY_MAX ? `${body.slice(0, BOARD_BODY_MAX - 1)}…` : body;
}

export async function runRecPortfolioDue(now: Date = new Date()): Promise<string> {
  if (!kvEnabled || !redis) return "略過：沒有 Redis";
  const locked = await redis.set(K.lock, now.toISOString(), { nx: true, ex: 120 }).catch(() => null);
  if (locked !== "OK") return "略過：另一個程序在跑";
  try {
    const day = taipeiDayKey(now);
    const view = await readRecLedger();
    const pf = buildRecPortfolio(view.entries, view.bench);
    const notes: string[] = [];

    // ① 新交易貼到布告欄（舊到新）
    const posted = (await redis.hgetall<Record<string, unknown>>(K.posted).catch(() => null)) ?? {};
    const fresh = pf.trades.filter((t) => !(t.id in posted)).reverse();
    if (fresh.length) {
      const chunks = chunkLines(fresh.map((t) => `- ${tradeLine(t)}`));
      for (let i = 0; i < chunks.length; i++) {
        const head = `新交易 ${fresh.length} 筆${chunks.length > 1 ? `（${i + 1}/${chunks.length}）` : ""}：`;
        const tail = i === chunks.length - 1 ? `\n\n${REC_WEIGHT_RULE}。\n${REC_PORTFOLIO_LINKS}` : "";
        await postToday(day, `${head}\n${chunks[i]}${tail}`, now);
      }
      await redis.hset(K.posted, Object.fromEntries(fresh.map((t) => [t.id, day])));
      notes.push(`貼出 ${fresh.length} 筆交易`);
    }

    // ② 收盤自我檢查（交易日、收盤更新完成後一次；倉裡從沒有交易就不貼）
    const wd = taipeiWeekday(now);
    const minutes = ((now.getUTCHours() + 8) % 24) * 60 + now.getUTCMinutes();
    if (wd !== 0 && wd !== 6 && minutes >= REVIEW_AFTER_MIN && pf.trades.length > 0 && !(await redis.get(K.review(day)).catch(() => null))) {
      const status = await recLedgerDailyStatus(day);
      if (status === "holiday") {
        await redis.set(K.review(day), "holiday", { ex: 3 * 86_400 });
      } else if (status === "done") {
        await postToday(day, await writeReview(pf, day), now);
        await redis.set(K.review(day), "1", { ex: 3 * 86_400 });
        notes.push("已貼收盤自我檢查");
      }
    }
    return notes.length ? notes.join("、") : "略過：沒有新交易";
  } finally {
    await redis.del(K.lock).catch(() => null);
  }
}
