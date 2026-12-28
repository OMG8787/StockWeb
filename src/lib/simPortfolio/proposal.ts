import { randomUUID } from "node:crypto";
import { taipeiDayKey } from "@/lib/pollingSchedule";
import {
  CONS_TUNABLE,
  CONSERVATIVE,
  ConsParamError,
  resolveConsParams,
  validateConsOverrides,
  type ConsParams,
  type ConsProfileId,
} from "./profiles";
import { emptyConsState } from "./rulesConservative";
import { newSimState } from "./rules";
import { readSimState, withSimLock, writeSimState } from "./store";
import type { SimNavPoint, SimProposal, SimProposalActor, SimProposalBacktest, SimProposalRecord, SimState } from "./types";

/**
 * Muse 提案影子組合（2026-12-28 使用者：「AI評估繼續做，但是要讓MUSE用API進入時可以優化，MUSE同時也會操作他自己的，
 * 然後一邊同時優化本系統AI，讓他學習哪個更好」；選「影子組合＋回測後採用」）。
 *
 * - Muse 用 API 送「保守派參數調整」（只能調 profiles.ts CONS_TUNABLE 列出的數字）→ 開一個 100 萬的影子組合，用保守派引擎照新參數並行跑。
 * - 開發端跑 scripts/backtest/simProposal.ts 回測「提案 vs 現行保守派」，結果寫回提案（backtest）。
 * - 回測與實盤（同期）都贏過現行保守派時，管理員可以按「採用」：保守派改用提案的參數（歷史不重來），影子組合結束、等下一份提案。
 *
 * 省資料庫指令：提案、歷史都放在影子組合自己的狀態（sim-portfolio:muse:v1:state），採用紀錄放在保守派狀態，不另開 key。
 */

/** 提案歷史、採用紀錄各留幾筆 */
export const SIM_PROPOSAL_HISTORY_KEEP = 10;
/** 提案理由最長字數 */
export const SIM_PROPOSAL_REASON_MAX = 2000;
/** 採用條件：回測最大回撤最多可以比現行差幾個百分點 */
export const SIM_ADOPT_MDD_TOLERANCE = 2;

/** 跑這個路線時實際用的參數（唯一來源；runConservative.ts、畫面規則說明都呼叫這個）。 */
export function consParamsOf(state: SimState | null | undefined, profile: ConsProfileId): ConsParams {
  return resolveConsParams(profile === "muse" ? state?.proposal?.params : state?.consParams);
}

/** 參數調整的差異：哪些 key 的值不一樣（顯示「提案改了什麼」用）。 */
export function paramDiff(from: Partial<ConsParams>, to: Partial<ConsParams>): Array<{ key: string; label: string; from: number; to: number }> {
  const a = resolveConsParams(from);
  const b = resolveConsParams(to);
  return (Object.keys(CONS_TUNABLE) as Array<keyof ConsParams>)
    .filter((k) => a[k] !== b[k])
    .map((k) => ({ key: k, label: CONS_TUNABLE[k]!.label, from: a[k] as number, to: b[k] as number }));
}

/** 淨值序列在某天（含）之後的報酬：起點＝那天之前最後一個淨值點（沒有就用初始資金）。 */
export function returnSince(nav: SimNavPoint[], initialCapital: number, startDay: string, nowNav?: number | null): number | null {
  const before = [...nav].reverse().find((p) => p.day < startDay);
  const base = before?.nav ?? (nav.some((p) => p.day >= startDay) || nowNav != null ? initialCapital : null);
  const last = nowNav ?? nav[nav.length - 1]?.nav ?? null;
  if (base == null || last == null || !(base > 0)) return null;
  return Math.round((last / base - 1) * 10000) / 100;
}

/** 影子組合是否已經實際跑過（有淨值點或成交） */
export function shadowStarted(state: SimState | null | undefined): boolean {
  return !!state && (state.nav.length > 0 || state.trades.length > 0);
}

function toRecord(state: SimState, cons: SimState | null, endReason: SimProposalRecord["endReason"], at: string): SimProposalRecord | null {
  const p = state.proposal;
  if (!p) return null;
  const started = shadowStarted(state);
  return {
    ...p,
    endedAt: at,
    endReason,
    startDay: started ? state.startDay : p.at.slice(0, 10),
    returnPct: started ? returnSince(state.nav, state.initialCapital, state.startDay) : null,
    consReturnPct: started && cons ? returnSince(cons.nav, cons.initialCapital, state.startDay) : null,
  };
}

