import { cached, fetchWithTimeout } from "./cache";
import { taipeiDayKey } from "@/lib/pollingSchedule";

/**
 * 沒有 FRED 金鑰時的總經來源：各機關自己的免金鑰官方介面，用 FRED 的序列代號對照。
 * 為什麼不用 FRED 官網的 CSV：它不回應 Vercel 機房的連線（2026-12-25 正式站實測全部逾時），只有本機能用。
 * 同一個機關的序列一次抓完一起快取：勞工統計局免金鑰每個 IP 每天只有 25 次，3 小時一次＝每天最多 8 次。
 * 沒有對照的（零售銷售、初領失業金、美元廣義指數、WTI 現貨）只能靠 FRED 金鑰。
 */
export interface Obs {
  date: string;
  value: number;
}
type Table = Record<string, Obs[]>;

const TTL_MS = 3 * 60 * 60_000;
const TIMEOUT_MS = 6_000;
const num = (v: unknown) => (typeof v === "string" && v.trim() === "" ? NaN : Number(v));
const clean = (rows: Obs[]) => rows.filter((o) => Number.isFinite(o.value) && /^\d{4}-\d{2}-\d{2}$/.test(o.date)).sort((a, b) => b.date.localeCompare(a.date));

const BLS: Record<string, string> = { CPIAUCSL: "CUSR0000SA0", CPILFESL: "CUSR0000SA0L1E", UNRATE: "LNS14000000", PAYEMS: "CES0000000001" };

/** 勞工統計局：月資料，沒公布的月份是 "-" */
export function parseBls(json: unknown): Table {
  const series = (json as { Results?: { series?: Array<{ seriesID: string; data: Array<{ year: string; period: string; value: string }> }> } }).Results?.series ?? [];
  const byId = new Map(series.map((s) => [s.seriesID, s.data]));
  return Object.fromEntries(
    Object.entries(BLS).map(([fred, id]) => [fred, clean((byId.get(id) ?? []).filter((d) => /^M(0\d|1[0-2])$/.test(d.period)).map((d) => ({ date: `${d.year}-${d.period.slice(1)}-01`, value: num(d.value) })))]),
  );
}

