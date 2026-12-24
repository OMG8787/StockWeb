import { NextRequest, NextResponse } from "next/server";
import { CALENDAR_MAX_DAYS, getEventCalendar } from "@/lib/data/events";

/** 事件行事曆：未來 N 天（預設 14、最多 31）的除權息、法說會、財報／月營收期限、處置起訖，以及目前處置股、注意股（lib/data/events）。 */
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("days");
  const days = raw === null ? 14 : Number(raw);
  if (!Number.isFinite(days) || days < 1 || days > CALENDAR_MAX_DAYS) {
    return NextResponse.json({ error: `days 要是 1～${CALENDAR_MAX_DAYS} 的數字` }, { status: 400 });
  }
  try {
    return NextResponse.json(await getEventCalendar(days));
  } catch (err) {
    console.error("[events] getEventCalendar failed:", err);
    return NextResponse.json({ error: "取得事件行事曆時發生錯誤" }, { status: 500 });
  }
}
