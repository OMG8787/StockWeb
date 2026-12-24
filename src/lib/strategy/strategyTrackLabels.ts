/** strong＝歷史上贏過對照；weak＝輸給對照；unknown＝沒有成績可看（判斷規則見 strategyTrack.ts） */
export type TrackLevel = "strong" | "weak" | "unknown";

export const TRACK_LABEL: Record<TrackLevel, string> = { strong: "歷史表現較好", weak: "歷史表現較差", unknown: "沒有歷史成績" };
