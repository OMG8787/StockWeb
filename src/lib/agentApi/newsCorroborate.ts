/**
 * 社群貼文「是否有佐證」的唯一判斷（純函式、有測試；不用 AI）：
 * 同一代號、前後 CORROBORATE_WINDOW_HOURS 小時內，有官方或媒體新聞的標題（＋摘要）跟貼文關鍵詞重疊夠多，就算「已有佐證」。
 * 關鍵詞＝中文連續兩字（bigram）＋英數詞；先去掉代號、股名與常見虛詞，避免「台積電」三個字就湊成佐證。
 */

export const CORROBORATE_WINDOW_HOURS = 72;
/** 至少共有幾個關鍵詞。 */
export const CORROBORATE_MIN_SHARED = 3;
/** 共有關鍵詞佔貼文關鍵詞的比例下限。 */
export const CORROBORATE_MIN_RATIO = 0.2;

export type CorroborationStatus = "已有佐證" | "未經證實" | "不適用";

export interface CorroborationCandidate {
  title: string;
  summary?: string;
  source?: string;
  pubDate: string;
  authority: "official" | "media" | "social";
  link?: string;
}

export interface Corroboration {
  status: CorroborationStatus;
  checkedAt: string;
  matches: Array<{ title: string; source?: string; authority: "official" | "media"; pubDate: string; link?: string; shared: number }>;
}

const STOP = ["今天", "今日", "明天", "消息", "傳出", "網友", "表示", "指出", "根據", "目前", "公司", "股價", "我們", "大家", "這個", "那個", "什麼", "就是", "已經", "可能", "如果", "因為", "所以", "還是", "一個", "沒有"];

/** 純函式：抽關鍵詞（中文兩字一組＋英數詞），去掉排除字。 */
export function keywords(text: string, exclude: string[] = []): Set<string> {
  let t = text.normalize("NFKC").toLowerCase();
  for (const e of exclude) if (e) t = t.split(e.toLowerCase()).join(" ");
  const out = new Set<string>();
  for (const w of t.match(/[a-z0-9][a-z0-9.%-]*/g) ?? []) if (w.length >= 2 && !/^\d{4,6}$/.test(w)) out.add(w);
  for (const run of t.match(/[\u4e00-\u9fff]+/g) ?? []) {
    for (let i = 0; i + 1 < run.length; i++) {
      const bg = run.slice(i, i + 2);
      if (!STOP.includes(bg)) out.add(bg);
    }
  }
  return out;
}

export function corroborate(
  post: { title: string; summary?: string; publishedAt: string },
  candidates: CorroborationCandidate[],
  opts: { exclude?: string[]; now?: Date } = {}
): Corroboration {
  const now = opts.now ?? new Date();
  const base = { checkedAt: now.toISOString() };
  const t0 = Date.parse(post.publishedAt);
  const mine = keywords(`${post.title} ${post.summary ?? ""}`, opts.exclude);
  if (!Number.isFinite(t0) || mine.size === 0) return { ...base, status: "不適用", matches: [] };
  const win = CORROBORATE_WINDOW_HOURS * 3_600_000;
  const matches: Corroboration["matches"] = [];
  for (const c of candidates) {
    if (c.authority === "social") continue;
    const t = Date.parse(c.pubDate);
    if (!Number.isFinite(t) || Math.abs(t - t0) > win) continue;
    const theirs = keywords(`${c.title} ${c.summary ?? ""}`, opts.exclude);
    let shared = 0;
    for (const k of mine) if (theirs.has(k)) shared++;
    if (shared >= CORROBORATE_MIN_SHARED && shared / mine.size >= CORROBORATE_MIN_RATIO) {
      matches.push({ title: c.title, source: c.source, authority: c.authority, pubDate: c.pubDate, link: c.link, shared });
    }
  }
  matches.sort((a, b) => (a.authority === b.authority ? b.shared - a.shared : a.authority === "official" ? -1 : 1));
  return { ...base, status: matches.length > 0 ? "已有佐證" : "未經證實", matches: matches.slice(0, 3) };
}
