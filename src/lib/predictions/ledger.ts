import { redis } from "@/lib/data/kv";
import { ASSET_BY_KEY } from "@/lib/global/assets";
import { responseAfter, scoreOutcome, type Series } from "@/lib/global/linkageForecastCalc";

/**
 * 預測帳本（通用）：系統與 Muse（小奧）各自寫預測，一次寫入、不可覆蓋（Redis HSETNX），到期後由排程用實際資料計分，
 * 計分結果另存一份、不改原預測。雙方用同一套計分（linkageForecastCalc.scoreOutcome），定期比較準確度。
 * 2026-12-26 布告欄定案：「雙方都做，看誰準。…存檔不可事後修改；…事後對照實際結果計分（命中率、方向正確率），定期公布比較。」
 *
 * kind：
 *  - linkage：跨指數連動（target＝assets.ts 的資產 key，expect＝up|down，horizon＝被牽動資產自己的交易日數）
 *  - rrg-rotation：類股輪動（target＝上市類股名稱，expect＝leading|weakening|lagging|improving，horizon＝週數）
 *  - stock：台股個股（target＝代號，expect＝up|down，horizon＝交易日數，expectedMove＝%）。2026-12-28 使用者「要做個股預測」
 *    （布告欄 BPc792acbb7d544aca：小奧寫個股預測，到期計分並跟系統評等比準）。寫入時附當下的系統評等快照（systemRating，
 *    stockPrediction.ts），計分時一併算「系統評等方向」對不對：建議買進＝看漲（實際漲才算對），先不要買＝不看漲（實際沒漲才算對）。
 *
 * 公平起點：起點日 baseDate 之「當天或之前最後一個收盤」是起點、之後第 horizon 根收盤是終點，兩者都在計分時才從最終資料取，
 * 所以不會用到預測當下還沒定案的價格。Muse 的 baseDate＝寫入當天（台北日期），只算之後的變化；
 * 系統連動預測的 baseDate＝異動當天，寫入前會確認被牽動資產在那之後還沒有新的收盤（見 linkageForecastJob.ts）。
 */

export const PREDICTION_KINDS = ["linkage", "rrg-rotation", "stock"] as const;
export type PredictionKind = (typeof PREDICTION_KINDS)[number];
export const PREDICTION_SOURCES = ["system", "muse"] as const;
export type PredictionSource = (typeof PREDICTION_SOURCES)[number];
export const RRG_EXPECTS = ["leading", "weakening", "lagging", "improving"] as const;

export interface Prediction {
  id: string;
  source: PredictionSource;
  kind: PredictionKind;
  /** 帳本日期（台北日期；系統連動＝異動當天） */
  date: string;
  createdAt: string;
  target: string;
  targetName: string;
  expect: string;
  horizon: number;
  baseDate: string;
  /** 預期幅度（linkage：% 或殖利率百分點，帶正負號）；沒有就 null */
  expectedMove: number | null;
  /** 誰先動（系統連動預測才有） */
  leader?: { key: string; name: string; trigger: string; move: number; z: number } | null;
  basis: string;
  /** 依據規則的歷史命中率（樣本外）、無條件基準、樣本數；沒有回測的是 null */
  hitRate: number | null;
  baseRate: number | null;
  sampleSize: number | null;
  confidence?: number | null;
  author?: string;
  /** stock：寫入當下的本站綜合評等快照（跟小奧預測比準用） */
  systemRating?: SystemRatingSnapshot | null;
}

export interface SystemRatingSnapshot {
  code: string;
  label: string;
  holdingLabel: string;
  supportCount: number;
  againstCount: number;
  confidence: string | null;
  price: number;
}

/** 系統評等隱含的方向：建議買進＝看漲；其他（先不要買）＝不看漲 */
export function ratingImpliesUp(code: string): boolean {
  return code === "buy" || code === "buy-on-pullback";
}

