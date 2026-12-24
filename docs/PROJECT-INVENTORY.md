# 專案盤點（project-scan.py 產生，2026-12-25T00:40:19）

原始碼 609、測試 145、腳本 52、設定 29、文件 64、資源 7、其他 6；語言：.ts 584, .tsx 168, .mjs 2；依賴邊 2793。

## 入口與啟動方式
- npm run dev: next dev
- npm run build: next build
- npm run start: next start
- npm run lint: eslint
- npm run test: vitest run
- src/app/layout.tsx
- src/app/page.tsx
- scripts/board.py（有 __main__ 守衛）
- scripts/measure-latency.py（有 __main__ 守衛）

## 最大的檔（行數）
- src/lib/data/universe.ts：893 行
- src/lib/data/tpex.ts：889 行
- src/lib/data/twse.ts：882 行
- src/components/WatchlistTable.tsx：882 行
- src/lib/ai/ask.ts：873 行
- src/lib/strategy/indicatorCatalog.ts：857 行
- src/components/StockChart.tsx：759 行
- src/lib/auth/accounts.ts：712 行
- src/lib/simPortfolio/rules.ts：685 行
- src/lib/data/cache.ts：662 行

## 循環依賴
- 4 個檔：src/lib/auth/redisStore.ts, src/lib/auth/store.ts, src/lib/data/durableKv.ts, src/lib/data/kv.ts
- 5 個檔：src/lib/data/emerging.ts, src/lib/data/tpex.ts, src/lib/data/twse.ts, src/lib/data/universe.ts, src/lib/data/us.ts
- 2 個檔：src/lib/ai/ratingStability.ts, src/lib/ai/siteRating.ts
- 3 個檔：src/lib/ai/ratingConfirmStore.ts, src/lib/ai/ratingLog.ts, src/lib/ai/stockRating.ts
- 3 個檔：src/lib/simPortfolio/archive.ts, src/lib/simPortfolio/rules.ts, src/lib/simPortfolio/types.ts
- 3 個檔：src/lib/strategy/runner.ts, src/lib/strategy/screen.ts, src/lib/strategy/smartList.ts
- 2 個檔：src/components/SoldTable.tsx, src/components/WatchlistTable.tsx

## 被引用最多的模組（改到要走 cds-blast-radius）
- src/lib/data/types.ts：被 96 個檔引用
- src/lib/data/index.ts：被 86 個檔引用
- src/lib/pollingSchedule.ts：被 68 個檔引用
- src/lib/data/cache.ts：被 58 個檔引用
- src/lib/ai/siteRating.ts：被 56 個檔引用
- src/lib/data/kv.ts：被 42 個檔引用
- src/lib/auth/permissions.ts：被 39 個檔引用
- src/lib/auth/accounts.ts：被 35 個檔引用
- src/lib/strategy/store.ts：被 32 個檔引用
- src/lib/format.ts：被 32 個檔引用

## 問題清單（門檻：單檔 > 800 行、循環依賴、≥10 個原始碼檔卻沒有測試）
- big-file：src/lib/data/universe.ts — 893 行 > 800
- big-file：src/lib/data/tpex.ts — 889 行 > 800
- big-file：src/lib/data/twse.ts — 882 行 > 800
- big-file：src/components/WatchlistTable.tsx — 882 行 > 800
- big-file：src/lib/ai/ask.ts — 873 行 > 800
- big-file：src/lib/strategy/indicatorCatalog.ts — 857 行 > 800
- cycle：src/lib/auth/redisStore.ts, src/lib/auth/store.ts, src/lib/data/durableKv.ts, src/lib/data/kv.ts — 4 個檔互相依賴
- cycle：src/lib/data/emerging.ts, src/lib/data/tpex.ts, src/lib/data/twse.ts, src/lib/data/universe.ts, src/lib/data/us.ts — 5 個檔互相依賴
- cycle：src/lib/ai/ratingStability.ts, src/lib/ai/siteRating.ts — 2 個檔互相依賴
- cycle：src/lib/ai/ratingConfirmStore.ts, src/lib/ai/ratingLog.ts, src/lib/ai/stockRating.ts — 3 個檔互相依賴
- cycle：src/lib/simPortfolio/archive.ts, src/lib/simPortfolio/rules.ts, src/lib/simPortfolio/types.ts — 3 個檔互相依賴
- cycle：src/lib/strategy/runner.ts, src/lib/strategy/screen.ts, src/lib/strategy/smartList.ts — 3 個檔互相依賴
- cycle：src/components/SoldTable.tsx, src/components/WatchlistTable.tsx — 2 個檔互相依賴

## 已知例外（.claude/dispatch-config.json projectAutomation.bigFileExceptions，不算問題）
- 無

## 無法讀取的檔
- 無

## 設定檔
- .env.example
- .github/workflows/archive.yml
- .github/workflows/auto-fix.yml
- .github/workflows/version-log.yml
- .github/workflows/warm-cache.yml
- .gitignore
- package-lock.json
- package.json
- src/__tests__/fixtures/events/tpex_disposal.json
- src/__tests__/fixtures/events/tpex_exright.json
- src/__tests__/fixtures/events/tpex_intraday_stat.json
- src/__tests__/fixtures/events/tpex_sbl.json
- src/__tests__/fixtures/events/tpex_warning.json
- src/__tests__/fixtures/events/twse_notice.json
- src/__tests__/fixtures/events/twse_punish.json
- src/__tests__/fixtures/events/twse_twt48u.json
- src/__tests__/fixtures/events/twse_twt93u.json
- src/__tests__/fixtures/events/twse_twtb4u.json
- src/__tests__/fixtures/market/mi_index_ind_20261223.json
- src/__tests__/fixtures/market/t86_20261223.trim.json
- src/__tests__/fixtures/market/tpex_insti_20261223.trim.json
- src/__tests__/fixtures/news/cnyes-category.json
- src/__tests__/fixtures/news/cnyes-symbol-2330.json
- src/lib/data/__fixtures__/all_etf.sample.json
- src/lib/data/__fixtures__/finmind_per.sample.json
- src/lib/data/__fixtures__/tpex_pe.sample.json
- src/lib/data/__fixtures__/twse_bwibbu.sample.json
- tsconfig.json
- vercel.json

每個檔的雜湊在 `.claude/project-scan.json`；`python project-scan.py <root> --check` 列出自上次盤點後改過的檔。
