import { createHash } from "node:crypto";
import { redis } from "@/lib/data/kv";

/**
 * AI 代理（Muse）寫入的研究資料——2026-12-23 使用者：「muse 會根據這些資料跑，所以妳要有位置接收，給他放資料」。
 * 三種：
 * - snapshot：排程時點的市場快照（每天 8 次：RESEARCH_SLOTS），台股、美股、港股、日股、國際、原物料、匯率、利率。
 * - event：歷史事件（1990 年起的金融危機、升降息、戰爭、疫情、政策、產業事件），補「新聞情緒沒有免費長歷史」的缺口，
 *   給長期回測（scripts/backtest/macro）當因子。
 * - finding：Muse 自己跑的資料分析／回測結論（方法、期間、數字）。
 *
 * 儲存：不放帳號資料庫的大表（RedisTableStore 每次整張讀），改成分桶 hash——snapshot／finding 依月份、
 * event 依事件年份；只增不刪（HSETNX，同一筆重送視為重複、不覆蓋），沒有任何刪除 API。
 */

export const RESEARCH_KINDS = ["snapshot", "event", "finding"] as const;
export type ResearchKind = (typeof RESEARCH_KINDS)[number];
export const RESEARCH_KIND_LABEL: Record<ResearchKind, string> = { snapshot: "市場快照", event: "歷史事件", finding: "研究結論" };
/** 使用者 2026-12-23 指定的 8 個排程時點（台北時間；24:00＝當天深夜、05:00＝美股收盤後）。 */
export const RESEARCH_SLOTS = ["08:30", "11:00", "13:00", "15:00", "17:00", "21:00", "24:00", "05:00"] as const;
export const RESEARCH_REGIONS = ["TW", "US", "HK", "JP", "CN", "KR", "EU", "global"] as const;
export const RESEARCH_IMPACTS = ["positive", "negative", "neutral", "mixed"] as const;
export const RESEARCH_MAX_PER_POST = 20;
export const RESEARCH_DATA_MAX = 8000;
const PREFIX = "research:v1:";

export class ResearchInputError extends Error {}

export interface ResearchInput {
  kind: ResearchKind;
  /** 台北日期 YYYY-MM-DD（snapshot＝快照日、event＝事件發生日、finding＝結論日期） */
  date: string;
  slot?: string;
  title: string;
  summary: string;
  regions: string[];
  category: string;
  impact?: string;
  importance: number;
  assets: string[];
  /** 數字資料（指數、匯率、原物料、回測結果…），JSON 物件，最多 RESEARCH_DATA_MAX 字 */
  data?: Record<string, unknown>;
  url: string;
  source: string;
  /** finding：怎麼算的（資料來源、期間、步驟） */
  method: string;
  periodFrom?: string;
  periodTo?: string;
}

export interface ResearchItem extends ResearchInput {
  id: string;
  at: string;
  account: string;
  name: string;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const list = (v: unknown, maxItems: number, maxLen: number) =>
  [...new Set((Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,，\s]+/) : []).map((x) => str(String(x ?? ""), maxLen)).filter(Boolean))].slice(0, maxItems);

export function parseResearchInput(raw: unknown, index: number): ResearchInput {
  const at = `第 ${index + 1} 筆`;
  if (!raw || typeof raw !== "object") throw new ResearchInputError(`${at}：格式不對（要是物件）`);
  const o = raw as Record<string, unknown>;
  const kind = str(o.kind, 20) as ResearchKind;
  if (!(RESEARCH_KINDS as readonly string[]).includes(kind)) throw new ResearchInputError(`${at}：kind 必須是 ${RESEARCH_KINDS.join("／")}`);
  const date = str(o.date, 10);
  if (!isDate(date)) throw new ResearchInputError(`${at}：date 要是 YYYY-MM-DD`);
  if (date < "1950-01-01") throw new ResearchInputError(`${at}：date 太早（最早 1950-01-01）`);
  const slot = str(o.slot, 5);
  if (kind === "snapshot" && !(RESEARCH_SLOTS as readonly string[]).includes(slot)) {
    throw new ResearchInputError(`${at}：snapshot 要填 slot（${RESEARCH_SLOTS.join("、")}）`);
  }
  const title = str(o.title, 160);
  if (!title) throw new ResearchInputError(`${at}：缺少 title`);
  const summary = str(o.summary, 3000);
  if (!summary) throw new ResearchInputError(`${at}：缺少 summary`);
  const regions = list(o.regions, 8, 10).filter((r) => (RESEARCH_REGIONS as readonly string[]).includes(r));
  const impact = str(o.impact, 10);
  if (impact && !(RESEARCH_IMPACTS as readonly string[]).includes(impact)) throw new ResearchInputError(`${at}：impact 必須是 ${RESEARCH_IMPACTS.join("／")}`);
  const importance = Math.round(Number(o.importance ?? 3));
  if (!(importance >= 1 && importance <= 5)) throw new ResearchInputError(`${at}：importance 要是 1～5`);
  let data: Record<string, unknown> | undefined;
  if (o.data !== undefined && o.data !== null) {
    if (typeof o.data !== "object" || Array.isArray(o.data)) throw new ResearchInputError(`${at}：data 要是 JSON 物件`);
    if (JSON.stringify(o.data).length > RESEARCH_DATA_MAX) throw new ResearchInputError(`${at}：data 太大（最多 ${RESEARCH_DATA_MAX} 字，請精簡或分筆）`);
    data = o.data as Record<string, unknown>;
  }
  const periodFrom = str(o.periodFrom, 10);
  const periodTo = str(o.periodTo, 10);
  if ((periodFrom && !isDate(periodFrom)) || (periodTo && !isDate(periodTo))) throw new ResearchInputError(`${at}：periodFrom／periodTo 要是 YYYY-MM-DD`);
  const method = str(o.method, 2000);
  if (kind === "finding" && !method) throw new ResearchInputError(`${at}：finding 要寫 method（資料來源、期間、怎麼算）`);
  return {
    kind,
    date,
    ...(slot ? { slot } : {}),
    title,
    summary,
    regions,
    category: str(o.category, 20),
    ...(impact ? { impact } : {}),
    importance,
    assets: list(o.assets, 20, 20),
    ...(data ? { data } : {}),
    url: str(o.url, 500),
    source: str(o.source, 80),
    method,
    ...(periodFrom ? { periodFrom } : {}),
    ...(periodTo ? { periodTo } : {}),
  };
}