export interface PredictionScore {
  id: string;
  scoredAt: string;
  endDate: string;
  actual: number | string;
  directionCorrect: boolean;
  hit: boolean;
  error: number | null;
  /** 起點收盤（baseDate 當天或之前最後一個收盤）與終點收盤、起點實際日期（2026-12-28 小奧回報：要能由這兩個價格複算 actual） */
  basePrice?: number;
  baseCloseDate?: string;
  endPrice?: number;
  /** stock：系統評等方向對不對（建議買進且實際上漲、或先不要買且實際沒漲＝對）；沒有快照是 null */
  systemCorrect?: boolean | null;
}

export const PREDICTION_PREFIX = "pred:v1";
const itemsKey = (source: string, date: string) => `${PREDICTION_PREFIX}:items:${source}:${date}`;
const scoresKey = (source: string, date: string) => `${PREDICTION_PREFIX}:scores:${source}:${date}`;
const DATES_KEY = `${PREDICTION_PREFIX}:dates`;
const OPEN_KEY = `${PREDICTION_PREFIX}:open`;
/** 超過這麼多天還算不出來（資料一直沒有）就不再嘗試計分 */
const MAX_OPEN_DAYS = 60;
export const SMALL_SAMPLE = 30;

export class PredictionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export const taipeiDate = (ms = Date.now()) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);

/**
 * 寫入（一次寫入、不可覆蓋）：同一來源、同一帳本日期、同一 id 已存在就拒絕，回傳 false。
 */
export async function savePrediction(p: Prediction): Promise<boolean> {
  if (!redis) throw new PredictionError("預測帳本需要資料庫（Redis），目前沒有設定", 503);
  const ok = await redis.hsetnx(itemsKey(p.source, p.date), p.id, p);
  if (!ok) return false;
  await redis.sadd(DATES_KEY, `${p.source}|${p.date}`);
  const open = (await redis.get<string[]>(OPEN_KEY)) ?? [];
  const tag = `${p.source}|${p.date}`;
  if (!open.includes(tag)) await redis.set(OPEN_KEY, [...open, tag]);
  return true;
}

// ---------- Muse 提交的格式驗證 ----------

const ID_RE = /^[\p{L}\p{N}_.-]{1,80}$/u;
/** 台股代號（含 ETF、權證以外的英文尾碼，例如 00631L、2881A） */
export const STOCK_TARGET_RE = /^\d{4,6}[A-Z]?$/;
export const MAX_PER_POST = 40;

