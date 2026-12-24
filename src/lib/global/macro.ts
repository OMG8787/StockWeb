import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import { fetchWithTimeout, mapWithConcurrency } from "@/lib/data/cache";
import { fetchObservations, observationSource } from "@/lib/data/fred";
import { HEAVY_SWR_MS } from "@/lib/data/swrPolicy";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import { GLOBAL_MACRO, MACRO_GROUPS, MACRO_UNAVAILABLE, TW_POLICY_RATE, type GlobalMacroDef, type MacroGroup } from "./macroDefs";

/** 總經指標：最新值、前值、變化、歷史走勢與一般解讀。每 6 小時更新，有缺項 20 分鐘後重抓。 */
const TTL_MS = 6 * 60 * 60_000;
const DEGRADED_TTL_MS = 20 * 60_000;
/** 圖上最多幾個點 */
const POINTS = { 每日: 250, 每週: 52, 每月: 24, 每季: 12 } as const;

export interface MacroPoint {
  date: string;
  value: number;
}

export interface MacroItem {
  key: string;
  name: string;
  group: MacroGroup;
  groupName: string;
  unit: string;
  frequency: string;
  source: string;
  value: number;
  /** 資料所屬期間（月資料是該月 1 日） */
  date: string;
  prev: number | null;
  /** 前值所屬期間；中間缺月時跟最新一期不相鄰 */
  prevDate?: string | null;
  change: number | null;
  /** 這次變化的一般解讀；持平是空字串 */
  meaning: string;
  history: MacroPoint[];
  note?: string;
}

