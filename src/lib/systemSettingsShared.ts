/**
 * 系統開關的型別、預設值與畫面文字（前端可 import；讀寫在 systemSettings.ts，那邊會連 Redis，前端不能 import）。
 */

export interface SystemSettings {
  /** AI 代理 API：關閉時所有 swk_ 金鑰都回 403（金鑰本身保留，打開後恢復） */
  apiKeysEnabled: boolean;
  /** Muse 回報 → 自動叫 Claude 修改並發布（GitHub Actions）；關閉時不觸發、每日巡檢也跳過 */
  autoFixEnabled: boolean;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  apiKeysEnabled: true,
  // 預設關：要等管理員確認自動修改流程設定好才打開
  autoFixEnabled: false,
  updatedAt: "",
  updatedBy: "",
};

export const SYSTEM_SETTING_LABELS: Record<"apiKeysEnabled" | "autoFixEnabled", { label: string; detail: string }> = {
  apiKeysEnabled: {
    label: "AI 代理 API（API 金鑰登入）",
    detail: "關閉後 Muse 等 AI 代理、排程程式用金鑰呼叫一律被擋（金鑰保留，打開後恢復）。網站本身的登入不受影響。",
  },
  autoFixEnabled: {
    label: "自動修改發布（Muse 回報 → Claude 自動修改並推上 git）",
    detail: "打開後，AI 代理回報問題時會自動啟動 Claude 修改程式、測試通過才發布，另每天巡檢一次。會用到 Claude 訂閱額度。",
  },
};
