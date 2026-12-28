# Turso 設定、搬移、切換與回退（2026-12-28）

背景：Upstash Redis 免費方案每月 50 萬指令已用完（2026-12-28 13:39 起回 `ERR max requests limit exceeded`），超量只會被擋、不收費、每月重置（[Upstash FAQ](https://upstash.com/docs/redis/help/faq)）。使用者同意永久資料改放 Turso（libSQL；免費方案不需信用卡，超量會鎖資料庫、不收費：[Turso 價格](https://turso.tech/pricing)）。本站不升級任何付費方案。

## 程式怎麼選後端

`src/lib/data/kv.ts`：

1. 有 `TURSO_DATABASE_URL`＋`TURSO_AUTH_TOKEN` → Turso（優先於 Upstash）。
   - 永久資料、鎖、計數寫 Turso；快取（`cache.ts` 的通用快取與 `kvRouting.ts` 的 `CACHE_ONLY_PREFIXES`）走 Vercel Runtime Cache，不消耗 Turso 額度。
   - `AUTH_STORE=redis` 時，帳號資料庫（`tbl:v1:*`）也在 Turso。
2. 沒設 Turso → 跟以前一樣（Upstash → Runtime Cache → 本機記憶體）。

套件：`@libsql/client`（Turso 官方 TypeScript SDK，MIT 開源；Next.js 已把它列為伺服器外部套件）。遠端用純 HTTP 版 `@libsql/client/http`（不需原生模組），本機測試用 `file:` 網址。

## 要在 Vercel 設的環境變數

| 變數 | 值 | 必要 |
|---|---|---|
| `TURSO_DATABASE_URL` | `libsql://<資料庫名>-<帳號>.turso.io`（Turso 主控台的資料庫頁） | 是 |
| `TURSO_AUTH_TOKEN` | 資料庫的讀寫權杖（不要貼到聊天、不要 commit） | 是 |
| `TURSO_UPSTASH_FALLBACK` | `1`＝Turso 讀不到的鍵回頭從 Upstash 複製（過渡期用） | 否，預設關 |

`AUTH_STORE=redis` 維持不變。Upstash 的 `KV_REST_API_*` 可以先留著（回退用；搬移工具也要用），Turso 有設時程式不會用它（除非開了 `TURSO_UPSTASH_FALLBACK`）。

## 切換順序（一定照這個順序）

> **Vercel 一加上 `TURSO_*` 並重新部署，正式站就改讀 Turso。** Turso 還是空的就切換，等於所有紀錄、帳號、模擬組合看起來都不見了（Upstash 的資料還在，只是沒人讀）。所以**先搬移＋比對，最後才設變數**。

1. 本機 `.env.local` 放好 Upstash 與 Turso 的連線設定（`.env*` 已在 .gitignore）。
2. 預演（只 SCAN，約每 500 個鍵 1 個 Upstash 指令，不碰 Turso）：
   `npx tsx --env-file=.env.local scripts/migrate-redis-to-turso.ts --dry-run`
   - 2026-12-28 實測：第一個 SCAN 就回 `ERR max requests limit exceeded. Limit: 500000, Usage: 500000`，工具立即停止。**Upstash 本月額度重置前讀不到任何資料，搬移只能等重置後做**（重置日看 Upstash 主控台的用量頁）。
3. 搬移（Turso 已有的鍵不覆蓋，可重跑、冪等；中斷會從上次的 SCAN 位置續跑，進度在 `.cache/migrate-redis-to-turso.json`）：
   `npx tsx --env-file=.env.local scripts/migrate-redis-to-turso.ts`
   - 每個鍵約 2 個 Upstash 指令（PTTL＋讀取），最後的逐鍵比對再約 2 個；dry-run 會印出預估數字，先確認不會再把當月額度用完。
   - 遇到超量：退避 30／60／120 秒各試一次，仍失敗就存好進度、結束（exit 2）。
4. 看最後一行「比對 N 個鍵：Turso 缺少 0、內容不同 0」。差異數不是 0 就先別切，查列出的鍵。
5. Vercel → Settings → Environment Variables 加 `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN`（Production），重新部署。
6. 部署後檢查：登入、/admin 使用者回饋、AI 模擬組合（積極／保守）、預測帳本、布告欄都看得到舊資料；新寫入（例如送一則測試回報）在 Turso 主控台的 `kv` 表查得到。

切換後不要再用 `--force` 重搬（會用 Upstash 的舊資料蓋掉 Turso 的新資料）；不加 `--force` 重跑只會補 Turso 還沒有的鍵。

## 過渡期回讀（`TURSO_UPSTASH_FALLBACK=1`）值不值得

- 做法：Turso 讀不到某個永久鍵（單一指令的 get／hget／hmget／hgetall／lrange／smembers）時，從 Upstash 整個鍵複製過來再讀一次（`redisToTurso.ts` 的 `makeUpstashFallback`；只在 Turso 還沒有時寫入）。每台伺服器同一鍵只查一次，Upstash 出錯就暫停 10 分鐘。pipeline 不走回讀。
- 評估：**預設關、不建議當主要搬移方式**。①Upstash 超量期間它也讀不到；②先被寫入的鍵（例如 hset 一個欄位）會讓整個鍵不再回讀，可能缺舊欄位；③每個 miss 都消耗 Upstash 指令。它只適合「已經跑過完整搬移、切換後短期內補漏網之魚」。

## 回退

- 拿掉 Vercel 的 `TURSO_DATABASE_URL`／`TURSO_AUTH_TOKEN` 並重新部署 → 回到 Upstash（Upstash 超量時仍是 503）。切換後在 Turso 新寫入的資料不會自動回到 Upstash。

## 額度估算與注意事項

- 一鍵一列：hash 整包存一列（JSON），`hgetall` 只讀 1 列；hash 欄位增改用 SQLite JSON 函式在同一條 SQL 內完成（原子）。
- 往返：單一指令 1 次 HTTP；pipeline 整批 1 次；hset／hdel／sadd 是 1 次 write 交易。
- 到期：讀取時過濾，每台伺服器每 200 次寫入順便刪最多 500 筆到期列。
- 快取層（Runtime Cache）可能被淘汰：`cache.ts` 的 AI 時點結果（今日建議／快報的 AI 解說層）被淘汰時會在下一個時點重寫，最壞多用一次免費 AI 額度。要改成永久保存，把那類 key 從 `cache.ts` 改用 `redis` 直接存（見 `kvRouting.ts` 說明）。
