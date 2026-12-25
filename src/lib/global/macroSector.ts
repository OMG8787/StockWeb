import { cachedWithDegradedPredicate } from "@/lib/data/degradedCache";
import { mapWithConcurrency } from "@/lib/data/cache";
import { fetchObservations } from "@/lib/data/fred";
import { fetchUsCandles } from "@/lib/data/us";
import { HEAVY_SWR_MS } from "@/lib/data/swrPolicy";
import { DRIVERS, SECTORS, SIGNAL_DAYS, type DriverDef } from "./macroSectorConfig";
import { classify, dailyChange, transformLowFreq, type Series } from "./macroSectorCalc";
import { MACRO_SECTOR_META, MACRO_SECTOR_RULES, MACRO_SECTOR_THRESHOLDS, type MacroSectorRule } from "./macroSectorRules";

/**
 * 數據變化 → 台股產業的即時判斷（2026-12-25 使用者：「當哪個數據有哪些變化時會造成哪個產業或哪些造成甚麼方向流動，可以回測後就推估未來」）。
 * 程式決定、AI 只解說：門檻與規則全部來自回測產生檔 macroSectorRules.ts（scripts/backtest/macroSector/analyze.ts），
 * 這裡只用最新數據算「現在各數據近 20 個交易日的變化」，對照門檻找出目前成立的規則，彙整成各產業的推估。
 * 網頁（全球市場「🔮 產業推估」）、API（/api/global/macro-sector）、AI 參考資料（macroSectorText）都讀 getMacroSectorOutlook。
 */

export interface DriverState {
  id: string;
  name: string;
  unit: string;
  /** 近 20 個交易日（月資料＝最新一期較前期）的變化；抓不到是 null */
  change: number | null;
  /** 最新資料日期 */
  asOf: string | null;
  state: "up" | "down" | null;
  low: number | null;
  high: number | null;
  /** 怎麼算的一句話 */
  basis: string;
  /** 原始數據來源（FRED 序列代號或 Yahoo 代號） */
  source: { kind: "fred" | "yahoo"; code: string };
  /** 最新一筆原始數值（FRED 給什麼就是什麼，例如 CPI 是指數、失業率是 %） */
  latest: { date: string; value: number } | null;
  /** 最近的原始觀測值 [日期, 數值]，由舊到新（日資料約 21 筆、週 5 筆、月 13 筆） */
  recent: Array<[string, number]>;
  error?: string;
}

export interface SectorSignal {
  driver: string;
  driverName: string;
  dir: "up" | "down";
  level: MacroSectorRule["level"];
  /** 樣本外（2019 起）平均相對大盤異常超額（％，未來 20 個交易日） */
  expected: number;
  train: MacroSectorRule["train"];
  test: MacroSectorRule["test"];
  text: string;
}

export interface SectorOutlook {
  sector: string;
  name: string;
  /** 偏強（相對大盤）／偏弱／訊號互相抵觸 */
  tone: "偏強" | "偏弱" | "訊號分歧";
  signals: SectorSignal[];
}

export interface MacroSectorOutlook {
  generatedAt: string;
  meta: typeof MACRO_SECTOR_META;
  drivers: DriverState[];
  outlooks: SectorOutlook[];
  /** 所有規則（含目前沒觸發的），畫面列出「過去的關係」用 */
  rules: Array<MacroSectorRule & { driverName: string; sectorName: string; active: boolean }>;
  note: string;
}

export const MACRO_SECTOR_NOTE =
  `用 2010～2018 找規則、2019 年起驗證：某個數據近 ${SIGNAL_DAYS} 個交易日的變化落在歷史前／後 20％（大漲／大跌）時，各產業未來 20 個交易日相對加權指數多漲或少漲多少（已扣掉該產業平常的表現）。` +
  "「已驗證」＝兩段期間都統計顯著；「參考」＝兩段期間方向一致但統計不夠強。產業用代表股等權計算（現存大型股，有存活者偏差）。過去關係不保證未來，不是買賣建議。";

const sortAsc = (rows: Array<{ date: string; value: number }>): Series => [...rows].sort((a, b) => a.date.localeCompare(b.date)).map((r) => [r.date, r.value]);

