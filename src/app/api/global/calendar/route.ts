import { NextResponse } from "next/server";
import { getGlobalCalendar } from "@/lib/global";

export const maxDuration = 60;

/** 總經行事曆：美國重要數據公布與四大央行利率決議（台北時間） */
export async function GET() {
  try {
    return NextResponse.json(await getGlobalCalendar());
  } catch (err) {
    console.error("[global] getGlobalCalendar failed:", err);
    return NextResponse.json({ error: "總經行事曆暫時抓不到，請稍後再試" }, { status: 503 });
  }
}