export interface GlobalMacroResult {
  generatedAt: string;
  items: MacroItem[];
  missing: string[];
  /** 抓不到的原因（去重；網址裡的金鑰已遮罩） */
  reasons: string[];
  unavailable: string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** 原始觀測值（新到舊）→ 換算後的序列（舊到新） */
export function transformObs(obs: MacroPoint[], transform: GlobalMacroDef["transform"], scale = 1): MacroPoint[] {
  const asc = [...obs].sort((a, b) => a.date.localeCompare(b.date));
  if (transform === "level") return asc.map((o) => ({ date: o.date, value: r2(o.value * scale) }));
  const byDate = new Map(asc.map((o) => [o.date, o.value]));
  const out: MacroPoint[] = [];
  for (const o of asc) {
    const [y, m] = o.date.split("-").map(Number);
    // 用日期對上月／去年同月，不用「往前數幾筆」：政府停擺等原因缺一個月時，數筆數會整段錯位
    const ref = transform === "yoy" ? `${y - 1}-${String(m).padStart(2, "0")}-01` : m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
    const base = byDate.get(ref);
    if (base == null || (transform !== "diff" && base <= 0)) continue;
    out.push({ date: o.date, value: r2(transform === "diff" ? (o.value - base) * scale : (o.value / base - 1) * 100) });
  }
  return out;
}

export function toItem(d: Pick<GlobalMacroDef, "key" | "name" | "group" | "frequency" | "upMeans" | "downMeans" | "negativeMeans"> & { unit: string }, series: MacroPoint[], source: string): MacroItem | null {
  const last = series.at(-1);
  if (!last) return null;
  // 每日的政策利率大多連續好幾個月一樣：前值取「上一個不同的數字」才有意義
  const prev = d.group === "rate" ? [...series].reverse().find((p) => p.value !== last.value) : series.at(-2);
  const change = prev ? r2(last.value - prev.value) : null;
  // 物價與殖利率變動不到 0.05 個百分點：官方公布到小數一位，等於沒變，不解讀方向
  const quiet = !change || ((d.group === "inflation" || d.group === "bond") && Math.abs(change) < 0.05);
  return {
    key: d.key, name: d.name, group: d.group, groupName: MACRO_GROUPS[d.group], unit: d.unit, frequency: d.frequency, source,
    value: last.value, date: last.date, prev: prev?.value ?? null, prevDate: prev?.date ?? null, change,
    meaning: quiet ? "" : last.value < 0 && d.negativeMeans ? d.negativeMeans : change > 0 ? d.upMeans : d.downMeans,
    history: series.slice(-POINTS[d.frequency]),
  };
}

const LIMIT = { yoy: 40, mom: 26, diff: 26, level: 260 } as const;

async function fredItem(d: GlobalMacroDef): Promise<MacroItem | null> {
  return toItem(d, transformObs(await fetchObservations(d.seriesId, LIMIT[d.transform]), d.transform, d.scale), observationSource(d.seriesId));
}

/** 主計總處總體統計資料庫：經濟成長率（%，季，較去年同季） */
async function twGdp(): Promise<MacroItem | null> {
  // 一定要給 endTime（不給只回起始那一季）；只問到「已經結束的上一季」
  const today = taipeiDayKey();
  const year = Number(today.slice(0, 4));
  const quarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  const to = quarter === 1 ? `${year - 1}-Q4` : `${year}-Q${quarter - 1}`;
  const res = await fetchWithTimeout(`https://nstatdb.dgbas.gov.tw/dgbasall/webMain.aspx?sdmx/A018101010/3...Q.&startTime=${year - 4}-Q1&endTime=${to}`, 10_000);
  return toItem(
    { key: "twGdp", name: "台灣經濟成長率（較去年同季）", group: "growth", unit: "%", frequency: "每季", upMeans: "經濟成長加快", downMeans: "經濟成長放慢" },
    parseDgbas(await res.json()),
    "主計總處",
  );
}

export function parseDgbas(json: unknown): MacroPoint[] {
  const d = (json as { data?: { dataSets?: Array<{ series?: Record<string, { observations?: Record<string, Array<number | null>> }> }>; structure?: { dimensions?: { observation?: Array<{ values?: Array<{ id: string }> }> } } } }).data;
  const obs = Object.values(d?.dataSets?.[0]?.series ?? {})[0]?.observations ?? {};
  const periods = d?.structure?.dimensions?.observation?.[0]?.values ?? [];
  return periods
    .map((p, i) => ({ date: p.id, value: obs[String(i)]?.[0] }))
    .filter((p): p is MacroPoint => typeof p.value === "number" && Number.isFinite(p.value))
    .sort((a, b) => a.date.localeCompare(b.date))
    // 還沒公布的季別會回 0，不是真的零成長：最後面的 0 一律當成沒資料
    .filter((p, i, all) => all.slice(i).some((q) => q.value !== 0));
}

/** 國發會採購經理人指數（資料集 6100，月）：下載網址會換，先問資料集再下載 */
async function twPmi(): Promise<Array<MacroItem | null>> {
  const meta = (await (await fetchWithTimeout("https://data.gov.tw/api/v2/rest/dataset/6100", 10_000)).json()) as { result?: { distribution?: Array<{ resourceDownloadUrl?: string }> } };
  const url = meta.result?.distribution?.[0]?.resourceDownloadUrl;
  // 只接受政府網域，避免中途被換成別的網址
  if (!url || !/^https:\/\/([a-z0-9-]+\.)*gov\.tw\//i.test(url)) throw new Error("國發會 PMI 下載網址不正確");
  const rows = parsePmiCsv(await (await fetchWithTimeout(url, 10_000, { headers: { "User-Agent": "Mozilla/5.0" } })).text());
  const base = { group: "growth" as const, unit: "", frequency: "每月" as const, upMeans: "企業景氣看法較上月好", downMeans: "企業景氣看法較上月弱" };
  const note = "50 以上是擴張、以下是緊縮";
  return (["pmi", "nmi"] as const).map((k) => {
    const it = toItem({ ...base, key: k === "pmi" ? "twPmi" : "twNmi", name: k === "pmi" ? "台灣製造業 PMI" : "台灣非製造業 NMI" }, rows.map((r) => ({ date: r.date, value: r[k] })).filter((p) => p.value > 0), "國發會");
    return it && { ...it, note };
  });
}

export function parsePmiCsv(csv: string): Array<{ date: string; pmi: number; nmi: number }> {
  return csv
    .split(/\r?\n/)
    .map((l) => l.split(",").map((x) => x.replace(/["\uFEFF]/g, "").trim()))
    .filter((c) => /^\d{6}$/.test(c[0]))
    .map((c) => ({ date: `${c[0].slice(0, 4)}-${c[0].slice(4)}-01`, pmi: Number(c[1]) || 0, nmi: Number(c[2]) || 0 }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function twPolicyRate(today: string): MacroItem {
  const p = TW_POLICY_RATE;
  return {
    key: "cbc", name: "台灣央行重貼現率", group: "rate", groupName: MACRO_GROUPS.rate, unit: "%", frequency: "每季", source: "中央銀行公告",
    value: p.value, date: p.since, prev: p.prev, change: Math.round((p.value - p.prev) * 1000) / 1000,
    meaning: p.value > p.prev ? "升息，資金成本上升，房貸與高槓桿產業受壓" : "降息，資金較寬鬆",
    history: [],
    ...(today > p.nextReview ? { note: `${p.nextReview} 已開過會，這個數字可能已調整，請以央行公告為準` } : {}),
  };
}

async function load(): Promise<GlobalMacroResult> {
  const missing: string[] = [];
  const reasons = new Set<string>();
  const guard = <T,>(name: string, p: Promise<T>, empty: T) =>
    p.catch((err) => {
      const why = (err as Error).message.replace(/https?:\/\/([^/\s]+)\S*/g, "$1").slice(0, 120);
      reasons.add(why);
      console.warn(`[global] ${name} 抓取失敗：`, why);
      return empty;
    });
  const fred = mapWithConcurrency(GLOBAL_MACRO, 5, (d) => guard(d.name, fredItem(d), null));
  const [f, gdp, pmi] = await Promise.all([fred, guard("台灣 GDP", twGdp(), null), guard("台灣 PMI", twPmi(), [null, null])]);
  f.forEach((x, i) => !x && missing.push(GLOBAL_MACRO[i].name));
  if (!gdp) missing.push("台灣經濟成長率");
  if (!pmi[0]) missing.push("台灣製造業 PMI");
  if (!pmi[1]) missing.push("台灣非製造業 NMI");
  const items = [...f, twPolicyRate(taipeiDayKey()), gdp, ...pmi].filter((x): x is MacroItem => !!x);
  const order = Object.keys(MACRO_GROUPS);
  items.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  return { generatedAt: new Date().toISOString(), items, missing, reasons: [...reasons].slice(0, 5), unavailable: MACRO_UNAVAILABLE };
}

export function getGlobalMacro(): Promise<GlobalMacroResult> {
  return cachedWithDegradedPredicate("global:macro:v6", TTL_MS, DEGRADED_TTL_MS, (v) => v.missing.length > 0, load, { staleWhileRevalidateMs: HEAVY_SWR_MS * 12 });
}