async function loadRaw(d: DriverDef): Promise<Series> {
  if (d.live.kind === "yahoo") {
    const c = await fetchUsCandles(d.live.code, "3m");
    return c.filter((x) => x.close > 0).map((x) => [x.time.slice(0, 10), x.close]);
  }
  const limit = d.freq === "D" ? SIGNAL_DAYS + 25 : d.freq === "W" ? 12 : 30;
  return sortAsc(await fetchObservations(d.live.code, limit));
}

/** 純函式：由舊到新的原始序列 → 目前的變化值與資料日期（跟回測 analyze.ts 同一套轉換） */
export function currentChange(d: Pick<DriverDef, "freq" | "kind" | "monthly">, raw: Series): { change: number | null; asOf: string | null } {
  if (raw.length === 0) return { change: null, asOf: null };
  if (d.freq === "D") {
    if (raw.length <= SIGNAL_DAYS) return { change: null, asOf: raw.at(-1)![0] };
    const now = raw.at(-1)!, then = raw[raw.length - 1 - SIGNAL_DAYS];
    const v = dailyChange(d.kind, now[1], then[1]);
    return { change: v == null ? null : +v.toFixed(4), asOf: now[0] };
  }
  const tr = transformLowFreq(d, raw);
  const last = tr.at(-1);
  return last ? { change: +last[1].toFixed(4), asOf: last[0] } : { change: null, asOf: raw.at(-1)![0] };
}

/** 回傳給 API／畫面的原始觀測值筆數（日資料涵蓋 20 個交易日的起點、月資料涵蓋年增率的基期） */
const RECENT_POINTS = { D: SIGNAL_DAYS + 1, W: 5, M: 13 } as const;

const basisOf = (d: DriverDef) =>
  d.freq === "D" ? `近 ${SIGNAL_DAYS} 個交易日${d.kind === "ret" ? "漲跌幅" : "變化"}` : d.freq === "W" ? "較 4 週前" : d.monthly === "momChange" ? "最新一期較前期" : "最新一期年增率較前期";

const fmtSigned = (v: number, unit: string) => `${v > 0 ? "+" : ""}${Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)}${unit === "%" ? "%" : ` ${unit}`}`;

/** 純函式：數據狀態 → 各產業推估（測試與畫面共用） */
export function buildOutlooks(drivers: DriverState[], rules: readonly MacroSectorRule[] = MACRO_SECTOR_RULES): SectorOutlook[] {
  const stateOf = new Map(drivers.map((d) => [d.id, d]));
  const bySector = new Map<string, SectorSignal[]>();
  for (const r of rules) {
    const d = stateOf.get(r.driver);
    if (!d || d.state !== r.dir || d.change == null) continue;
    const sectorName = SECTORS.find((s) => s.id === r.sector)?.name ?? r.sector;
    const expected = r.test.mean;
    const sig: SectorSignal = {
      driver: r.driver, driverName: d.name, dir: r.dir, level: r.level, expected, train: r.train, test: r.test,
      text: `${d.name}${basisOf(DRIVERS.find((x) => x.id === r.driver)!)} ${fmtSigned(d.change, d.unit)}（歷史${r.dir === "up" ? "前" : "後"} 20％）→ 過去這種情況下，${sectorName}未來 20 個交易日相對大盤平均${expected >= 0 ? "多漲" : "少漲"} ${Math.abs(expected).toFixed(1)}%（2019 年後 ${r.test.n} 天、方向對的比例 ${r.test.hit}%；2010～2018 ${r.train.mean > 0 ? "+" : ""}${r.train.mean}%）${r.level === "reference" ? "；統計不夠強，僅供參考" : ""}`,
    };
    bySector.set(r.sector, [...(bySector.get(r.sector) ?? []), sig]);
  }
  return [...bySector].map(([sector, signals]) => {
    const pos = signals.some((s) => s.expected > 0), neg = signals.some((s) => s.expected < 0);
    return { sector, name: SECTORS.find((s) => s.id === sector)?.name ?? sector, tone: pos && neg ? "訊號分歧" : pos ? "偏強" : "偏弱", signals } as SectorOutlook;
  }).sort((a, b) => Math.max(...b.signals.map((s) => Math.abs(s.expected))) - Math.max(...a.signals.map((s) => Math.abs(s.expected))));
}

