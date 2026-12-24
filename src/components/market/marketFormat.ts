/** 市場熱度頁共用的格式化與配色（純函式）。台股紅漲綠跌。 */

export function fmtPct(x: number | null | undefined, digits = 2): string {
  if (x == null || !Number.isFinite(x)) return "—";
  return `${x > 0 ? "+" : ""}${x.toFixed(digits)}%`;
}

export function fmtInt(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return "—";
  return Math.round(x).toLocaleString("zh-TW");
}

/** 金額（元）→「12.3 億」「4,560 萬」 */
export function fmtMoney(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return "—";
  const a = Math.abs(x);
  const sign = x < 0 ? "−" : "";
  if (a >= 1e8) return `${sign}${(a / 1e8).toLocaleString("zh-TW", { maximumFractionDigits: a >= 1e11 ? 0 : 1 })} 億`;
  if (a >= 1e4) return `${sign}${Math.round(a / 1e4).toLocaleString("zh-TW")} 萬`;
  return `${sign}${Math.round(a).toLocaleString("zh-TW")}`;
}

/** 漲跌幅 → 方塊底色強度（0～1）：±5% 以上視為最深。 */
export function pctIntensity(pct: number): number {
  return Math.min(1, Math.abs(pct) / 5);
}

/** 熱力方塊底色與文字色：漲紅跌綠、平盤灰；強度越高越飽和，深底改用白字。 */
export function heatColors(pct: number): { bg: string; fg: string } {
  if (!Number.isFinite(pct) || Math.abs(pct) < 0.005) return { bg: "var(--gridline)", fg: "var(--text-primary)" };
  const t = pctIntensity(pct);
  const mix = Math.round(22 + t * 68); // 22%～90%
  const base = pct > 0 ? "var(--price-up)" : "var(--price-down)";
  return { bg: `color-mix(in srgb, ${base} ${mix}%, var(--surface-1))`, fg: mix >= 55 ? "#ffffff" : "var(--text-primary)" };
}

export function pctTextClass(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct) || pct === 0) return "text-(--text-secondary)";
  return pct > 0 ? "text-(--price-up)" : "text-(--price-down)";
}
