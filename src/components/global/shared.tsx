"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { GlobalItem } from "@/lib/global/markets";

/** 全球市場頁共用：抓資料、數字格式、利多利空標籤。 */

/** 抓一個 GET API；換網址時先清空，失敗可重試 */
export function useJson<T>(url: string) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string }>({ url: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fetch(url)
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json) throw new Error(json?.error ?? "資料暫時抓不到");
        if (alive) setState({ url, data: json as T });
      })
      .catch((e: Error) => alive && setState({ url, error: e.message }));
    return () => {
      alive = false;
    };
  }, [url, tick]);
  const current = state.url === url ? state : { url };
  return {
    data: current.data ?? null,
    error: current.error ?? "",
    retry: () => {
      setState({ url: "" });
      setTick((t) => t + 1);
    },
  };
}

export function LoadState({ error, retry, height = "h-64" }: { error: string; retry: () => void; height?: string }) {
  if (!error) return <div className={`${height} animate-pulse rounded-2xl bg-(--gridline)`} aria-busy="true" aria-label="載入中" />;
  return (
    <p className="text-sm" role="alert">
      {error}{" "}
      <button type="button" onClick={retry} className="text-(--accent) underline">
        重新載入
      </button>
    </p>
  );
}

/** 變化：一般是 %，殖利率是百分點 */
export function fmtChange(v: number | null, isRate = false): string {
  if (v == null) return "—";
  const s = `${v > 0 ? "+" : ""}${v.toFixed(2)}`;
  return isRate ? `${s} 百分點` : `${s}%`;
}

export function fmtPrice(i: Pick<GlobalItem, "price" | "isRate">): string {
  const digits = Math.abs(i.price) >= 1000 ? 0 : Math.abs(i.price) >= 10 ? 2 : 3;
  return `${i.price.toLocaleString("zh-TW", { minimumFractionDigits: Math.min(digits, 2), maximumFractionDigits: digits })}${i.isRate ? "%" : ""}`;
}

export function fmtTaipei(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
}

export function ToneBadge({ tone }: { tone: string }) {
  const cls = tone === "利多" ? "bg-(--candy-pink-soft)" : tone === "利空" ? "bg-(--candy-mint-soft)" : "bg-(--gridline)";
  return <span className={`inline-block shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{tone}</span>;
}

export function Panel({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-(--gridline) bg-(--surface-1) p-4 shadow-(--shadow-soft) sm:p-5">
      <h2 className="text-lg font-bold">{title}</h2>
      {note && <p className="mt-1 text-xs text-(--text-muted)">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function Chips<T extends string>({ options, value, onChange, label }: { options: ReadonlyArray<{ id: T; label: string }>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-full px-3 py-1 text-[13px] ${value === o.id ? "bg-(--accent) font-semibold text-white" : "text-(--text-secondary) ring-1 ring-(--gridline) hover:bg-(--gridline)"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
