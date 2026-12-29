import { redis } from "@/lib/data/kv";

/**
 * 小奧寫進每日布告欄的自訂段落（FBab8f87，2026-12-29）：董峻宏指示小奧每天 08:30、20:30 更新「小奧最新名單」，
 * LINE 端只抓 GET /api/agent/daily-board 一支就有系統清單＋小奧段落。只保留最新一份（Turso，永久鍵）。
 */
export interface MuseNote {
  text: string;
  /** 小奧自己標的班次，例如 "08:30"、"20:30" */
  slot: string;
  /** ISO 時間 */
  updatedAt: string;
  /** 寫入的帳號（服務金鑰＝service） */
  by: string;
}

export const MUSE_NOTE_KEY = "daily-board:muse-note:v1";
export const MUSE_NOTE_MAX_CHARS = 4000;
export const MUSE_NOTE_SLOT_MAX_CHARS = 20;

/** 檢查並整理輸入；回傳錯誤訊息字串＝不合格 */
export function normalizeMuseNote(input: { text?: unknown; slot?: unknown }): { text: string; slot: string } | string {
  const text = typeof input.text === "string" ? input.text.replace(/\r\n/g, "\n").trim() : "";
  if (!text) return "text 不能是空的";
  if (text.length > MUSE_NOTE_MAX_CHARS) return `text 最多 ${MUSE_NOTE_MAX_CHARS} 字（目前 ${text.length} 字）`;
  const slot = typeof input.slot === "string" ? input.slot.trim() : "";
  if (slot.length > MUSE_NOTE_SLOT_MAX_CHARS) return `slot 最多 ${MUSE_NOTE_SLOT_MAX_CHARS} 字`;
  return { text, slot };
}

export async function readMuseNote(): Promise<MuseNote | null> {
  if (!redis) return null;
  return (await redis.get<MuseNote>(MUSE_NOTE_KEY)) ?? null;
}

export async function writeMuseNote(note: MuseNote): Promise<void> {
  if (!redis) throw new Error("這個環境沒有設定資料庫");
  await redis.set(MUSE_NOTE_KEY, note);
}
