import { NextResponse } from "next/server";
import { privateCache } from "@/lib/apiCache";
import { getMacroSectorOutlook } from "@/lib/global/macroSector";

export const maxDuration = 60;

/** 數據變化 → 台股產業推估（本站回測規則＋最新數據，程式計算、不用 AI） */
export async function GET() {
  try {
    return NextResponse.json(await getMacroSectorOutlook(), { headers: privateCache(600, 3600) });
  } catch (err) {
    console.error("[global] getMacroSectorOutlook failed:", err);
    return NextResponse.json({ error: "產業推估暫時算不出來，請稍後再試" }, { status: 503 });
  }
}