const TTL_MS = 60 * 60_000;
const DEGRADED_TTL_MS = 10 * 60_000;

export function getMacroSectorOutlook(): Promise<MacroSectorOutlook> {
  return cachedWithDegradedPredicate(
    "global:macro-sector:v2",
    TTL_MS,
    DEGRADED_TTL_MS,
    (v) => v.drivers.some((d) => d.error),
    async () => {
      const drivers = await mapWithConcurrency(DRIVERS, 4, async (d): Promise<DriverState> => {
        const t = MACRO_SECTOR_THRESHOLDS[d.id];
        const base = { id: d.id, name: d.name, unit: d.unit, low: t?.low ?? null, high: t?.high ?? null, basis: basisOf(d), source: { kind: d.live.kind, code: d.live.code } };
        try {
          const raw = await loadRaw(d);
          const { change, asOf } = currentChange(d, raw);
          const last = raw.at(-1);
          return { ...base, change, asOf, state: change != null && t ? classify(change, t) : null, latest: last ? { date: last[0], value: last[1] } : null, recent: raw.slice(-RECENT_POINTS[d.freq]) };
        } catch (err) {
          return { ...base, change: null, asOf: null, state: null, latest: null, recent: [], error: `抓不到資料：${(err as Error).message.slice(0, 80)}` };
        }
      });
      const states = new Map(drivers.map((d) => [d.id, d]));
      return {
        generatedAt: new Date().toISOString(),
        meta: MACRO_SECTOR_META,
        drivers,
        outlooks: buildOutlooks(drivers),
        rules: MACRO_SECTOR_RULES.map((r) => ({
          ...r,
          driverName: DRIVERS.find((d) => d.id === r.driver)?.name ?? r.driver,
          sectorName: SECTORS.find((s) => s.id === r.sector)?.name ?? r.sector,
          active: states.get(r.driver)?.state === r.dir,
        })),
        note: MACRO_SECTOR_NOTE,
      };
    },
    { staleWhileRevalidateMs: HEAVY_SWR_MS * 6 },
  );
}

/** AI 參考資料區塊標題（askSystemCompose BLOCK_MARKERS 用同一個常數判斷要不要組入 RULE_MACRO_SECTOR） */
export const MACRO_SECTOR_TITLE = "數據變化 → 台股產業推估";

/** 問題跟產業輪動、總經、資金流向有關才附這段（避免每題都塞） */
export const MACRO_SECTOR_TOPIC_PATTERN = /產業|類股|族群|輪動|總經|資金|流向|油價|原油|匯率|台幣|美元|殖利率|美債|CPI|PCE|通膨|失業|非農|零售|初領|VIX|恐慌|銅價|黃金|費半|推估|預測|鋼鐵|水泥|電纜|航空|觀光|汽車/i;

/** AI 參考資料：程式算好的推估（AI 只能照抄解說，不能自己推因果或改數字） */
export function describeMacroSectorOutlook(o: MacroSectorOutlook | null): string {
  if (!o) return "";
  const moved = o.drivers.filter((d) => d.state && d.change != null).map((d) => `${d.name}${d.basis} ${fmtSigned(d.change!, d.unit)}（${d.state === "up" ? "大漲" : "大跌"}）`);
  const lines = [
    `【${MACRO_SECTOR_TITLE}（本站回測，資料 ${o.generatedAt.slice(0, 10)}）】`,
    `回測：${o.meta.pairs} 組「數據×產業」裡，嚴格驗證通過 ${o.meta.verified} 條、兩段期間方向一致的參考級 ${o.meta.reference} 條；其他組合歷史上沒有穩定關係，不可自己推論。`,
    moved.length ? `目前到達大漲／大跌的數據：${moved.join("；")}` : "目前沒有數據的變化到達歷史前／後 20％。",
    ...o.outlooks.flatMap((s) => s.signals.map((g) => `- ${g.text}`)),
    o.outlooks.length === 0 ? "目前沒有成立的產業推估。" : "",
  ];
  return lines.filter(Boolean).join("\n");
}