export function parseMusePrediction(raw: unknown, i: number, now = Date.now(), author = ""): Prediction {
  const at = `第 ${i + 1} 筆`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new PredictionError(`${at}不是物件`);
  const r = raw as Record<string, unknown>;
  const kind = String(r.kind ?? "linkage");
  if (!(PREDICTION_KINDS as readonly string[]).includes(kind)) throw new PredictionError(`${at}：kind 必須是 ${PREDICTION_KINDS.join("、")}`);
  const target = typeof r.target === "string" ? r.target.trim() : "";
  const expect = String(r.expect ?? r.direction ?? "");
  const basis = typeof r.basis === "string" ? r.basis.trim() : "";
  if (!basis || basis.length > 600) throw new PredictionError(`${at}：basis（依據）必填、最多 600 字`);
  let targetName = target;
  let horizon: number;
  let expectedMove: number | null = null;
  if (kind === "linkage" || kind === "stock") {
    if (kind === "linkage") {
      const a = ASSET_BY_KEY.get(target);
      if (!a) throw new PredictionError(`${at}：target 必須是全球市場資產 key（例如 taiex、sox、btc、us10y），見 /api/global/markets`);
      targetName = a.name;
    } else if (!STOCK_TARGET_RE.test(target.toUpperCase())) throw new PredictionError(`${at}：target 必須是台股代號（例如 2330、00631L）`);
    if (expect !== "up" && expect !== "down") throw new PredictionError(`${at}：expect 必須是 up 或 down`);
    horizon = Number(r.horizon ?? r.horizonDays);
    if (!Number.isInteger(horizon) || horizon < 1 || horizon > 20) throw new PredictionError(`${at}：horizon 必須是 1～20 的整數（交易日）`);
    if (r.expectedMove != null) {
      const m = Number(r.expectedMove);
      if (!Number.isFinite(m) || Math.abs(m) > 50) throw new PredictionError(`${at}：expectedMove 必須是 −50～50 的數字（% 或殖利率百分點）`);
      if (m !== 0 && (m > 0) !== (expect === "up")) throw new PredictionError(`${at}：expectedMove 的正負號跟 expect 不一致`);
      expectedMove = m;
    }
  } else {
    if (!target || target.length > 20) throw new PredictionError(`${at}：target 必須是上市類股名稱（同 /api/market/sector-rrg 的 items[].name）`);
    if (!(RRG_EXPECTS as readonly string[]).includes(expect)) throw new PredictionError(`${at}：expect 必須是 ${RRG_EXPECTS.join("、")}`);
    horizon = 1;
  }
  const date = taipeiDate(now);
  if (kind === "stock") targetName = target.toUpperCase();
  const id = r.id == null ? `${kind}-${target}-${expect}-h${horizon}` : String(r.id);
  if (!ID_RE.test(id)) throw new PredictionError(`${at}：id 只能用文字、數字、底線、點、減號，最多 80 字`);
  let confidence: number | null = null;
  if (r.confidence != null) {
    confidence = Number(r.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new PredictionError(`${at}：confidence 必須是 0～1`);
  }
  const leaderKey = typeof r.leader === "string" ? r.leader : null;
  return {
    id, source: "muse", kind: kind as PredictionKind, date, createdAt: new Date(now).toISOString(), target: kind === "stock" ? target.toUpperCase() : target, targetName, expect, horizon,
    baseDate: date, expectedMove,
    leader: leaderKey ? { key: leaderKey, name: ASSET_BY_KEY.get(leaderKey)?.name ?? leaderKey, trigger: "", move: 0, z: 0 } : null,
    basis, hitRate: null, baseRate: null, sampleSize: null, confidence, ...(author ? { author } : {}),
  };
}

// ---------- 讀取 ----------

export interface PredictionRow extends Prediction {
  score: PredictionScore | null;
}

export async function listPredictions(opts: { from: string; to: string; source?: string; kind?: string }): Promise<PredictionRow[]> {
  if (!redis) return [];
  const tags = ((await redis.smembers<string[]>(DATES_KEY)) ?? [])
    .map((t) => t.split("|") as [string, string])
    .filter(([s, d]) => d >= opts.from && d <= opts.to && (!opts.source || s === opts.source));
  const rows: PredictionRow[] = [];
  for (const [s, d] of tags) {
    const [items, scores] = await Promise.all([redis.hgetall<Record<string, Prediction>>(itemsKey(s, d)), redis.hgetall<Record<string, PredictionScore>>(scoresKey(s, d))]);
    for (const p of Object.values(items ?? {})) {
      if (opts.kind && p.kind !== opts.kind) continue;
      rows.push({ ...p, score: scores?.[p.id] ?? null });
    }
  }
  return rows.sort((a, b) => (a.date === b.date ? a.source.localeCompare(b.source) || a.id.localeCompare(b.id) : b.date.localeCompare(a.date)));
}

// ---------- 計分 ----------

export interface ScoreDeps {
  /** 資產日收盤（只含已定案的收盤） */
  series: (assetKey: string) => Promise<Series | null>;
  /** 類股在 baseDate 之後第一週的象限與日期；還沒有就 null */
  rrgAfter?: (sector: string, baseDate: string) => Promise<{ date: string; quadrant: string } | null>;
  /** 台股個股已收盤日K（stock 計分用；不含盤中那根） */
  stockSeries?: (symbol: string) => Promise<Series | null>;
}

function pricesOf(s: Series, r: { baseIdx: number; endIdx: number }) {
  return { basePrice: s.closes[r.baseIdx], baseCloseDate: s.dates[r.baseIdx], endPrice: s.closes[r.endIdx] };
}

export async function scoreOne(p: Prediction, deps: ScoreDeps, now = Date.now()): Promise<PredictionScore | null> {
  if (p.kind === "linkage") {
    const s = await deps.series(p.target);
    if (!s) return null;
    const r = responseAfter(s, p.baseDate, p.horizon, !!ASSET_BY_KEY.get(p.target)?.isRate, 15);
    if (!r) return null;
    const sc = scoreOutcome(p.expect as "up" | "down", p.expectedMove, r.move);
    return { id: p.id, scoredAt: new Date(now).toISOString(), endDate: s.dates[r.endIdx], ...sc, ...pricesOf(s, r) };
  }
  if (p.kind === "stock" && deps.stockSeries) {
    const s = await deps.stockSeries(p.target);
    if (!s) return null;
    const r = responseAfter(s, p.baseDate, p.horizon, false, 15);
    if (!r) return null;
    const sc = scoreOutcome(p.expect as "up" | "down", p.expectedMove, r.move);
    const systemCorrect = p.systemRating ? (ratingImpliesUp(p.systemRating.code) ? r.move > 0 : r.move <= 0) : null;
    return { id: p.id, scoredAt: new Date(now).toISOString(), endDate: s.dates[r.endIdx], ...sc, ...pricesOf(s, r), systemCorrect };
  }
  if (p.kind === "rrg-rotation" && deps.rrgAfter) {
    const a = await deps.rrgAfter(p.target, p.baseDate);
    if (!a) return null;
    const ok = a.quadrant === p.expect;
    return { id: p.id, scoredAt: new Date(now).toISOString(), endDate: a.date, actual: a.quadrant, directionCorrect: ok, hit: ok, error: null };
  }
  return null;
}

/** 計分所有未完成的帳本日期；回傳這次新計分的筆數。計分結果用 HSETNX 另存，原預測不動。 */
export async function scoreOpenPredictions(deps: ScoreDeps, now = Date.now()): Promise<{ scored: number; open: number }> {
  if (!redis) return { scored: 0, open: 0 };
  const open = (await redis.get<string[]>(OPEN_KEY)) ?? [];
  const still: string[] = [];
  let scored = 0;
  const cutoff = taipeiDate(now - MAX_OPEN_DAYS * 86_400_000);
  for (const tag of open) {
    const [s, d] = tag.split("|");
    const [items, scores] = await Promise.all([redis.hgetall<Record<string, Prediction>>(itemsKey(s, d)), redis.hgetall<Record<string, PredictionScore>>(scoresKey(s, d))]);
    let pending = 0;
    for (const p of Object.values(items ?? {})) {
      if (scores?.[p.id]) continue;
      const sc = await scoreOne(p, deps, now).catch(() => null);
      if (sc) {
        if (await redis.hsetnx(scoresKey(s, d), p.id, sc)) scored++;
      } else pending++;
    }
    if (pending > 0 && d >= cutoff) still.push(tag);
  }
  // 計分期間若有新寫入的帳本日期，保留
  const latest = (await redis.get<string[]>(OPEN_KEY)) ?? [];
  await redis.set(OPEN_KEY, [...new Set([...still, ...latest.filter((t) => !open.includes(t))])]);
  return { scored, open: still.length };
}

// ---------- 雙方比較 ----------

export interface SourceSummary {
  source: PredictionSource;
  kind: PredictionKind | "all";
  total: number;
  scored: number;
  directionAccuracy: number | null;
  hitRate: number | null;
  /** 平均幅度誤差（有預期幅度的才算） */
  meanError: number | null;
  smallSample: boolean;
}

export function summarize(rows: PredictionRow[]): SourceSummary[] {
  const out: SourceSummary[] = [];
  for (const source of PREDICTION_SOURCES)
    for (const kind of ["all", ...PREDICTION_KINDS] as const) {
      const sel = rows.filter((r) => r.source === source && (kind === "all" || r.kind === kind));
      const sc = sel.filter((r) => r.score).map((r) => r.score!);
      const errs = sc.map((x) => x.error).filter((e): e is number => e != null);
      const pct = (n: number) => (sc.length ? Math.round((n / sc.length) * 1000) / 10 : null);
      out.push({
        source, kind, total: sel.length, scored: sc.length,
        directionAccuracy: pct(sc.filter((x) => x.directionCorrect).length),
        hitRate: pct(sc.filter((x) => x.hit).length),
        meanError: errs.length ? Math.round((errs.reduce((a, b) => a + b, 0) / errs.length) * 1000) / 1000 : null,
        smallSample: sc.length < SMALL_SAMPLE,
      });
    }
  return out;
}

/** 雙方都預測過的同一題（同 kind、同 target、同起點日、同時間窗）逐題對照 */
export function headToHead(rows: PredictionRow[]) {
  const key = (r: PredictionRow) => `${r.kind}|${r.target}|${r.baseDate}|${r.horizon}`;
  const sys = new Map(rows.filter((r) => r.source === "system").map((r) => [key(r), r]));
  const pairs = rows.filter((r) => r.source === "muse" && sys.has(key(r))).map((m) => ({ system: sys.get(key(m))!, muse: m }));
  const both = pairs.filter((p) => p.system.score && p.muse.score);
  return {
    count: pairs.length,
    scored: both.length,
    systemCorrect: both.filter((p) => p.system.score!.directionCorrect).length,
    museCorrect: both.filter((p) => p.muse.score!.directionCorrect).length,
    smallSample: both.length < SMALL_SAMPLE,
  };
}

/** 個股預測：小奧方向正確率 vs 同一題寫入當下的系統評等方向正確率 */
export function stockVsRating(rows: PredictionRow[]) {
  const sc = rows.filter((r) => r.kind === "stock" && r.source === "muse" && r.score && r.score.systemCorrect != null);
  return {
    scored: sc.length,
    museCorrect: sc.filter((r) => r.score!.directionCorrect).length,
    systemCorrect: sc.filter((r) => r.score!.systemCorrect).length,
    smallSample: sc.length < SMALL_SAMPLE,
  };
}

// ---------- 查詢 API 共用（/api/global/predictions 與 /api/agent/predictions 同一份） ----------

export const PREDICTIONS_NOTE =
  "預測一經寫入就不能修改或刪除（同一來源、同一天、同一 id 再寫會被拒絕）；到期後用實際收盤計分，計分另存。個股預測（kind＝stock）另附寫入當下的本站評等，計分時一併算評等方向對不對（建議買進＝看漲、先不要買＝不看漲）。方向正確＝實際漲跌方向跟預測相同；命中＝方向正確且實際幅度達預期幅度的一半以上（沒寫預期幅度就等於方向正確）。已計分少於 30 筆時標示樣本少，比較結果僅供參考。";

export async function predictionsReport(p: URLSearchParams, now = Date.now()) {
  const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  const to = day(p.get("to")) || taipeiDate(now);
  const from = day(p.get("from")) || taipeiDate(Date.parse(`${to}T00:00:00Z`) - 13 * 86_400_000 - 8 * 3_600_000);
  if (from > to) throw new PredictionError("from 不能晚於 to");
  const source = p.get("source") ?? undefined;
  const kind = p.get("kind") ?? undefined;
  if (source && !(PREDICTION_SOURCES as readonly string[]).includes(source)) throw new PredictionError(`source 必須是 ${PREDICTION_SOURCES.join("、")}`);
  if (kind && !(PREDICTION_KINDS as readonly string[]).includes(kind)) throw new PredictionError(`kind 必須是 ${PREDICTION_KINDS.join("、")}`);
  // 比較摘要固定看最近 summaryDays 天（預設 90），不受 from/to 影響
  const summaryDays = Math.min(400, Math.max(7, Number(p.get("summaryDays")) || 90));
  const sFrom = taipeiDate(now - summaryDays * 86_400_000);
  const [rows, all] = await Promise.all([listPredictions({ from, to, source, kind }), listPredictions({ from: sFrom, to: taipeiDate(now) })]);
  return { from, to, predictions: rows, summary: { days: summaryDays, bySource: summarize(all), headToHead: headToHead(all), stockVsRating: stockVsRating(all) }, note: PREDICTIONS_NOTE, generatedAt: new Date(now).toISOString() };
}
