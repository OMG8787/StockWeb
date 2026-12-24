import { fetchWithTimeout } from "./cache";
import { fetchOfficial, officialSourceName } from "./officialMacro";

/**
 * FRED（美國聖路易聯準銀行）觀測值抓取——macro.ts（首頁總經卡片＋AI總經段）與
 * marketHistory.ts（VIX 近3個月序列）共用。獨立成檔是為了避免 macro.ts ↔
 * marketHistory.ts 互相 import 形成循環。
 */

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";

interface FredObservation {
  date: string;
  value: string;
}

/** 總經資料一律可用：沒有金鑰（或金鑰失效）時改抓各機關的免金鑰官方介面（officialMacro.ts）。 */
export function isMacroConfigured(): boolean {
  return true;
}

const FRED_CSV = "https://fred.stlouisfed.org/graph/fredgraph.csv";
/** CSV 沒有筆數參數，改給起始日：最多用到 260 筆日資料或 40 筆月資料，5 年足夠 */
const CSV_YEARS = 5;

/** FRED CSV（date,value；假日是空白或 "."）→ 新到舊 */
export function parseFredCsv(csv: string): FredObservation[] {
  return csv
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.split(","))
    .filter((c) => c.length === 2)
    .map(([date, value]) => ({ date, value }))
    .reverse();
}

/** 官方介面沒有的序列才用；FRED 官網不回應 Vercel 機房，正式站直接說明要金鑰、不白等逾時 */
async function fetchCsv(seriesId: string, limit: number): Promise<FredObservation[]> {
  if (process.env.VERCEL) throw new Error("這幾項只有 FRED 提供，網站要設定免費的 FRED 金鑰才抓得到");
  const from = `${new Date().getUTCFullYear() - CSV_YEARS}-01-01`;
  const res = await fetchWithTimeout(`${FRED_CSV}?id=${encodeURIComponent(seriesId)}&cosd=${from}`, 8000);
  return parseFredCsv(await res.text()).slice(0, limit);
}

async function fetchApi(seriesId: string, limit: number): Promise<FredObservation[]> {
  const url = `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}&api_key=${encodeURIComponent(process.env.FRED_API_KEY ?? "")}&file_type=json&sort_order=desc&limit=${limit}`;
  const res = await fetchWithTimeout(url, 6000);
  return ((await res.json()) as { observations?: FredObservation[] }).observations ?? [];
}

export async function fetchObservations(seriesId: string, limit: number): Promise<Array<{ date: string; value: number }>> {
  // api_key 會被 fetchWithTimeout 的錯誤訊息遮罩（redactSecretParams 已涵蓋 api_key），
  // 不會外洩到 log 或畫面上。
  const viaKey = process.env.FRED_API_KEY
    ? await fetchApi(seriesId, limit).catch((err) => {
        console.warn(`[fred] ${seriesId} 金鑰介面失敗，改用免金鑰來源：`, (err as Error).message);
        return null;
      })
    : null;
  if (!viaKey) {
    const official = await fetchOfficial(seriesId);
    if (official) return official.slice(0, limit);
  }
  const rows = viaKey ?? (await fetchCsv(seriesId, limit));
  // FRED 用 "." 代表當天沒有資料（例如假日），要濾掉，不能當成 0。
  // 空字串也要擋（Number("") 會變成 0）。
  return rows
    .filter((o) => typeof o.value === "string" && o.value.trim() !== "" && o.value !== ".")
    .map((o) => ({ date: o.date, value: Number(o.value) }))
    .filter((o) => Number.isFinite(o.value) && /^\d{4}-\d{2}-\d{2}$/.test(o.date));
}

/** 畫面上標示的來源（有金鑰時是 FRED） */
export const observationSource = (seriesId: string): string => (process.env.FRED_API_KEY ? "FRED" : (officialSourceName(seriesId) ?? "FRED"));
