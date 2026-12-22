/**
 * 多方比對（資料正確性）的唯一判斷函式（2026-12-22 使用者：「數據常常不穩定，AI 抓的資料也是會錯誤，所以我需要多方比對」）。
 * 純函式、有單元測試（src/__tests__/dataConsensus.test.ts）；抓資料在 dataCheck.ts，寫差異紀錄在 discrepancyLog.ts。
 *
 * 規則：
 * 1. 採信順序固定：官方即時（證交所／櫃買 MIS）＞ 官方盤後日行情（STOCK_DAY_ALL／tpex_mainboard_quotes）＞ Yahoo。
 *    採用值一律取順序最前、有值的來源——網站與 AI 顯示的本來就是官方值，比對只負責「發現不一致」，不拿第二來源蓋掉官方。
 * 2. 交易日不同（例如 Yahoo 還停在昨天）＝不能比，標「日期不同」不算差異。
 * 3. 即時欄位（現價、漲跌、成交量）兩邊資料時間差超過 SYNC_WINDOW_MS（Yahoo 台股有延遲）＝標「時間不同步」不算差異；
 *    昨收與時間無關，照比。
 * 4. 差異超過容許值＝「不一致」（mismatch），寫進差異紀錄；容許值見 FIELD_TOLERANCE（含成交量口徑差：
 *    Yahoo 的量含盤後定價，2026-12-22 實測 2330 官方 21,921 張 vs Yahoo 23,032,417 股，差 5%）。
 */

export type ConsensusField = "price" | "change" | "prevClose" | "volume";
export type SourceId = "official-live" | "official-daily" | "yahoo";

/** 採信順序（前面優先）。 */
export const SOURCE_PRIORITY: SourceId[] = ["official-live", "official-daily", "yahoo"];

export const FIELD_LABELS: Record<ConsensusField, string> = { price: "現價", change: "漲跌", prevClose: "昨收", volume: "成交量（股）" };

/** 容許值：rel＝相對差（比例），abs＝絕對差；兩者取大。 */
export const FIELD_TOLERANCE: Record<ConsensusField, { rel: number; abs: number }> = {
  price: { rel: 0.003, abs: 0.05 },
  change: { rel: 0.003, abs: 0.05 }, // rel 以現價為基準（漲跌本身可能接近 0）
  prevClose: { rel: 0.002, abs: 0.01 },
  volume: { rel: 0.08, abs: 1000 },
};

/** 即時欄位兩邊資料時間相差超過這麼久就不比（Yahoo 台股報價有延遲）。 */
export const SYNC_WINDOW_MS = 3 * 60_000;
const LIVE_FIELDS: ConsensusField[] = ["price", "change", "volume"];

export interface SourceSnapshot {
  source: SourceId;
  /** 顯示用名稱，例如「證交所 MIS」「Yahoo」。 */
  label: string;
  /** 交易日 YYYY-MM-DD（台北）；不知道就不填。 */
  tradeDate?: string;
  /** 上游資料時間（ISO）；不知道就不填。 */
  asOf?: string;
  /** 這個交易日已收盤定案（兩邊都定案時，即時欄位不看資料時間差；收盤後 MIS 的 tlong 會跳到 14:30 盤後交易時間）。 */
  settled?: boolean;
  values: Partial<Record<ConsensusField, number | null>>;
}

export type VerdictStatus = "agree" | "mismatch" | "single" | "none" | "date-gap" | "time-gap";

export interface FieldVerdict {
  field: ConsensusField;
  status: VerdictStatus;
  adopted: number | null;
  adoptedSource: SourceId | null;
  values: Array<{ source: SourceId; label: string; value: number | null; tradeDate?: string; asOf?: string }>;
  /** 與採用值的最大相對差（%）；沒得比時為 null。 */
  maxDiffPct: number | null;
  reason: string;
}

function tolerance(field: ConsensusField, adopted: number, reference: number): number {
  const t = FIELD_TOLERANCE[field];
  return Math.max(t.abs, Math.abs(field === "change" ? reference : adopted) * t.rel);
}

/**
 * 判斷一個欄位（純函式）。`reference`：漲跌的相對容許值用現價當基準，呼叫端傳官方現價。
 */
