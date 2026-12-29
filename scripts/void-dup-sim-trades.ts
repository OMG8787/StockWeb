/**
 * 模擬倉（策略庫）交易紀錄的併發重複筆標記作廢（FBceffd94，2026-12-29）。不刪資料：在 SimTrades 該列加 Void="dup:<保留的那筆 ID>…"，
 * 績效、勝率、交易列表統計自動排除（store.ts listSimHistories），之後要還原把 Void 清空即可（--restore <ID,...>）。
 * 持股與現金不動：重複的那筆當時只記了帳、沒有再扣款（12/29 實查 positions／cash 只扣一次），所以作廢後帳本與持股現金才對得上。
 *
 * 判定規則（src/lib/strategy/simTradeDedup.ts）：同模擬倉、同代號、同方向、同股數、同價，寫入時間相隔不到 2 分鐘。
 *
 * 用法（專案根目錄；.env.local 要有 TURSO_DATABASE_URL／TURSO_AUTH_TOKEN）：
 *   npx tsx --env-file=.env.local scripts/void-dup-sim-trades.ts                 # 預設 dry-run：只讀，列出會標的筆數與 ID
 *   npx tsx --env-file=.env.local scripts/void-dup-sim-trades.ts --sim SMxxxx    # 只看某個模擬倉
 *   npx tsx --env-file=.env.local scripts/void-dup-sim-trades.ts --apply         # 真的寫入 Void（只改這些列的 Void 欄）
 *   npx tsx --env-file=.env.local scripts/void-dup-sim-trades.ts --restore TRa,TRb --apply   # 還原（清空 Void）
 * 不 import kv.ts／auth/store.ts（不會連帶啟動其他快取或寫入），直接用 TursoKv 讀寫 tbl:v1:SimTrades 這個 hash。
 */
import { createClient } from "@libsql/client";
import { TursoKv } from "../src/lib/data/tursoKv";
import { findDuplicateSimTrades } from "../src/lib/strategy/simTradeDedup";

const argv = process.argv.slice(2);
const APPLY = argv.includes("--apply");
const argOf = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const SIM = argOf("--sim");
const RESTORE = argOf("--restore");
const HASH = "tbl:v1:SimTrades";

async function main() {
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error("缺 TURSO_DATABASE_URL（用 --env-file=.env.local，或測試時給 file: 網址）");
  const kv = new TursoKv(async () => createClient({ url, ...(process.env.TURSO_AUTH_TOKEN ? { authToken: process.env.TURSO_AUTH_TOKEN } : {}) }));
  const raw = ((await kv.hgetall(HASH)) ?? {}) as Record<string, unknown>;
  const rows = Object.values(raw).map((v) => (typeof v === "string" ? JSON.parse(v) : v) as Record<string, string>);
  console.log(`SimTrades 共 ${rows.length} 筆${APPLY ? "（--apply：會寫入）" : "（dry-run：只讀）"}`);

  if (RESTORE) {
    const ids = RESTORE.split(",").map((s) => s.trim()).filter(Boolean);
    for (const id of ids) console.log(`還原 ${id}：目前 Void=${JSON.stringify(rows.find((r) => r.ID === id)?.Void ?? null)}`);
    if (APPLY) await writeVoid(kv, raw, ids, "");
    return;
  }
  const dups = findDuplicateSimTrades(SIM ? rows.filter((r) => r.SimId === SIM) : rows);
  console.log(`找到重複 ${dups.length} 筆：`);
  for (const d of dups) console.log(`  ${d.simId} ${d.id} ${d.side} ${d.symbol} ${d.shares} 股 @${d.price} ${d.at}（保留 ${d.keepId} ${d.keepAt}）`);
  if (!APPLY) {
    console.log("dry-run 結束，沒有寫入。確認後加 --apply。");
    return;
  }
  for (const d of dups) await writeVoid(kv, raw, [d.id], d.reason);
  console.log(`已標記作廢 ${dups.length} 筆`);
}

async function writeVoid(kv: TursoKv, raw: Record<string, unknown>, ids: string[], reason: string) {
  for (const id of ids) {
    const cur = raw[id];
    if (cur == null) {
      console.log(`  ${id} 不存在，略過`);
      continue;
    }
    const row = (typeof cur === "string" ? JSON.parse(cur) : cur) as Record<string, string>;
    await kv.hset(HASH, { [id]: { ...row, Void: reason } });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
