"use client";

import { useSyncExternalStore } from "react";
import type { MascotMood } from "@/lib/indicators/types";
import { getMarketStatus } from "@/lib/marketStatus";
import RadarMascot from "./RadarMascot";

const CHECK_MS = 60_000;

function subscribe(onChange: () => void): () => void {
  const timer = setInterval(onChange, CHECK_MS);
  return () => clearInterval(timer);
}

/**
 * 依市場狀態換待機動作的雷達小精靈：收盤／休市（getMarketStatus＝closed）時閉眼睡覺，
 * 心情與台詞仍照資料層。伺服器渲染與水合時一律先畫醒著（server snapshot＝false），水合後才依時鐘切換，避免水合不一致。
 */
export default function LiveMascot({
  mood,
  line,
  market,
  size = "md",
  className,
}: {
  mood: MascotMood;
  line?: string | null;
  market: "TW" | "US";
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const closed = useSyncExternalStore(
    subscribe,
    () => getMarketStatus(market) === "closed",
    () => false,
  );
  return <RadarMascot mood={mood} line={line} size={size} sleeping={closed} className={className} />;
}