export function judgeField(field: ConsensusField, snapshots: SourceSnapshot[], reference = 0): FieldVerdict {
  const sorted = [...snapshots].sort((a, b) => SOURCE_PRIORITY.indexOf(a.source) - SOURCE_PRIORITY.indexOf(b.source));
  const settledBy = new Map(sorted.map((s) => [s.source, s.settled === true]));
  const values = sorted.map((s) => ({
    source: s.source,
    label: s.label,
    value: typeof s.values[field] === "number" && Number.isFinite(s.values[field]) ? (s.values[field] as number) : null,
    tradeDate: s.tradeDate,
    asOf: s.asOf,
  }));
  const present = values.filter((v) => v.value !== null);
  const base: Omit<FieldVerdict, "status" | "reason" | "maxDiffPct"> = {
    field,
    adopted: present[0]?.value ?? null,
    adoptedSource: present[0]?.source ?? null,
    values,
  };
  if (present.length === 0) return { ...base, status: "none", maxDiffPct: null, reason: "所有來源都沒有這個數字" };
  if (present.length === 1) return { ...base, status: "single", maxDiffPct: null, reason: `只有${present[0].label}有資料，無法比對` };

  const head = present[0];
  const comparable = present.slice(1).filter((v) => {
    if (head.tradeDate && v.tradeDate && head.tradeDate !== v.tradeDate) return false;
    if (LIVE_FIELDS.includes(field) && head.asOf && v.asOf && !(settledBy.get(head.source) && settledBy.get(v.source))) {
      const gap = Math.abs(Date.parse(head.asOf) - Date.parse(v.asOf));
      if (Number.isFinite(gap) && gap > SYNC_WINDOW_MS) return false;
    }
    return true;
  });
  if (comparable.length === 0) {
    const dateGap = present.slice(1).some((v) => head.tradeDate && v.tradeDate && head.tradeDate !== v.tradeDate);
    return {
      ...base,
      status: dateGap ? "date-gap" : "time-gap",
      maxDiffPct: null,
      reason: dateGap ? "各來源的交易日不同，不比對" : `各來源資料時間相差超過 ${SYNC_WINDOW_MS / 60_000} 分鐘，不比對`,
    };
  }
  const adopted = head.value as number;
  let maxDiffPct = 0;
  const bad: string[] = [];
  for (const v of comparable) {
    const diff = Math.abs((v.value as number) - adopted);
    const denom = Math.abs(field === "change" ? reference || adopted : adopted);
    if (denom > 0) maxDiffPct = Math.max(maxDiffPct, (diff / denom) * 100);
    if (diff > tolerance(field, adopted, reference)) bad.push(`${v.label} ${v.value}`);
  }
  maxDiffPct = Math.round(maxDiffPct * 1000) / 1000;
  if (bad.length > 0) {
    return { ...base, status: "mismatch", maxDiffPct, reason: `${head.label} ${adopted} 與 ${bad.join("、")} 差異超過容許值，採用${head.label}` };
  }
  return { ...base, status: "agree", maxDiffPct, reason: `${present.length} 個來源一致（容許差 ${FIELD_TOLERANCE[field].rel * 100}%）` };
}

/** 一檔股票所有欄位一起判斷（純函式）。 */
export function judgeQuoteConsensus(snapshots: SourceSnapshot[]): FieldVerdict[] {
  const officialPrice = snapshots.find((s) => s.source === "official-live")?.values.price ?? 0;
  return (Object.keys(FIELD_LABELS) as ConsensusField[]).map((f) => judgeField(f, snapshots, officialPrice ?? 0));
}

/** 不一致欄位的精簡說明（AI 參考資料與 API 摘要共用）；全部一致或沒得比時回空字串。 */
export function describeMismatches(verdicts: FieldVerdict[]): string {
  const bad = verdicts.filter((v) => v.status === "mismatch");
  if (bad.length === 0) return "";
  return bad
    .map((v) => `${FIELD_LABELS[v.field]}：${v.values.filter((x) => x.value !== null).map((x) => `${x.label} ${x.value}`).join("／")}（採用 ${v.values.find((x) => x.source === v.adoptedSource)?.label}）`)
    .join("；");
}
