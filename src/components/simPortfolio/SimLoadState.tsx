"use client";

import { useEffect, useState } from "react";

const SLOW_AFTER_MS = 6_000;

/** 模擬組合還沒拿到資料時的畫面：一定有文字說明在等什麼，失敗時寫原因並可重試（2026-12-24 回報：開盤時整塊灰色、看不出是載入中還是壞掉）。 */
export default function SimLoadState({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (failed) return;
    const t = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(t);
  }, [failed]);
  return (
    <div className="mt-3 rounded-md bg-(--page-plane) px-4 py-6 text-sm text-(--text-secondary)" role="status">
      {failed ? (
        <>
          <p>暫時拿不到模擬組合資料（伺服器或報價來源沒有回應）。盤中會每 30 秒自動再試。</p>
          <button type="button" className="mt-2 rounded border border-(--border) px-3 py-1" onClick={onRetry}>
            再試一次
          </button>
        </>
      ) : (
        <p className="animate-pulse">{slow ? "還在讀取：正在抓持股的最新報價，剛開盤時可能要 10 秒左右。" : "讀取模擬組合的持股與淨值中…"}</p>
      )}
    </div>
  );
}
