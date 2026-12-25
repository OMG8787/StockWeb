import { ASSET_BY_KEY } from "./assets";
import { LINKAGE_ASSETS } from "./linkageForecastConfig";
import { triggersAt, TRIGGER_NAMES, type Dir, type Series, type Trigger, type TriggerType } from "./linkageForecastCalc";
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
}

export function detectAnomalies(hist: Record<string, Series>): LinkageAnomaly[] {
  const out: LinkageAnomaly[] = [];
  for (const k of LINKAGE_ASSETS) {
    const s = hist[k];
    if (!s || s.dates.length < 70) continue;
    const i = s.dates.length - 1;
    for (const t of triggersAt(s, i, isRate(k))) {
      out.push({
        key: k, name: nameOf(k), date: s.dates[i], trigger: { ...t, move: Math.round(t.move * 1000) / 1000, z: Math.round(t.z * 100) / 100 }, triggerName: TRIGGER_NAMES[t.type],
        text: `${nameOf(k)} ${s.dates[i]} ${TRIGGER_NAMES[t.type]}（${sign(t.move)}${unitOf(k)}，平常波動的 ${Math.abs(t.z).toFixed(1)} 倍）`,
        impacts: impactsFor(k, t.dir, t.type),
      });
    }
  }
  return out;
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
