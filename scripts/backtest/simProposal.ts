/**
 * Muse 提案回測：把目前提案的參數跟「現行保守派」各跑一次組合帳本（simRules.ts 的 ALL 引擎，同一份評等與資料），
 * 比較樣本內、近期、樣本外三段的報酬與最大回撤，加上 --post 寫回正式站（PATCH /api/sim-portfolio/proposal action=backtest）。
 *
 *   npx tsx scripts/backtest/simProposal.ts            # 讀正式站目前的提案，只印結果
 *   npx tsx scripts/backtest/simProposal.ts --post     # 印結果並寫回提案（check-feedback.py 列出「提案還沒回測」時跑）
 *   npx tsx scripts/backtest/simProposal.ts --params '{"atrMultiple":2.5}' [--base '{}']   # 離線試算任意參數
 *
 * 歷史資料只用本機快取（BACKTEST_WIDE_CACHE，見 wideConfig.ts），不進資料庫。回測簡化處見 simRules.ts 檔頭與
 * docs/backtest/2026-12-sim-rules-diff.md（ALL 是保守派的近似，不是逐行相同：成交在隔日開盤、停損在收盤檢查）。
 */
import { resolveConsParams, validateConsOverrides, type ConsParams } from "@/lib/simPortfolio/profiles";
import { backtestBeats } from "@/lib/simPortfolio/proposal";
import { OOS } from "./regimeConfig";
import { IS_EXT, RECENT_FROM } from "./recQuality";
import { loadSimPeriod, simulate, variantFromParams } from "./simRules";
import { siteAuthHeaders } from "../siteAuth";

const SITE = process.env.SITE_URL ?? "https://stock-web-rho.vercel.app";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

interface ProposalResp {
  proposal: { id: string; params: Partial<ConsParams>; baseParams: Partial<ConsParams>; backtest?: unknown } | null;
}

async function main() {
  const post = process.argv.includes("--post");
  let id: string | null = null;
  let prop: Partial<ConsParams>;
  let base: Partial<ConsParams>;
  if (arg("--params")) {
    prop = validateConsOverrides(JSON.parse(arg("--params")!));
    base = validateConsOverrides(JSON.parse(arg("--base") ?? "{}"));
  } else {
    const res = await fetch(`${SITE}/api/sim-portfolio/proposal`, { headers: siteAuthHeaders() });
    if (!res.ok) throw new Error(`讀提案失敗：HTTP ${res.status}`);
    const j = (await res.json()) as ProposalResp;
    if (!j.proposal) {
      console.log("目前沒有提案。");
      return;
    }
    id = j.proposal.id;
    prop = j.proposal.params;
    base = j.proposal.baseParams;
    console.error(`提案 ${id}：${JSON.stringify(prop)}（現行 ${JSON.stringify(base)}）${j.proposal.backtest ? "；已經有回測結果，會覆蓋" : ""}`);
  }
  const vProp = variantFromParams("提案", resolveConsParams(prop));
  const vCur = variantFromParams("現行保守派", resolveConsParams(base));
  const periods: Array<{ label: string; proposalPct: number; currentPct: number; proposalMddPct: number; currentMddPct: number }> = [];
  const splits: Array<[typeof IS_EXT, string, string, string]> = [
    [IS_EXT, "樣本內 2024-10～2026-08", "2024-10-01", "2026-08-31"],
    [IS_EXT, `近期 ${RECENT_FROM.slice(0, 7)}～`, RECENT_FROM, "2026-12-18"],
    [OOS, "樣本外 2022-01～2024-09", "2022-01-01", "2024-09-30"],
  ];
  const data = new Map<typeof IS_EXT, ReturnType<typeof loadSimPeriod>>();
  for (const [cfg, label, from, to] of splits) {
    if (!data.has(cfg)) data.set(cfg, loadSimPeriod(cfg));
    const d = data.get(cfg)!;
    const a = simulate(d, vProp, from, to);
    const b = simulate(d, vCur, from, to);
    periods.push({ label, proposalPct: r2(a.total), currentPct: r2(b.total), proposalMddPct: r2(a.mdd), currentMddPct: r2(b.mdd) });
  }
  console.log("| 區段 | 提案報酬% | 現行報酬% | 提案最大回撤% | 現行最大回撤% |");
  console.log("|---|---:|---:|---:|---:|");
  for (const p of periods) console.log(`| ${p.label} | ${p.proposalPct} | ${p.currentPct} | ${p.proposalMddPct} | ${p.currentMddPct} |`);
  const beats = backtestBeats(periods);
  console.log(`\n回測${beats ? "贏過" : "沒有贏過"}現行保守派（每段報酬不輸、最大回撤最多差 2 個百分點）。`);
  if (post) {
    if (!id) throw new Error("--post 只能用在正式站的提案（不要同時帶 --params）");
    const note = "回測：scripts/backtest/simRules.ts 的保守派近似（ALL 引擎），t 日收盤決策、t+1 開盤成交；樣本內約 200 檔、樣本外約 190 檔。";
    const res = await fetch(`${SITE}/api/sim-portfolio/proposal`, {
      method: "PATCH",
      headers: { ...siteAuthHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ action: "backtest", proposalId: id, backtest: { periods, note } }),
    });
    console.log(`寫回提案：HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
}

const r2 = (x: number) => Math.round(x * 100) / 100;

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
