# AI 排序改動的跨模型評測（2026-12-22）

## 狀態：延後執行（本機沒有 AI 金鑰）

- 本機 `.env.local` 只有 AUTH／KV／SERVICE 等設定，沒有 `GEMINI_API_KEY`／`NVIDIA_API_KEY`／`GROQ_API_KEY`；claude-dev-system 的 `local.json` 也沒有金鑰。`scripts/eval/run.ts` 只從 `.env.local` 讀金鑰，所以改前、改後兩次評測都沒辦法在本機跑。
- 等使用者把金鑰補進 `.env.local`（或 `GEMINI_API_KEYS=k1,k2` 多把）後照下面步驟補跑。

## 為什麼這次改動對評測分數的影響應該是 0（推論，待實測確認）

- 評測用 `forceProvider` 強制單一家回答（`provider.ts`），**不經過 AI 排序**；改動後 forceProvider 路徑只多了「同一家多把金鑰依序」，模型、提示詞、參考資料、後處理都沒變。
- 正式流程：沒有自訂順序、統計樣本不足（每家近 7 天 < 30 次呼叫）時，順序與改動前逐項相同（`src/__tests__/aiOrder.test.ts`「沒有統計＝原本固定順序逐項相同」「每家一把金鑰時展開＝原本順序」）。
- 唯一會改變回答來源的情況：①管理員在 /admin「🤖 AI 排序」自訂順序；②累積足夠統計後自動排序把某家往前排。這兩種都要用評測確認新的第一順位規則通過率不低於 Gemini。

## 補跑步驟

```bash
# 1. 改前基準（用改動前的 commit 43d7fa7，開一個 worktree 跑，避免動到共用目錄）
git worktree add ../StockWeb-eval-before 43d7fa7
cd ../StockWeb-eval-before && cp ../StockWeb/.env.local . && npm ci
npx tsx scripts/eval/run.ts --exclude-tag open --no-aux-ai --out 2026-12-ai-order-before

# 2. 改後（目前分支）
cd ../StockWeb
npx tsx scripts/eval/run.ts --exclude-tag open --no-aux-ai --out 2026-12-ai-order-after

# 3. 比較（run.ts --compare 讀兩份完整原始 .json，輸出 docs/eval/<out>.md）
cp ../StockWeb-eval-before/docs/eval/2026-12-ai-order-before.json docs/eval/
npx tsx scripts/eval/run.ts --compare docs/eval/2026-12-ai-order-before.json docs/eval/2026-12-ai-order-after.json --out 2026-12-ai-order-compare
```

- 題數節制：只跑既有整套（不含開放題），模型組 gemini／nvidia／groq；題目間隔維持 run.ts 預設（≥6 秒，429 退避 30／65 秒）。如要更省，`--only` 挑 10 題。
- 兩次要在同一個時段（盤中或收盤後）跑；`--no-aux-ai` 前後一致。
- 通過標準：各模型各規則通過率不可下降（照 docs/eval/2026-10-06-method.md）。結果寫進 `docs/eval/2026-12-ai-order-compare.md`。

## 自訂或自動排序改變第一順位之前

- 先看 /admin「🤖 AI 排序」下方「近 7 天實測表現」：成功率、平均延遲、回答後檢查通過率。
- 新的第一順位要在評測裡規則通過率 ≥ Gemini 才採用；否則維持自動排序（樣本不足時就是原順序）。
