---
name: verify-stockweb
description: 改到 StockWeb 的頁面或 API 後，要在本機開站實際驗證時使用：怎麼啟動、確認活著、每個功能怎麼走、怎麼清理，附功能與檔案對照。
---

# StockWeb 驗證（地圖更新日：2026-12-25）

挑功能：`git diff --name-only` 對照下表，只走命中的功能；命中 `src/lib/data/`、`src/lib/auth/`、共用元件、或 3 個以上功能就全走。驗不過就是程式的問題，不改這張表來掩蓋。

## ① 啟動（Git Bash，背景執行）
1. 備份假帳號庫：`cp .cache/auth-dev-store.json <scratchpad>/store.bak`。
2. 需要登入時，在啟動前往假帳號庫加測試帳號：複製 Account＝boss 那筆，改 UserId／Account／Name，PasswordHash＝`scrypt$<鹽 base64>$<scryptSync(密碼,鹽,32) base64>`，MustChangePassword 留空。
3. `AUTH_GAS_URL= AUTH_STORE= KV_REST_API_URL= KV_REST_API_TOKEN= npx next dev -p 3142`。四個變數一定要清空，不然會連到正式資料庫；PowerShell 設空字串沒有用，只能在 Git Bash。
4. 同一個工作目錄同時只能開一個 next dev，也不能跟 build 同時跑。先 `curl -s -m 3 localhost:3142` 確認沒人在用。

## ② 健康檢查
- `curl -s -o /dev/null -w '%{http_code}' localhost:3142/login` 回 200。
- `curl -s localhost:3142/api/strategy/sims` 未登入回 401。

## ③ 功能走法
登入：在頁面內 `fetch("/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({account,password})})`。畫面一律看 1280 與 375 兩種寬度，`document.documentElement.scrollWidth - innerWidth` 要是 0。

| 功能 | 網址 | 看到什麼才算對 | 相關檔案 |
|---|---|---|---|
| 首頁與儀表板 | `/` | 指數列有數字；資金流向結論；AI 模擬組合有內容或寫出原因，不是空白灰塊 | `src/app/page.tsx`、`src/lib/indicators/`、`src/lib/global/fundFlow.ts` |
| 個股頁 | `/stock/2330`、`/stock/6488`、`/stock/0050` | 有報價與評等；「為什麼這樣判斷」點開後結論跟評等相同、各面向有來源與日期 | `src/app/stock/`、`src/lib/ai/siteRating.ts`、`src/lib/ai/explain.ts`、`src/components/ExplainCard.tsx` |
| 全球市場與總經 | `/global` | 排行條圖、走勢疊圖；缺的項目寫出原因 | `src/app/global/`、`src/lib/global/`、`src/lib/data/taiexOfficial.ts` |
| 大盤條件 | `/api/market/fund-flow` | 加權收盤等於證交所最新收盤 | `src/lib/ai/actionPicks.ts`、`src/lib/ai/learning/regimeData.ts` |
| 策略庫與回測 | `/strategies`、`/strategies/backtest` | 新策略顯示計算中，之後有歷年結果；未跑的寫「未驗證」 | `src/app/strategies/`、`src/lib/strategy/historyTest.ts`、`src/lib/strategy/backtest.ts` |
| 提醒 | `/strategies/alerts` | 可建、停用、刪除規則；每個策略標示過去成績 | `src/lib/strategy/serverAlerts.ts`、`src/lib/strategy/strategyTrack.ts` |
| 模擬倉 | `/sim`、`/sim/{id}` | 建倉、手動下單後持股與現金改變；檢查紀錄有說明 | `src/app/sim/`、`src/lib/strategy/store.ts` |
| 連結帳號與比較 | `/account`、`/sim/accounts` | 對方同意前讀取 403；預設不能下單；解除後 403、資料還在 | `src/lib/auth/accountLinks.ts`、`src/lib/strategy/http.ts`、`src/lib/strategy/accountCompare.ts` |
| 事件行事曆 | `/calendar` | 有事件與日期 | `src/app/calendar/` |
| 說明與 API 目錄 | `/help`、`/help/api` | 新功能有章節；`npx tsx scripts/gen-docs.ts` 後 docs 沒有差異 | `src/lib/help/manual.ts`、`src/lib/agentApi/catalog.ts` |
| 管理頁 | `/admin` | 管理員看得到，一般帳號進不去 | `src/app/admin/` |

## ④ 證據
回報寫「看到什麼」：網址、狀態碼、實際數字與來源數字。截圖放 scratchpad 自己的子資料夾。

## ⑤ 清理
1. `netstat -ano | grep ":3142 .*LISTENING"` 取自己開的那個 PID → `taskkill //PID <pid> //T //F`。不整批結束 node。
2. 還原假帳號庫，並用 `md5sum` 核對跟備份相同。

## 正式站
只跑讀取。會寫入的功能、AI 問答一律在本機或測試帳號做，不碰使用者的真實帳號。證交所與櫃買會限流：循序、少量。
