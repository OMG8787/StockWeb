import type { Metadata } from "next";
import { getEventCalendar } from "@/lib/data/events";
import CalendarClient from "./CalendarClient";

export const metadata: Metadata = {
  title: "事件行事曆",
  description: "未來兩週台股除權息、法說會、財報與月營收公布期限，以及目前的處置股、注意股清單（上市＋上櫃）。",
  alternates: { canonical: "/calendar" },
};

export const revalidate = 0;

export default async function CalendarPage() {
  const data = await getEventCalendar(14).catch(() => null);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">事件行事曆</h1>
      <p className="rounded-md bg-(--page-plane) px-3 py-1.5 text-xs text-(--text-secondary)">
        未來兩週的除權息、法說會、財報與月營收公布期限，以及目前生效中的處置股、最近一個公布日的注意股。資料來自證交所、櫃買中心與公開資訊觀測站；處置股成交受限，買賣前先確認。
      </p>
      {data ? <CalendarClient data={data} /> : <p className="text-sm text-(--text-muted)">行事曆暫時取不到，請稍後再試。</p>}
    </div>
  );
}
