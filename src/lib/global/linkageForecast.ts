import { ASSET_BY_KEY } from "./assets";
import { LINKAGE_ASSETS } from "./linkageForecastConfig";
import { BIG_MOVE_Z, dailySd, MA_BREAK_MIN_Z, moveOf, round4, triggersAt, TRIGGER_NAMES, type Dir, type Series, type Trigger, type TriggerType } from "./linkageForecastCalc";
import { LINKAGE_FORECAST_META, LINKAGE_PAIRS, LINKAGE_RULES, LINKAGE_SAME_SOURCE, type LinkageRule } from "./linkageForecastRules";

/**
 * 跨指數連動預測（程式決定、不用 AI）：關係庫查詢、異動 → 牽動清單、系統每日預測的組成。
 * 規則來自回測產生檔 linkageForecastRules.ts（scripts/backtest/linkage/analyze.ts），只有 verified（樣本外驗證通過）的才進預測；
 * 未驗證的畫面與 API 看得到、標「未驗證」，不預測。
 */

const nameOf = (k: string) => ASSET_BY_KEY.get(k)?.name ?? k;
const isRate = (k: string) => !!ASSET_BY_KEY.get(k)?.isRate;
const unitOf = (k: string) => (isRate(k) ? "個百分點" : "%");
const sign = (n: number, d = 2) => `${n > 0 ? "+" : ""}${n.toFixed(d)}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const lift = (r: LinkageRule) => (r.test ? r.test.hit - r.test.base : -1);

export interface LinkageImpact {
  target: string;
  targetName: string;
  expect: Dir;
  horizon: number;
  verified: boolean;
  /** 樣本外（2019 起）命中率／無條件基準／事件數；樣本外不足時 null */
  hitRate: number | null;
  baseRate: number | null;
  sampleSize: number | null;
  trainHitRate: number;
  expectedMove: number | null;
  avgMove: number | null;
  maxError: number | null;
  text: string;
}

function impactOf(r: LinkageRule): LinkageImpact {
  const t = r.test;
  const dirText = r.expect === "up" ? "上漲" : "下跌";
  const stat = t ? `2019 年起 ${t.n} 次命中 ${pct(t.hit)}（不看訊號的基準 ${pct(t.base)}）` : "樣本外資料不足";
  const move = r.expectedMove == null ? "" : `，平均 ${sign(r.expectedMove)}${unitOf(r.target)}`;
  return {
    target: r.target, targetName: nameOf(r.target), expect: r.expect, horizon: r.h, verified: r.verified,
    hitRate: t?.hit ?? null, baseRate: t?.base ?? null, sampleSize: t?.n ?? null, trainHitRate: r.train.hit,
    expectedMove: r.expectedMove, avgMove: t?.mean ?? null, maxError: r.maxError,
    text: `${nameOf(r.target)} ${r.h} 個交易日內偏${dirText}${move}；${stat}${r.verified ? "" : "（未驗證，不列入預測）"}`,
  };
}

/** 某資產出現某種異動時，會牽動誰（已驗證排前面、依樣本外命中率比基準高多少排序） */
export function impactsFor(leader: string, dir: Dir, type?: TriggerType): Array<LinkageImpact & { type: TriggerType }> {
  return LINKAGE_RULES.filter((r) => r.leader === leader && r.dir === dir && (!type || r.type === type))
    .sort((a, b) => Number(b.verified) - Number(a.verified) || lift(b) - lift(a))
    .map((r) => ({ ...impactOf(r), type: r.type }));
}

export interface LinkageAnomaly {
  key: string;
  name: string;
  date: string;
  trigger: Trigger;
  triggerName: string;
  text: string;
  impacts: Array<LinkageImpact & { type: TriggerType }>;
  /** true＝用即時報價判斷（當天還沒收盤），只供參考、不寫預測 */
  live?: boolean;
}

/** 一個資產某一天的異動（已收盤與即時共用同一套判斷與文字） */
function anomaliesAt(k: string, s: Series, live: boolean): LinkageAnomaly[] {
  const i = s.dates.length - 1;
  return triggersAt(s, i, isRate(k)).map((t) => ({
    key: k, name: nameOf(k), date: s.dates[i], trigger: { ...t, move: Math.round(t.move * 1000) / 1000, z: Math.round(t.z * 100) / 100 }, triggerName: TRIGGER_NAMES[t.type],
    text: `${nameOf(k)} ${s.dates[i]}${live ? "（即時、尚未收盤）" : ""} ${TRIGGER_NAMES[t.type]}（${sign(t.move)}${unitOf(k)}，平常波動的 ${Math.abs(t.z).toFixed(1)} 倍）`,
    impacts: impactsFor(k, t.dir, t.type),
    ...(live ? { live: true } : {}),
  }));
}

export function detectAnomalies(hist: Record<string, Series>): LinkageAnomaly[] {
  const out: LinkageAnomaly[] = [];
  for (const k of LINKAGE_ASSETS) {
    const s = hist[k];
    if (!s || s.dates.length < 70) continue;
    out.push(...anomaliesAt(k, s, false));
  }
  return out;
}

/** 已收盤序列接上一天「變動 move（% 或百分點）」 */
function withMove(k: string, s: Series, date: string, move: number): Series {
  const last = s.closes[s.closes.length - 1];
  return { dates: [...s.dates, date], closes: [...s.closes, isRate(k) ? last + move : last * (1 + move / 100)] };
}

/** 即時報價的當日變動（date＝那筆成交屬於哪個交易日） */
export interface LiveMove {
  date: string;
  move: number;
}

/** 盤中／還沒收盤的異動：只看交易日比最後一根已收盤日還新的資產，門檻跟收盤判斷完全相同 */
export function detectLiveAnomalies(hist: Record<string, Series>, live: Record<string, LiveMove | undefined>): LinkageAnomaly[] {
  const out: LinkageAnomaly[] = [];
  for (const k of LINKAGE_ASSETS) {
    const s = hist[k], q = live[k];
    if (!s || !q || s.dates.length < 70 || q.date <= s.dates[s.dates.length - 1]) continue;
    out.push(...anomaliesAt(k, withMove(k, s, q.date, q.move), true));
  }
  return out;
}

/** 這個資產多大的單日變動才算「大漲跌」（% 或百分點）；資料不足回 null */
export function bigMoveThreshold(k: string, s: Series | undefined): number | null {
  if (!s) return null;
  const v = dailySd(withMove(k, s, "9999-12-31", 0), s.dates.length, isRate(k));
  return v == null ? null : round4(v * BIG_MOVE_Z);
}

export interface MoveGrade {
  move: number;
  /** 是平常（前 60 日標準差）的幾倍 */
  z: number;
  /** 單日大漲跌的門檻（% 或百分點） */
  threshold: number;
  /** 這個幅度會觸發哪幾種異動（空陣列＝未達門檻） */
  types: TriggerType[];
  impacts: Array<LinkageImpact & { type: TriggerType }>;
  text: string;
}

/**
 * 模擬「下一個交易日變動 move」：用跟正式判斷同一個 triggersAt 分級。關係庫只有「方向＋異動類型」的規則，
 * 所以幅度只決定有沒有達到門檻、是哪一類異動，牽動的預期幅度是歷史同類事件的平均，不會按這次幅度放大縮小。
 */
export function gradeMove(k: string, s: Series | undefined, move: number): MoveGrade | null {
  const threshold = bigMoveThreshold(k, s);
  if (!s || threshold == null || !Number.isFinite(move) || move === 0) return null;
  const next = withMove(k, s, "9999-12-31", move);
  const triggers = triggersAt(next, next.closes.length - 1, isRate(k));
  const types = triggers.map((t) => t.type);
  const z = Math.round((moveOf(next.closes[next.closes.length - 2], next.closes[next.closes.length - 1], isRate(k)) / (threshold / BIG_MOVE_Z)) * 100) / 100;
  const u = unitOf(k);
  const limit = `門檻：單日大漲跌 ±${threshold.toFixed(2)}${u}（前 60 日標準差 ${BIG_MOVE_Z} 倍）；突破／跌破 20 日均線要變動 ≥ ${(threshold / BIG_MOVE_Z * MA_BREAK_MIN_Z).toFixed(2)}${u} 且收盤穿越均線`;
  return {
    move, z, threshold, types,
    impacts: triggers.flatMap((t) => impactsFor(k, t.dir, t.type)),
    text: `${nameOf(k)} ${sign(move)}${u}（平常波動的 ${Math.abs(z).toFixed(1)} 倍）：${types.length ? `達到「${types.map((t) => TRIGGER_NAMES[t]).join("、")}」` : "未達任何異動門檻，關係庫沒有這種幅度的統計"}。${limit}。牽動清單的預期幅度是歷史同類事件的平均，不按本次幅度縮放。`,
  };
}

export interface LinkagePairView {
  leader: string;
  leaderName: string;
  target: string;
  targetName: string;
  sync: number | null;
  lead: [number | null, number | null, number | null];
  /** 領先 1～3 日中相關最強的天數 */
  bestLead: number | null;
  sameSource: boolean;
  verifiedRules: number;
}

const SAME = new Set(LINKAGE_SAME_SOURCE);

export function pairsView(asset?: string): LinkagePairView[] {
  return LINKAGE_PAIRS.filter((p) => !asset || p[0] === asset || p[1] === asset).map((p) => {
    const lead: [number | null, number | null, number | null] = [p[3], p[4], p[5]];
    let best: number | null = null;
    lead.forEach((v, i) => {
      if (v != null && (best == null || Math.abs(v) > Math.abs(lead[best - 1]!))) best = i + 1;
    });
    return {
      leader: p[0], leaderName: nameOf(p[0]), target: p[1], targetName: nameOf(p[1]), sync: p[2], lead, bestLead: best,
      sameSource: SAME.has(`${p[0]}|${p[1]}`),
      verifiedRules: LINKAGE_RULES.filter((r) => r.verified && r.leader === p[0] && r.target === p[1]).length,
    };
  });
}

export const LINKAGE_FORECAST_NOTE =
  "關係庫與命中率由 2010～2018 年資料找規則、2019 年起樣本外驗證（多重比較控制），只有驗證通過的規則才會產生預測；命中率要跟「不看訊號的基準」比，高出越多才越有參考價值。過去關係不保證未來，不是買賣建議。方法：docs/backtest/2026-12-cross-asset-linkage.md。";

export const linkageForecastMeta = () => LINKAGE_FORECAST_META;

// ---------- 系統每日預測 ----------

export interface SystemLinkagePrediction {
  id: string;
  date: string;
  target: string;
  targetName: string;
  expect: Dir;
  horizon: number;
  expectedMove: number | null;
  leader: { key: string; name: string; trigger: string; move: number; z: number };
  basis: string;
  hitRate: number | null;
  baseRate: number | null;
  sampleSize: number | null;
}

/**
 * 依「已定案的收盤」產生系統預測（純函式）：每個被牽動資產、每個異動日期只出一則；
 * 多條已驗證規則方向相反時，依樣本外命中率比基準高多少加權投票，依據裡寫明有分歧。
 * 被牽動資產在異動日之後已經有新收盤（反應已開始）就不預測，避免事後諸葛。
 * maxAgeDays：異動日距今超過這麼多天就不預測（例如連假後的舊異動）。
 */
export function buildSystemLinkagePredictions(hist: Record<string, Series>, todayTaipei: string, maxAgeDays = 4): SystemLinkagePrediction[] {
  type Cand = { rule: LinkageRule; a: LinkageAnomaly };
  const groups = new Map<string, Cand[]>();
  for (const a of detectAnomalies(hist)) {
    if (Date.parse(todayTaipei) - Date.parse(a.date) > maxAgeDays * 86_400_000) continue;
    for (const rule of LINKAGE_RULES) {
      if (!rule.verified || rule.leader !== a.key || rule.type !== a.trigger.type || rule.dir !== a.trigger.dir) continue;
      const ts = hist[rule.target];
      if (!ts || ts.dates.length === 0 || ts.dates[ts.dates.length - 1] > a.date) continue;
      const g = `${rule.target}|${a.date}`;
      groups.set(g, [...(groups.get(g) ?? []), { rule, a }]);
    }
  }
  const out: SystemLinkagePrediction[] = [];
  for (const [g, cands] of groups) {
    const [target, date] = g.split("|");
    const w = (d: Dir) => cands.filter((c) => c.rule.expect === d).reduce((s, c) => s + Math.max(0, lift(c.rule)), 0);
    const expect: Dir = w("up") >= w("down") ? "up" : "down";
    const win = cands.filter((c) => c.rule.expect === expect).sort((x, y) => lift(y.rule) - lift(x.rule));
    const best = win[0];
    const against = cands.filter((c) => c.rule.expect !== expect);
    const leaders = [...new Set(win.map((c) => c.a.text))];
    const r = best.rule;
    const imp = impactOf(r);
    out.push({
      id: `lk-${target}-${expect}-h${r.h}`,
      date, target, targetName: nameOf(target), expect, horizon: r.h, expectedMove: r.expectedMove,
      leader: { key: best.a.key, name: best.a.name, trigger: best.a.triggerName, move: best.a.trigger.move, z: best.a.trigger.z },
      basis: `${leaders.join("；")} → ${imp.text}${win.length > 1 ? `（同方向規則 ${win.length} 條）` : ""}${against.length ? `；另有 ${against.length} 條規則指向相反方向，訊號分歧` : ""}`,
      hitRate: r.test?.hit ?? null, baseRate: r.test?.base ?? null, sampleSize: r.test?.n ?? null,
    });
  }
  return out.sort((a, b) => a.target.localeCompare(b.target));
}
