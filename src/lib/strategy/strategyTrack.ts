import type { CodeHorizonStat } from "@/lib/ai/learning/summary";
import { SCOREBOARD_MIN_SAMPLES } from "@/lib/ai/learning/summary";
import { normalizeParams } from "./indicatorCatalog";
import type { StrategyConfig, UserIndicator } from "./engine";
import { STRATEGY_TEMPLATES, type StrategyTemplate } from "./templates";
import type { HistoryView } from "./historyTest";
import type { TrackLevel } from "./strategyTrackLabels";
import { AI_LINE_ID, lineLabel, type AlertLine } from "./alertFormat";

/**
 * 策略過去準不準、訊號互相矛盾時聽誰的（Muse 12/24 FB7b7d；純函式、有測試）。
 * 只標示與說明，**不改任何評分或訊號**。成績只用現成的真實數字：
 *  - AI 策略（本站評等）：每日學習彙總的「建議買進」20 個交易日成績；
 *  - 由範本建立、條件沒改過的策略：範本的歷史回測（templates.ts evidence）；
 *  - 其他自訂策略：系統自動跑的 3 年歷年回測（historyTest.ts）；還沒跑完或測不了就標「未驗證」。
 * 綜合判斷以本站評等為準（全站唯一的買賣結論，見操作說明「到底該看誰的建議」）；
 * 沒選 AI 策略時，只採計回測兩段都贏買進持有的策略。
 */

export interface StrategyTrack {
  level: TrackLevel;
  text: string;
}

const AI_TRACK_HORIZON = "20";


export function aiTrack(byCode: CodeHorizonStat[] | null | undefined): StrategyTrack {
  const s = byCode?.find((x) => x.code === "buy" && x.h === AI_TRACK_HORIZON);
  if (!s || s.n < SCOREBOARD_MIN_SAMPLES || s.avgExcess == null) return { level: "unknown", text: "本站評等的 20 日成績還在累積" };
  const up = s.upRate != null ? `，其中 ${s.upRate}% 的股票上漲` : "";
  return {
    level: s.avgExcess > 0 ? "strong" : "weak",
    text: `過去 ${s.n} 筆「建議買進」，20 個交易日後平均比加權指數${s.avgExcess >= 0 ? "多" : "少"} ${Math.abs(s.avgExcess)}%${up}`,
  };
}

function ruleSignature(
  mode: string,
  buy: { sigs: string[]; match: number },
  sell: { sigs: string[]; match: number },
  risk: number[],
): string {
  // 0＝全部符合，跟「至少 N 個」且 N＝條件數是同一件事
  const side = (x: { sigs: string[]; match: number }) => `${[...x.sigs].sort().join("&")}#${x.match === 0 ? x.sigs.length : x.match}`;
  return [mode, side(buy), side(sell), risk.join("/")].join("|");
}

const indicatorSig = (typeId: string, params: Record<string, unknown>) =>
  `${typeId}:${JSON.stringify(Object.entries(normalizeParams(typeId, params)).sort(([a], [b]) => a.localeCompare(b)))}`;

function templateSignature(t: StrategyTemplate): string {
  const sig = new Map(t.indicators.map((i) => [i.key, indicatorSig(i.typeId, i.params)]));
  const pick = (keys: string[]) => keys.map((k) => sig.get(k) ?? `?${k}`);
  return ruleSignature(t.mode, { sigs: pick(t.buy.keys), match: t.buy.match }, { sigs: pick(t.sell.keys), match: t.sell.match }, [t.stopLossPct, t.takeProfitPct, t.maxHoldDays]);
}

let templateBySig: Map<string, StrategyTemplate> | null = null;

/** 條件、參數、停損停利都跟某個範本相同才算（使用者改過條件，範本的回測就不能代表它） */
export function matchTemplate(cfg: StrategyConfig, indicators: UserIndicator[]): StrategyTemplate | null {
  if (cfg.mode !== "rules") return null;
  const byId = new Map(indicators.map((i) => [i.id, i]));
  const pick = (ids: string[]) => ids.map((id) => (byId.has(id) ? indicatorSig(byId.get(id)!.typeId, byId.get(id)!.params) : `?${id}`));
  templateBySig ??= new Map(STRATEGY_TEMPLATES.map((t) => [templateSignature(t), t]));
  return (
    templateBySig.get(
      ruleSignature(cfg.mode, { sigs: pick(cfg.buy.ids), match: cfg.buy.match }, { sigs: pick(cfg.sell.ids), match: cfg.sell.match }, [cfg.stopLossPct, cfg.takeProfitPct, cfg.maxHoldDays]),
    ) ?? null
  );
}

export function strategyTrack(cfg: StrategyConfig, indicators: UserIndicator[], history?: HistoryView | null): StrategyTrack {
  const t = matchTemplate(cfg, indicators);
  if (t?.evidence) return { level: t.evidence.good ? "strong" : "weak", text: `回測 ${t.evidence.text}` };
  if (history?.status === "verified") return { level: history.beatsBoth ? "strong" : "weak", text: history.text };
  if (history) return { level: "unknown", text: history.text };
  if (t) return { level: "unknown", text: "用到的指標沒有逐日歷史，無法回測；可用模擬倉累積成績" };
  return { level: "unknown", text: "未驗證：還沒跑歷年回測" };
}

/**
 * 同一檔股票各策略訊號不一致時的一句綜合判斷；全部一致（或只有一個策略）回 null。
 * 「觀察」跟「買進」算不一致：使用者看到的困惑就是一個說買、一個說觀察。
 */
export function signalVerdict(lines: AlertLine[]): string | null {
  if (new Set(lines.map((l) => l.current)).size < 2) return null;
  const others = (want: (l: AlertLine) => boolean) => lines.filter((l) => l.id !== AI_LINE_ID && want(l));
  const weak = others((l) => l.track?.level === "weak");
  const unverified = others((l) => l.track?.level === "unknown");
  // 未驗證的策略只列出、不算進「幾個策略同方向」（使用者：沒跑過歷年測試的不得列入推薦）
  const weakNote = `${weak.length ? `${weak.map(lineLabel).join("、")}的回測沒有每段期間都贏過買進持有，僅供參考。` : ""}${unverified.length ? `${unverified.map(lineLabel).join("、")}未驗證，不列入判斷。` : ""}`;
  const ai = lines.find((l) => l.id === AI_LINE_ID);
  if (ai?.current) {
    const verified = others((l) => l.track?.level !== "unknown");
    const agree = verified.filter((l) => l.current === ai.current).length;
    const support = agree > 0 ? `；另有 ${agree} 個策略同方向` : verified.length ? `；其他 ${verified.length} 個策略沒有同時出現這個訊號` : "";
    return `綜合：以本站評等為準，${ai.current === "buy" ? `買進（${ai.summary}）` : "先不要買"}${support}。${weakNote}`;
  }
  const strong = others((l) => l.track?.level === "strong" && l.current !== null);
  const directions = new Set(strong.map((l) => l.current));
  if (directions.size === 1) return `綜合：${strong.map(lineLabel).join("、")}歷史表現較好，目前是${strong[0].current === "buy" ? "買進" : "賣出"}訊號。${weakNote}`;
  return `綜合：沒有歷史表現較好的策略給出一致訊號，先觀察。${weakNote}`;
}
