import { LIVE_POLL_HEADER } from "@/lib/livePoll";
import { QUOTES_BATCH_MAX_SYMBOLS, quoteBatchKey, type QuoteWithSector } from "@/lib/quotesBatchApi";
import type { Market } from "./types";

/**
 * 台股即時報價轉抓（只在 GitHub Actions 排程用）：排程機器直接抓證交所 MIS 拿不到即時價，
 * 改向正式站的 /api/quotes 要（正式站抓得到，回應與網站顯示同一份）。
 *
 * 2026-12-30 Muse 回報（FB8ae9fd、FBc66dde、FB18150143）：12/29 起盤中自動檢查、每日布告欄改在 GitHub Actions 跑
 * （offload.ts），自動檢查的報價一律落後約 20 分鐘（09:01 輪最後報價是昨天 13:30、10:00 輪是 09:40——
 * 證交所抓不到、退回 Yahoo 延遲備援），持股停損整個早上沒檢查、布告欄模擬倉全部「以成本估」；
 * 同一時間正式站 /api/quote 是新的。
 *
 * 開關：環境變數 QUOTE_RELAY_ORIGIN（例如 https://stock-web-rho.vercel.app）＋ SERVICE_API_KEY，只在 workflow 設；
 * Vercel 上一律不轉抓（VERCEL=1），避免自己轉給自己。轉抓失敗或某檔回 null 時，呼叫端照原本流程自己抓。
 */
export const QUOTE_RELAY_TIMEOUT_MS = 12_000;

export function quoteRelayOrigin(): string | null {
  if (process.env.VERCEL) return null;
  const raw = process.env.QUOTE_RELAY_ORIGIN?.trim();
  return raw ? raw.replace(/\/+$/, "") : null;
}

/** 正式站的 API 要登入：用服務金鑰（SERVICE_API_KEY，GitHub Secrets 已有；proxy.ts isServiceRequest 驗證）。 */
function relayHeaders(): Record<string, string> {
  const h: Record<string, string> = { [LIVE_POLL_HEADER]: "1" };
  const key = process.env.SERVICE_API_KEY?.trim();
  if (key) h.authorization = `Bearer ${key}`;
  return h;
}

/** 向正式站 GET 一支 API（服務金鑰），回 JSON；沒開關（不在 GitHub 排程）、逾時或非 200 回 null。 */
export async function relayGetJson<T>(path: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<T | null> {
  const origin = quoteRelayOrigin();
  if (!origin) return null;
  try {
    const res = await fetchImpl(`${origin}${path}`, { headers: relayHeaders(), signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** 只轉抓台股；回傳跟 requests 同順序，抓不到（或不是台股、沒開關）的位置是 null。 */
export async function relayTwQuotes(
  requests: Array<{ market: Market; symbol: string }>,
  fetchImpl: typeof fetch = fetch,
): Promise<Array<QuoteWithSector | null>> {
  const out: Array<QuoteWithSector | null> = requests.map(() => null);
  const origin = quoteRelayOrigin();
  if (!origin) return out;
  const tw = requests.map((r, i) => ({ ...r, i })).filter((r) => r.market === "TW");
  for (let s = 0; s < tw.length; s += QUOTES_BATCH_MAX_SYMBOLS) {
    const chunk = tw.slice(s, s + QUOTES_BATCH_MAX_SYMBOLS);
    const items = chunk.map((r) => `TW:${r.symbol}`).join(",");
    try {
      // 帶輪詢標記：正式站遇到過期值會同步等重抓（6 秒），拿新值而不是上一輪的舊值
      const res = await fetchImpl(`${origin}/api/quotes?items=${encodeURIComponent(items)}`, {
        headers: relayHeaders(),
        signal: AbortSignal.timeout(QUOTE_RELAY_TIMEOUT_MS),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { items?: Record<string, QuoteWithSector | null> };
      for (const r of chunk) {
        const q = body.items?.[quoteBatchKey("TW", r.symbol)];
        if (q && typeof q.price === "number" && q.price > 0) out[r.i] = q;
      }
    } catch {
      // 轉抓失敗：這一批留 null，呼叫端自己抓
    }
  }
  return out;
}