/** 財政部每日殖利率 CSV：Date,"1 Mo",…,"2 Yr",…（日期 MM/DD/YYYY） */
export function parseTreasury(csv: string): Table {
  const lines = csv.trim().split(/\r?\n/).map((l) => l.split(",").map((c) => c.replace(/"/g, "").trim()));
  const head = lines[0] ?? [];
  const col = (name: string) =>
    clean(lines.slice(1).map((c) => ({ date: c[0].replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$1-$2"), value: head.includes(name) ? num(c[head.indexOf(name)] ?? "") : NaN })));
  const y2 = col("2 Yr");
  const y10 = col("10 Yr");
  const by2 = new Map(y2.map((o) => [o.date, o.value]));
  return { DGS2: y2, DGS10: y10, T10Y2Y: clean(y10.map((o) => ({ date: o.date, value: Math.round((o.value - (by2.get(o.date) ?? NaN)) * 100) / 100 }))) };
}

async function bls(): Promise<Table> {
  const year = Number(taipeiDayKey().slice(0, 4));
  const res = await fetchWithTimeout("https://api.bls.gov/publicAPI/v1/timeseries/data/", TIMEOUT_MS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ seriesid: Object.values(BLS), startyear: String(year - 3), endyear: String(year) }),
  });
  return parseBls(await res.json());
}

async function treasury(): Promise<Table> {
  const year = Number(taipeiDayKey().slice(0, 4));
  const texts = await Promise.all(
    [year, year - 1].map(async (y) =>
      (await fetchWithTimeout(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${y}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${y}&page&_format=csv`, TIMEOUT_MS)).text(),
    ),
  );
  const [a, b] = texts.map(parseTreasury);
  return Object.fromEntries(Object.keys(a).map((k) => [k, clean([...a[k], ...b[k]])]));
}

async function nyFed(): Promise<Table> {
  const res = await fetchWithTimeout("https://markets.newyorkfed.org/api/rates/unsecured/effr/last/300.json", TIMEOUT_MS);
  const rows = ((await res.json()) as { refRates?: Array<{ effectiveDate: string; percentRate?: number; targetRateTo?: number }> }).refRates ?? [];
  return {
    DFF: clean(rows.map((r) => ({ date: r.effectiveDate, value: num(r.percentRate) }))),
    DFEDTARU: clean(rows.map((r) => ({ date: r.effectiveDate, value: num(r.targetRateTo) }))),
  };
}

async function ecb(): Promise<Table> {
  const res = await fetchWithTimeout("https://data-api.ecb.europa.eu/service/data/FM/D.U2.EUR.4F.KR.DFR.LEV?lastNObservations=400&format=csvdata&detail=dataonly", TIMEOUT_MS);
  const lines = (await res.text()).trim().split(/\r?\n/).slice(1).map((l) => l.split(","));
  return { ECBDFR: clean(lines.map((c) => ({ date: c.at(-2) ?? "", value: num(c.at(-1)) }))) };
}

async function boj(): Promise<Table> {
  const from = `${Number(taipeiDayKey().slice(0, 4)) - 3}01`;
  const res = await fetchWithTimeout(`https://www.stat-search.boj.or.jp/api/v1/getDataCode?format=json&lang=en&db=FM02&code=STRACLUCON&startDate=${from}`, TIMEOUT_MS);
  const v = ((await res.json()) as { RESULTSET?: Array<{ VALUES: { SURVEY_DATES: number[]; VALUES: Array<number | null> } }> }).RESULTSET?.[0]?.VALUES;
  return { IRSTCI01JPM156N: clean((v?.SURVEY_DATES ?? []).map((d, i) => ({ date: `${String(d).slice(0, 4)}-${String(d).slice(4)}-01`, value: v!.VALUES[i] ?? NaN }))) };
}

const BEA: Record<string, string> = { PCEPI: "NIPA-T20804/DPCERG-M", PCEPILFE: "NIPA-T20804/DPCCRG-M", A191RL1Q225SBEA: "NIPA-T10101/A191RL-Q" };

/** 經濟分析局（經 DBnomics；局本身的介面要金鑰）：可能比官方公布晚一期，畫面會標資料期間 */
async function bea(): Promise<Table> {
  const res = await fetchWithTimeout(`https://api.db.nomics.world/v22/series?observations=1&series_ids=${Object.values(BEA).map((c) => `BEA/${c}`).join(",")}`, TIMEOUT_MS);
  const docs = ((await res.json()) as { series?: { docs?: Array<{ series_code: string; period_start_day: string[]; value: Array<number | string | null> }> } }).series?.docs ?? [];
  return Object.fromEntries(
    Object.entries(BEA).map(([fred, code]) => {
      const s = docs.find((d) => d.series_code === code.split("/")[1]);
      return [fred, clean((s?.period_start_day ?? []).map((date, i) => ({ date, value: s!.value[i] == null ? NaN : num(s!.value[i]) }))).slice(0, 80)];
    }),
  );
}

async function vix(): Promise<Table> {
  const res = await fetchWithTimeout("https://query1.finance.yahoo.com/v8/finance/chart/%5EVIX?range=1y&interval=1d", TIMEOUT_MS, { headers: { "User-Agent": "Mozilla/5.0" } });
  const r = ((await res.json()) as { chart: { result?: Array<{ timestamp?: number[]; indicators: { quote: Array<{ close: Array<number | null> }> } }> } }).chart.result?.[0];
  // 美股開盤時間換成 UTC 仍是同一天，直接取日期即可
  return { VIXCLS: clean((r?.timestamp ?? []).map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), value: r!.indicators.quote[0].close[i] ?? NaN }))) };
}

const SOURCES: Array<{ id: string; name: string; keys: string[]; load: () => Promise<Table> }> = [
  { id: "bls", name: "美國勞工統計局", keys: Object.keys(BLS), load: bls },
  { id: "treasury", name: "美國財政部", keys: ["DGS2", "DGS10", "T10Y2Y"], load: treasury },
  { id: "nyfed", name: "紐約聯準銀行", keys: ["DFF", "DFEDTARU"], load: nyFed },
  { id: "ecb", name: "歐洲央行", keys: ["ECBDFR"], load: ecb },
  { id: "boj", name: "日本央行", keys: ["IRSTCI01JPM156N"], load: boj },
  { id: "bea", name: "美國經濟分析局（DBnomics）", keys: Object.keys(BEA), load: bea },
  { id: "vix", name: "Yahoo Finance", keys: ["VIXCLS"], load: vix },
];

export const officialSourceName = (seriesId: string): string | null => SOURCES.find((s) => s.keys.includes(seriesId))?.name ?? null;

/** 新到舊；沒有對照的序列回 null */
export async function fetchOfficial(seriesId: string): Promise<Obs[] | null> {
  const s = SOURCES.find((x) => x.keys.includes(seriesId));
  if (!s) return null;
  const table = await cached(`macro:official:${s.id}:v1`, TTL_MS, async () => {
    // 歐洲央行等介面偶爾不回應：重試一次就好
    const t = await s.load().catch(() => s.load());
    // 空的不存進快取，下次再試
    if (s.keys.every((k) => !t[k]?.length)) throw new Error(`${s.name}沒有回傳資料`);
    return t;
  });
  if (!table[seriesId]?.length) throw new Error(`${s.name}缺少這項資料`);
  return table[seriesId];
}
