# 系統架構總覽（2026-12-24 盤點）

給接手的人先看的一頁。AI 評等與問答的詳細資料流在 [architecture/ai-pipeline.md](architecture/ai-pipeline.md)，檔案清單在 [PROJECT-INVENTORY.md](PROJECT-INVENTORY.md)，已知問題在 [PROJECT-ISSUES.md](PROJECT-ISSUES.md)。

## 入口

| 入口 | 位置 | 做什麼 |
|---|---|---|
| 網頁 | `src/app/**/page.tsx` | 各頁面；需要的權限由 `lib/auth/permissions.ts` 的 `routeAccess()` 決定 |
| API | `src/app/api/**/route.ts` | 薄薄一層：驗參數、呼叫 `src/lib`、回 JSON |
| 守門 | `src/proxy.ts` | 每個請求先過：登入憑證、`swk_` 金鑰（換成該帳號身分）、服務金鑰（只能讀）、跨網域標頭 |
| 排程 | `vercel.json`（每日快報、16:40 模擬倉）＋外部排程每 5 分鐘打 `/api/cron/warm-cache` | 預熱快取，並順帶跑學習、AI 模擬組合、智能清單、模擬倉盤中檢查 |
| 腳本 | `scripts/` | 回饋檢查、評等紀錄檢查、回測、跨模型評測、產生文件 |

## 模組與職責

| 模組 | 職責 | 不該做的事 |
|---|---|---|
| `lib/data` | 抓證交所、櫃買、期交所、Yahoo、FRED 等資料並快取；對外入口是 `index.ts` | 不含評等或 AI 邏輯 |
| `lib/ai` | 本站評等（`siteRating.ts` 純計算、`stockRating.ts` 抓資料）、今日建議、快報、問答、學習 | 不自己打報價來源 |
| `lib/strategy` | 參考指標、策略引擎、回測、模擬倉、智能清單、即時提醒 | 評等只能呼叫 `getStockRating` |
| `lib/simPortfolio` | AI 模擬組合（全站共用一個） | |
| `lib/indicators`、`lib/market`、`lib/valuation` | 儀表、類股熱力圖／RRG、估值河流的計算 | |
| `lib/auth` | 帳號、權限、金鑰、通用表格讀寫（`store.ts`） | |
| `lib/agentApi` | API 目錄與更新紀錄（說明頁、文件都由它產生） | |
| `components`、`app` | 畫面 | 不重算結論 |

## 資料從哪來到哪去

```mermaid
flowchart LR
  U[證交所／櫃買／期交所／Yahoo／FRED] --> D[lib/data]
  D <--> C[cache.ts 記憶體＋Redis]
  D --> R[評等與今日建議]
  D --> S[策略、模擬倉、提醒]
  R --> S
  R --> L[評等紀錄與學習]
  L --> R
  R --> P[頁面與 API]
  S --> P
  D --> P
  A[(帳號資料庫 auth/store.ts)] <--> S
  A <--> P
```

- **快取**：`cache.ts` 的 `cached()` 是唯一入口，先查記憶體再查 Redis；過期時多數先回舊值、背景重抓（`swrPolicy.ts`）。殘缺結果用 `degradedCache.ts` 只存幾秒。
- **帳號資料庫**：`AUTH_STORE=redis` 用 Upstash Redis；沒設則用 Google 試算表（`gas/Code.gs`）；都沒有時用本機檔案 `.cache/auth-dev-store.json`。
- **AI 供應商**：Gemini、NVIDIA、Groq 依序備援；付費的 Claude API 要 `ALLOW_PAID_AI=true` 才會用。

## 錯誤怎麼傳

- 資料層：抓不到就丟錯或回 null，不編數字；畫面顯示「資料暫缺」。
- 批次工作（預熱、模擬倉、篩選）：單項失敗不影響其他項，原因寫進結果。
- **要小心**：`getMarketQuoteMap()` 部分失敗時會回筆數不足的表而不丟錯，呼叫端要自己檢查（見問題清單 P1）。

## 依賴現況

- 被引用最多：`lib/data/types.ts`（94）、`lib/data/index.ts`（84）、`lib/pollingSchedule.ts`（65）、`lib/ai/siteRating.ts`（55）、`lib/data/cache.ts`（51）。改這些檔前先列影響範圍。
- 執行期循環只有 1 組（`auth/store.ts`、`data/kv.ts`、`data/durableKv.ts`）；`src/__tests__/runtimeCycles.test.ts` 會擋新增的循環。
