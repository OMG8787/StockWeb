import type { MascotMood } from "@/lib/indicators/types";

/**
 * 雷達小精靈五種表情的造型設定（純資料；RadarMascot 只照這裡畫）。
 * 心情由資料層依整體分數決定（MarketDashboard.mascot.mood），畫面不自己判斷。
 */
export interface MascotLook {
  /** 給螢幕閱讀器與 title 的中文心情名稱。 */
  label: string;
  /** 身體主色（CSS 變數）。 */
  body: string;
  /** 臉頰／肚子淡色。 */
  belly: string;
  eyes: "wide" | "worried" | "dot" | "arc" | "star" | "closed";
  mouth: "o" | "frown" | "smile" | "grin" | "open";
  /** 是否冒汗滴。 */
  sweat: boolean;
  /** 是否在身邊閃星星。 */
  sparkle: boolean;
  /** 整體待機動作。 */
  motion: "shake" | "breathe" | "bounce";
}

export const MASCOT_LOOKS: Record<MascotMood, MascotLook> = {
  panic: { label: "很慌張", body: "var(--candy-sky)", belly: "var(--candy-sky-soft)", eyes: "wide", mouth: "o", sweat: true, sparkle: false, motion: "shake" },
  worried: { label: "有點擔心", body: "var(--candy-lilac)", belly: "var(--candy-lilac-soft)", eyes: "worried", mouth: "frown", sweat: true, sparkle: false, motion: "breathe" },
  calm: { label: "平靜", body: "var(--candy-mint)", belly: "var(--candy-mint-soft)", eyes: "dot", mouth: "smile", sweat: false, sparkle: false, motion: "breathe" },
  happy: { label: "開心", body: "var(--candy-peach)", belly: "var(--candy-lemon-soft)", eyes: "arc", mouth: "grin", sweat: false, sparkle: false, motion: "breathe" },
  excited: { label: "超興奮", body: "var(--candy-pink)", belly: "var(--candy-pink-soft)", eyes: "star", mouth: "open", sweat: false, sparkle: true, motion: "bounce" },
};

export function mascotLook(mood: MascotMood | null | undefined): MascotLook {
  return (mood && MASCOT_LOOKS[mood]) || MASCOT_LOOKS.calm;
}