const keep = <T>(xs: T[]): T[] => xs.slice(0, SIM_PROPOSAL_HISTORY_KEEP);

/**
 * 送出一份新提案（Muse 用 API 金鑰）。`params` 是相對「現行保守派」的調整（沒寫的沿用現行）；
 * 一個台北日期只能送一次（避免影子組合一直重來、累積不出實盤紀錄）。舊提案移進歷史、影子組合重新從 100 萬開始。
 */
export async function submitProposal(actor: SimProposalActor, body: { params?: unknown; reason?: unknown }, now = new Date()): Promise<SimProposal> {
  const sent = validateConsOverrides(body.params ?? {});
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reason) throw new ConsParamError("reason（提案理由）必填：寫你想改善什麼、依據是什麼（例如回測或實盤觀察）");
  if (reason.length > SIM_PROPOSAL_REASON_MAX) throw new ConsParamError(`reason 最多 ${SIM_PROPOSAL_REASON_MAX} 字，收到 ${reason.length} 字`);
  const cons = await readSimState("conservative");
  const baseParams = cons?.consParams ?? {};
  // 「相對現行」→ 存成「相對預設」的完整調整，跑的時候只要 resolveConsParams(params)
  const params = validateConsOverrides({ ...baseParams, ...sent });
  if (paramDiff(baseParams, params).length === 0) throw new ConsParamError("這份參數跟現行保守派完全一樣，沒有要比較的東西");
  return withSimLock("muse", async () => {
    const old = await readSimState("muse");
    const today = taipeiDayKey(now);
    // 一天一份：目前的提案、或今天已結束（被採用）的上一份，都算今天送過
    const last = old?.proposal ?? old?.proposalHistory?.[0];
    if (last && taipeiDayKey(new Date(last.at)) === today)
      throw new ConsParamError(`今天（${today}）已經送過提案 ${last.id}，一天只能送一份；明天再送，或先用 GET 看現在這份的結果`);
    const at = now.toISOString();
    const proposal: SimProposal = { id: "SP" + randomUUID().replace(/-/g, "").slice(0, 12), at, by: actor, params, reason, baseParams };
    const rec = old ? toRecord(old, cons, "replaced", at) : null;
    const state: SimState = {
      ...newSimState(now, { etf: null, index: null }),
      cons: emptyConsState(),
      proposal,
      proposalHistory: keep([...(rec ? [rec] : []), ...(old?.proposalHistory ?? [])]),
    };
    await writeSimState(state, "muse");
    return proposal;
  });
}

/** 回測結果寫回提案（開發端的回測腳本用服務金鑰呼叫）。proposalId 對不上（已被新提案取代）就拒絕。 */
export async function attachProposalBacktest(proposalId: string, input: unknown): Promise<SimProposalBacktest> {
  const bt = parseBacktest(input);
  return withSimLock("muse", async () => {
    const state = await readSimState("muse");
    if (!state?.proposal || state.proposal.id !== proposalId) throw new ConsParamError(`目前的提案不是 ${proposalId}（可能已被取代或採用）`);
    state.proposal.backtest = bt;
    await writeSimState(state, "muse");
    return bt;
  });
}

function parseBacktest(input: unknown): SimProposalBacktest {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const num = (v: unknown, k: string) => {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new ConsParamError(`backtest.periods[].${k} 必須是數字`);
    return Math.round(v * 100) / 100;
  };
  if (!Array.isArray(o.periods) || o.periods.length === 0 || o.periods.length > 6) throw new ConsParamError("backtest.periods 必須是 1～6 段");
  const periods = o.periods.map((x) => {
    const r = (x ?? {}) as Record<string, unknown>;
    return {
      label: String(r.label ?? "").slice(0, 60) || "（未命名區段）",
      proposalPct: num(r.proposalPct, "proposalPct"),
      currentPct: num(r.currentPct, "currentPct"),
      proposalMddPct: num(r.proposalMddPct, "proposalMddPct"),
      currentMddPct: num(r.currentMddPct, "currentMddPct"),
    };
  });
  return {
    at: new Date().toISOString(),
    periods,
    beatsCurrent: backtestBeats(periods),
    ...(typeof o.note === "string" && o.note.trim() ? { note: o.note.trim().slice(0, 1000) } : {}),
  };
}

/**
 * 回測「贏過現行」的判斷（唯一來源）：每一段報酬都不低於現行，且最大回撤（負數，越接近 0 越好）沒有比現行差超過 2 個百分點。
 */
