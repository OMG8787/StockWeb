import { pctTextClass } from "@/components/market/marketFormat";
import { fmtChange } from "./shared";

/** 漲跌排行橫條：0 在中間，右紅漲、左綠跌（台股習慣），數字直接標在旁邊。 */
export default function RankBars({ rows }: { rows: Array<{ key: string; name: string; value: number; isRate?: boolean; hint?: string }> }) {
  const max = Math.max(0.01, ...rows.map((r) => Math.abs(r.value)));
  return (
    <ul className="space-y-1">
      {rows.map((r) => {
        const width = `${(Math.abs(r.value) / max) * 50}%`;
        return (
          <li key={r.key} title={r.hint} className="grid grid-cols-[7.5rem_1fr_5rem] items-center gap-2 rounded text-[13px] hover:bg-(--page-plane)">
            <span className="truncate text-(--text-secondary)">{r.name}</span>
            <span className="relative h-4" aria-hidden>
              <span className="absolute inset-y-0 left-1/2 w-px bg-(--baseline)" />
              <span
                className={`absolute inset-y-0.5 ${r.value >= 0 ? "left-1/2 rounded-r" : "right-1/2 rounded-l"}`}
                style={{ width, background: r.value >= 0 ? "var(--price-up)" : "var(--price-down)" }}
              />
            </span>
            <span className={`text-right tabular-nums ${pctTextClass(r.value)}`}>{fmtChange(r.value, r.isRate)}</span>
          </li>
        );
      })}
    </ul>
  );
}
