"use client";

import { useEffect, useState } from "react";
import { btnGhost, cardCls, sendJson } from "@/components/auth/ui";

interface Status {
  redis: { backend?: "turso" | "redis"; enabled: boolean; keys: number | null; usedBytes: number | null; limitBytes: number; percent: number | null; commandsPerMonthLimit: number; note?: string };
  archive: {
    configured: boolean;
    error?: string;
    status: {
      limit: number;
      usedCells: number;
      percent: number;
      sheets: Array<{ name: string; rows: number; cells: number }>;
      lastBackup: { name: string; url: string; atText: string } | null;
      backupMaxAgeHours: number;
    } | null;
  };
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

function Bar({ pct }: { pct: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded bg-(--gridline)">
      <div className={`h-full ${pct >= 80 ? "bg-(--price-up)" : "bg-(--accent)"}`} style={{ width: `${Math.min(100, Math.max(1, pct))}%` }} />
    </div>
  );
}

/** 帳號設定頁「🗄 資料庫用量與備份」：只有系統管理員（AccountClient 判斷；API 也只收系統管理員）。 */
export default function DbStatusPanel() {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    try {
      const res = await fetch("/api/admin/db", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `讀取失敗（${res.status}）`);
      setS(data);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function backup() {
    if (!confirm("立即把整份紀錄庫複製一份到你的雲端硬碟？（舊備份不會被刪除）")) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await sendJson<{ backup: { name: string; url: string } }>("/api/admin/db", {});
      setMsg(`已備份：${r.backup.name}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const a = s?.archive.status;
  return (
    <section className={`${cardCls} space-y-3`}>
      <div>
        <h2 className="font-semibold">🗄 資料庫用量與備份（僅系統管理員）</h2>
        <p className="mt-1 text-xs text-(--text-muted)">{s?.redis.backend === "turso" ? "Turso 是主資料庫（免費方案）" : "Redis 是主資料庫（Upstash 免費方案）"}；紀錄庫是只增不刪的 Google 試算表，每天自動備份一次。</p>
      </div>
      {!s && !error && <p className="text-xs text-(--text-muted)">讀取中…</p>}
      {s && (
        <div className="space-y-3 text-sm">
          <div className="space-y-1">
            <p className="font-medium">{s.redis.backend === "turso" ? "Turso" : "Redis"}（主資料庫）</p>
            {s.redis.enabled ? (
              <>
                {s.redis.percent != null && s.redis.usedBytes != null && (
                  <>
                    <Bar pct={s.redis.percent} />
                    <p className="text-xs">{mb(s.redis.usedBytes)} ／ {mb(s.redis.limitBytes)}（{s.redis.percent}%）</p>
                  </>
                )}
                <p className="text-xs text-(--text-secondary)">
                  {s.redis.backend === "turso"
                    ? `鍵數 ${s.redis.keys?.toLocaleString() ?? "未知"}；免費方案每月寫入 ${s.redis.commandsPerMonthLimit.toLocaleString()} 列、讀取 5 億列（每月讀寫量請看 Turso 後台）`
                    : `鍵數 ${s.redis.keys ?? "未知"}；免費方案每月 ${s.redis.commandsPerMonthLimit.toLocaleString()} 次指令（用量請看 Upstash 後台）`}
                </p>
              </>
            ) : (
              <p className="text-xs text-(--text-muted)">{s.redis.note}</p>
            )}
            {s.redis.enabled && s.redis.note && <p className="text-xs text-(--text-muted)">{s.redis.note}</p>}
          </div>
          <div className="space-y-1">
            <p className="font-medium">紀錄庫（Google 試算表）</p>
            {!s.archive.configured && <p className="text-xs text-(--text-muted)">尚未設定（Vercel 環境變數 ARCHIVE_GAS_URL／ARCHIVE_GAS_SECRET，步驟見 docs/自動修改發布設定.md）；API 使用紀錄目前只暫存在 Redis 14 天。</p>}
            {s.archive.error && <p className="text-xs text-(--price-up)">讀不到紀錄庫：{s.archive.error}</p>}
            {a && (
              <>
                <Bar pct={a.percent} />
                <p className="text-xs">{a.usedCells.toLocaleString()} ／ {a.limit.toLocaleString()} 個儲存格（{a.percent}%）</p>
                <ul className="text-xs text-(--text-secondary)">
                  {a.sheets.slice(0, 8).map((x) => (
                    <li key={x.name}>{x.name}：{x.rows.toLocaleString()} 列</li>
                  ))}
                </ul>
                <p className="text-xs">
                  上次備份：{a.lastBackup ? <a href={a.lastBackup.url} target="_blank" rel="noreferrer" className="text-(--accent) underline">{a.lastBackup.atText}</a> : <span className="text-(--price-up)">還沒有備份</span>}
                </p>
                <button type="button" onClick={backup} disabled={busy} className={btnGhost}>{busy ? "備份中…" : "立即備份"}</button>
              </>
            )}
          </div>
        </div>
      )}
      {msg && <p className="text-sm text-(--price-down)">{msg}</p>}
      {error && <p className="text-sm text-(--price-up)">{error}</p>}
    </section>
  );
}
