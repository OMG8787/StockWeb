import { NextRequest, NextResponse } from "next/server";
import { readEvalRecords, readLearningSummary } from "@/lib/ai/learning/learningStore";

/**
 * AI 學習循環的彙總（src/proxy.ts 密碼閘內）：
 * - GET /api/learning：成績看板彙總（每日學習工作產生；還沒跑過是 summary: null）。
 * - GET /api/learning?records=1[&from=YYYY-MM-DD&to=YYYY-MM-DD]：已算過獎勵的逐筆紀錄
 *   （scripts/update-lessons.py、scripts/backtest/weights.ts --from-site 用）。
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** 樣本變小的原因（資料遷移），沒寫會讓人以為紀錄被重置 */
const SAMPLE_NOTE =
  "2026-12-28 起評等紀錄寫進新資料庫（Turso），12/27 以前的紀錄還在舊資料庫（Upstash），預計 2027-01-01 後合併回來；合併前 summary 的 evaluated／matured 只含 sample.from 之後的紀錄，不是重置。";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  try {
    if (sp.get("records") === "1") {
      const from = sp.get("from") ?? undefined;
      const to = sp.get("to") ?? undefined;
      if ((from && !DAY.test(from)) || (to && !DAY.test(to))) {
        return NextResponse.json({ error: "from／to 必須是 YYYY-MM-DD" }, { status: 400 });
      }
      const items = await readEvalRecords(from, to);
      return NextResponse.json({ count: items.length, items });
    }
    // 樣本起訖（FBcb7e68：12/28 資料庫換 Turso 後 evaluated 從數百筆變 80 筆卻沒有說明）
    const [summary, records] = await Promise.all([readLearningSummary(), readEvalRecords().catch(() => [])]);
    const days = records.map((r) => r.day).sort();
    return NextResponse.json({
      summary,
      sample: {
        from: days[0] ?? null,
        to: days.at(-1) ?? null,
        records: records.length,
        note: SAMPLE_NOTE,
      },
    });
  } catch (err) {
    console.error("[learning] 讀取失敗:", err);
    return NextResponse.json({ error: "讀取學習彙總失敗" }, { status: 500 });
  }
}
