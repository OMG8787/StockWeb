/**
 * 新聞日期（純函式，FBcb7e68 需求 5，2026-12-30 小奧：「文字引用新聞需附日期與來源、過期或日期不符要標示
 * （今日留意引古巴事件標 2026-12-28，站內新聞為 12-29）」）。
 *
 * 程式決定、AI 只照抄：①參考資料裡每則消息前面由程式標好「台北日期＋來源」，太舊的另標舊聞；
 * ②AI 寫完後由程式檢查「留意」裡出現的日期，不在參考資料消息日期（或今天）裡的，就地標出「日期待查證」。
 */

/** 消息超過幾天算舊聞（台北日期相差天數） */
export const NEWS_STALE_DAYS = 3;
/** AI 寫錯日期時接在那個日期後面的標示 */
export const NEWS_DATE_UNVERIFIED_MARK = "（日期與站內新聞不符，待查證）";

const taipeiYmd = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

/** ISO 時間 → 台北「M/D」與距今幾天；格式錯回 null */
export function newsDateOf(pubDate: string | undefined, now = Date.now()): { md: string; ageDays: number } | null {
  const t = pubDate ? Date.parse(pubDate) : NaN;
  if (!Number.isFinite(t)) return null;
  const d = taipeiYmd(t);
  const ageDays = Math.round((Date.parse(`${taipeiYmd(now)}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000);
  return { md: md(d), ageDays };
}

/** 參考資料的一則消息：`- [12/29 鉅亨網] 標題：摘要`；太舊標「舊聞」，沒有日期寫「日期不明」 */
export function newsGroundingLine(n: { title: string; summary?: string; pubDate?: string; source?: string; origin?: { label: string } }, now = Date.now()): string {
  const d = newsDateOf(n.pubDate, now);
  const src = n.origin?.label || n.source || "來源不明";
  const tag = d ? `${d.md} ${src}${d.ageDays > NEWS_STALE_DAYS ? `，${d.ageDays} 天前的舊聞` : ""}` : `日期不明 ${src}`;
  return `- [${tag}] ${n.title}${n.summary ? `：${n.summary}` : ""}`;
}

/** 有年份：2026-12-29、2026/12/29、2026年12月29日；沒年份：12/29、12／29、12月29日（不吃 1-2 這類範圍、3.5/4 這類數字） */
const DATE_RE = /(?<![\d.])(?:(?:19|20)\d{2}\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})|(\d{1,2})\s*(?:[/／]|月)\s*(\d{1,2}))(?:\s*日)?(?![\d.%])/g;

function mdOf(m: RegExpMatchArray | string[]): string | null {
  const mo = Number(m[1] ?? m[3]);
  const d = Number(m[2] ?? m[4]);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${mo}/${d}` : null;
}

/** 文字裡出現的日期（「12/29」「12月29日」「2026-12-29」「2026年12月29日」）→ 正規化成「M/D」 */
export function datesIn(text: string): string[] {
  return [...text.matchAll(DATE_RE)].map(mdOf).filter((x): x is string => !!x);
}

/** 日期不在 allowed（M/D）裡的，就地接上 NEWS_DATE_UNVERIFIED_MARK；回傳標好的文字與被標的日期 */
export function markUnverifiedDates(text: string, allowed: ReadonlySet<string>): { text: string; flagged: string[] } {
  const flagged: string[] = [];
  const out = text.replace(DATE_RE, (tok: string, ...g: string[]) => {
    const key = mdOf([tok, g[0], g[1], g[2], g[3]]);
    if (!key || allowed.has(key)) return tok;
    flagged.push(key);
    return `${tok}${NEWS_DATE_UNVERIFIED_MARK}`;
  });
  return { text: out, flagged };
}

/** 檢查時允許的日期：參考資料消息的日期＋今天（台北） */
export function allowedNewsDates(newsDates: readonly string[], now = Date.now()): Set<string> {
  return new Set([...newsDates, md(taipeiYmd(now))]);
}