export function backtestBeats(periods: SimProposalBacktest["periods"]): boolean {
  return periods.length > 0 && periods.every((p) => p.proposalPct >= p.currentPct && p.proposalMddPct >= p.currentMddPct - SIM_ADOPT_MDD_TOLERANCE);
}

export interface AdoptCheck {
  /** 回測贏過現行 */
  backtest: boolean | null;
  /** 同期實盤（影子組合起跑日以來）贏過保守派 */
  live: boolean | null;
  proposalReturnPct: number | null;
  consReturnPct: number | null;
  /** 可以直接採用（兩項都贏） */
  ok: boolean;
  why: string;
}

/** 採用條件檢查（畫面按鈕、API 共用）。 */
export function adoptCheck(muse: SimState | null, cons: SimState | null, liveNav?: { muse?: number | null; cons?: number | null }): AdoptCheck {
  const p = muse?.proposal;
  if (!p || !muse) return { backtest: null, live: null, proposalReturnPct: null, consReturnPct: null, ok: false, why: "目前沒有提案" };
  const started = shadowStarted(muse);
  const pr = started ? returnSince(muse.nav, muse.initialCapital, muse.startDay, liveNav?.muse) : null;
  const cr = started && cons ? returnSince(cons.nav, cons.initialCapital, muse.startDay, liveNav?.cons) : null;
  const backtest = p.backtest ? p.backtest.beatsCurrent : null;
  const live = pr != null && cr != null ? pr >= cr : null;
  const ok = backtest === true && live === true;
  const why = ok
    ? "回測與同期實盤都贏過現行保守派"
    : [
        backtest == null ? "還沒有回測結果" : backtest ? null : "回測沒有贏過現行保守派",
        live == null ? "影子組合還沒有實盤紀錄" : live ? null : `同期實盤 ${pr}% 落後保守派 ${cr}%`,
      ]
        .filter(Boolean)
        .join("；");
  return { backtest, live, proposalReturnPct: pr, consReturnPct: cr, ok, why };
}

/**
 * 管理員採用目前的提案：保守派改用提案參數（保守派的持股與歷史不動，下一個時點起照新參數），影子組合結束（移進歷史、等下一份提案）。
 * 沒有同時贏過回測與實盤時要 force=true（畫面會先跳確認）。
 */
export async function adoptProposal(adminName: string, opts: { proposalId: string; force?: boolean }, now = new Date()): Promise<{ params: Partial<ConsParams>; check: AdoptCheck }> {
  return withSimLock("muse", async () => {
    const muse = await readSimState("muse");
    if (!muse?.proposal) throw new ConsParamError("目前沒有提案可以採用");
    if (muse.proposal.id !== opts.proposalId) throw new ConsParamError(`目前的提案是 ${muse.proposal.id}，不是 ${opts.proposalId}（畫面可能是舊的，請重新整理）`);
    const at = now.toISOString();
    const result = await withSimLock("conservative", async () => {
      const cons = await readSimState("conservative");
      if (!cons) throw new ConsParamError("保守派還沒有建倉，無法採用");
      const check = adoptCheck(muse, cons);
      if (!check.ok && !opts.force) throw new ConsParamError(`還不能直接採用：${check.why}。確定要採用請加 force`);
      const prevParams = cons.consParams ?? {};
      cons.consParams = muse.proposal!.params;
      cons.adoptions = keep([{ at, by: adminName, proposalId: muse.proposal!.id, params: muse.proposal!.params, prevParams }, ...(cons.adoptions ?? [])]);
      await writeSimState(cons, "conservative");
      return { cons, check };
    });
    const rec = toRecord(muse, result.cons, "adopted", at);
    const next: SimState = {
      ...newSimState(now, { etf: null, index: null }),
      proposalHistory: keep([...(rec ? [rec] : []), ...(muse.proposalHistory ?? [])]),
    };
    await writeSimState(next, "muse");
    return { params: muse.proposal.params, check: result.check };
  });
}

/** 參數清單（API 說明與畫面用）：預設值、現行保守派、目前提案。 */
export function tunableTable(cons: SimState | null, muse: SimState | null) {
  const cur = resolveConsParams(cons?.consParams);
  const prop = muse?.proposal ? resolveConsParams(muse.proposal.params) : null;
  return (Object.keys(CONS_TUNABLE) as Array<keyof ConsParams>).map((k) => ({
    key: k,
    ...CONS_TUNABLE[k]!,
    default: CONSERVATIVE[k] as number,
    current: cur[k] as number,
    ...(prop ? { proposal: prop[k] as number } : {}),
  }));
}
