/**
 * 手動補抓投信基金月前十大（SITCA）到快取：`npx tsx --env-file=.env.local scripts/fill-trust-holdings.ts [YYYYMM...]`
 * 不給月份＝最新兩個月（本月＋上月，比較增減要用）。正式站 API 只讀快取、缺的才背景補抓，
 * Vercel 上抓 AA1（約 1.3MB）偶爾逾時時，可以用這支從本機補。
 */
import { getTrustHoldingFunds, getTrustHoldingMonths } from "../src/lib/data/trustHoldings";

async function main() {
  const months = process.argv.slice(2).length ? process.argv.slice(2) : (await getTrustHoldingMonths()).slice(0, 2);
  for (const ym of months) {
    const r = await getTrustHoldingFunds(ym, "now");
    console.log(`${ym}：${r.funds.length} 檔基金，${r.complete ? "完整" : `缺 ${r.missing.join("、")}`}`);
  }
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