/** 分桶：event 依事件年份、其餘依月份。 */
export function researchBucket(kind: ResearchKind, date: string): string {
  return `${PREFIX}${kind}:${kind === "event" ? date.slice(0, 4) : date.slice(0, 7)}`;
}

/** 同一筆的判斷：snapshot＝同日同時點同帳號；其餘＝同日同標題。 */
export function researchId(n: Pick<ResearchInput, "kind" | "date" | "slot" | "title">, account: string): string {
  const basis = n.kind === "snapshot" ? `${n.kind}|${n.date}|${n.slot}|${account}` : `${n.kind}|${n.date}|${n.title.toLowerCase()}`;
  return `R${createHash("sha1").update(basis).digest("hex").slice(0, 16)}`;
}

export interface ResearchWriteResult {
  added: Array<{ index: number; id: string; kind: ResearchKind; date: string; title: string }>;
  duplicates: Array<{ index: number; id: string; title: string }>;
}

export async function addResearch(inputs: ResearchInput[], who: { account: string; name: string }): Promise<ResearchWriteResult> {
  if (!redis) throw new Error("資料庫暫時連不上，請稍後再試");
  const at = new Date().toISOString();
  const result: ResearchWriteResult = { added: [], duplicates: [] };
  for (const [index, n] of inputs.entries()) {
    const id = researchId(n, who.account);
    const item: ResearchItem = { ...n, id, at, account: who.account, name: who.name };
    const ok = await redis.hsetnx(researchBucket(n.kind, n.date), id, JSON.stringify(item));
    if (ok) result.added.push({ index, id, kind: n.kind, date: n.date, title: n.title });
    else result.duplicates.push({ index, id, title: n.title });
  }
  return result;
}

export interface ResearchQuery {
  kind: ResearchKind;
  from: string;
  to: string;
  region?: string;
  slot?: string;
  q?: string;
  limit: number;
}

/** 讀 from～to 之間的桶（event 依年、其餘依月；一次最多 400 個桶）。 */
export function bucketsBetween(kind: ResearchKind, from: string, to: string): string[] {
  const out: string[] = [];
  if (kind === "event") {
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)) && out.length < 400; y++) out.push(`${PREFIX}event:${y}`);
    return out;
  }
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endKey = to.slice(0, 7);
  while (out.length < 400) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    if (ym > endKey) break;
    out.push(`${PREFIX}${kind}:${ym}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export async function listResearch(q: ResearchQuery): Promise<ResearchItem[]> {
  if (!redis) return [];
  const buckets = bucketsBetween(q.kind, q.from, q.to);
  if (!buckets.length) return [];
  const p = redis.pipeline();
  for (const b of buckets) p.hgetall(b);
  const results = (await p.exec<Array<Record<string, unknown> | null>>()) ?? [];
  const needle = q.q?.toLowerCase();
  return results
    .flatMap((h) => Object.values(h ?? {}))
    .map((v) => (typeof v === "string" ? (JSON.parse(v) as ResearchItem) : (v as ResearchItem)))
    .filter(
      (r) =>
        r.date >= q.from &&
        r.date <= q.to &&
        (!q.region || r.regions.includes(q.region)) &&
        (!q.slot || r.slot === q.slot) &&
        (!needle || `${r.title} ${r.summary} ${r.category} ${r.assets.join(" ")}`.toLowerCase().includes(needle))
    )
    .sort((a, b) => (a.date === b.date ? ((a.slot ?? "") < (b.slot ?? "") ? 1 : -1) : a.date < b.date ? 1 : -1))
    .slice(0, q.limit);
}
