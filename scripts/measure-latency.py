"""即時性量測（2026-12-22 使用者：「即時資料超級不及時」）：對正式站連續取樣，統計各來源資料年齡。

用法（盤中跑，例如 12/23 09:30～10:00）：
    py scripts/measure-latency.py                       # 預設 2330,2317,6488，每 40 秒一輪、共 30 輪（約 20 分鐘）
    py scripts/measure-latency.py --symbols 2330,8069 --rounds 10 --interval 45 --out C:/temp/lat.json

每一輪：
  1. GET /api/quote/{代號}（使用者畫面看到的同一份）：
     ageSec＝現在−上游資料時間（tradeTime）、cacheAgeSec＝現在−抓取時間（updatedAt）、upstreamLagSec＝兩者相減。
  2. GET /api/agent/data-check?symbol=…（一次最多 3 檔）：多方比對結果與 Yahoo 資料年齡。
彙整：每個指標的中位數／p90／最大值，以及各欄位比對狀態次數（agree／mismatch／time-gap…）。
節流：每輪的請求循序送出、輪與輪間隔至少 30 秒（證交所／櫃買連續請求會限流），只打正式站自己的 API。
"""
import argparse
import json
import statistics
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _site_auth import auth_headers, site_url  # noqa: E402

MIN_INTERVAL = 30


def get_json(path: str):
    req = urllib.request.Request(site_url() + path, headers=auth_headers("stockweb-latency"))
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read().decode("utf-8"))


def age(now: float, iso):
    if not iso:
        return None
    try:
        return round(now - datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp(), 1)
    except ValueError:
        return None


def summarize(xs):
    xs = sorted(x for x in xs if isinstance(x, (int, float)))
    if not xs:
        return None
    return {"n": len(xs), "median": round(statistics.median(xs), 1), "p90": xs[min(len(xs) - 1, int(0.9 * len(xs)))], "max": xs[-1]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", default="2330,2317,6488")
    ap.add_argument("--rounds", type=int, default=30)
    ap.add_argument("--interval", type=int, default=40)
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    symbols = [s.strip() for s in a.symbols.split(",") if s.strip()][:3]
    interval = max(MIN_INTERVAL, a.interval)
    samples = []
    for r in range(a.rounds):
        started = time.time()
        for sym in symbols:
            try:
                q = get_json(f"/api/quote/{sym}")
                q = q.get("quote", q)
                now = time.time()
                a_age, c_age = age(now, q.get("tradeTime")), age(now, q.get("updatedAt"))
                samples.append({"round": r, "symbol": sym, "kind": "quote", "ageSec": a_age, "cacheAgeSec": c_age,
                                "upstreamLagSec": None if a_age is None or c_age is None else round(a_age - c_age, 1)})
            except Exception as e:  # noqa: BLE001
                samples.append({"round": r, "symbol": sym, "kind": "quote", "error": str(e)[:200]})
        try:
            d = get_json("/api/agent/data-check?symbol=" + ",".join(symbols))
            for res in d.get("results", [d]):
                for f in res.get("freshness", []):
                    samples.append({"round": r, "symbol": res.get("symbol"), "kind": "check:" + f.get("source", "?"),
                                    "ageSec": f.get("ageSec"), "cacheAgeSec": f.get("cacheAgeSec"), "upstreamLagSec": f.get("upstreamLagSec")})
                for v in res.get("verdicts", []):
                    samples.append({"round": r, "symbol": res.get("symbol"), "kind": "verdict", "field": v.get("field"), "status": v.get("status"),
                                    "reason": v.get("reason")})
        except Exception as e:  # noqa: BLE001
            samples.append({"round": r, "kind": "check", "error": str(e)[:200]})
        print(f"[{datetime.now().strftime('%H:%M:%S')}] 第 {r + 1}/{a.rounds} 輪完成", flush=True)
        if r < a.rounds - 1:
            time.sleep(max(0, interval - (time.time() - started)))

    report = {"measuredAt": datetime.now(timezone.utc).isoformat(), "symbols": symbols, "rounds": a.rounds, "interval": interval, "summary": {}}
    for kind in sorted({s["kind"] for s in samples if s["kind"] != "verdict" and "error" not in s}):
        rows = [s for s in samples if s["kind"] == kind and "error" not in s]
        report["summary"][kind] = {k: summarize([s.get(k) for s in rows]) for k in ("ageSec", "cacheAgeSec", "upstreamLagSec")}
    statuses = {}
    for s in samples:
        if s["kind"] == "verdict":
            statuses.setdefault(s["field"], {}).setdefault(s["status"], 0)
            statuses[s["field"]][s["status"]] += 1
    report["verdictStatus"] = statuses
    report["errors"] = [s for s in samples if "error" in s][:20]
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if a.out:
        Path(a.out).write_text(json.dumps({**report, "samples": samples}, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
