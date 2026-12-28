"""列出正式站使用者回饋：AI 回答的 👍／👎／📝回報（up/down/report），以及 AI 面板「🛠 回報網站」（site）。

用法：py scripts/check-feedback.py [上次檢查的 ISO 時間，例如 2026-10-04T14:00:00Z]
- 第一段：比上次檢查更新的回饋（不給時間就列最近 50 筆）。
- 第二段：所有「待處理」的回饋（含管理員退回重改的），不管多舊都會列出，直到處理完。
時間另外換算成台北時間，方便對照當時的盤勢（回饋內容常跟盤中／收盤、當天報價有關）。
- 第三段：上次檢查之後，AI 代理或管理員有新動作（留言、確認、退回）的舊回饋——已完成的也會列，留言才不會漏看。
- 第四段：布告欄沒讀過的主題與回覆（細節 scripts/board.py；處理完用 board.py read 標已讀）。
- 第五段：Muse 提案影子組合——有提案還沒回測時提醒跑 scripts/backtest/simProposal.ts --post。
資料存在 Google 試算表 Feedback 分頁；處理完用 scripts/resolve-feedback.py 標「已完成」，再由管理員確認。
CLAUDE.md「AI 回饋自動檢查」規則要求每次對話都跑一次。
"""
import json, sys, urllib.request
from _site_auth import auth_headers, site_url
import board
from datetime import datetime, timezone, timedelta

sys.stdout.reconfigure(encoding="utf-8")
TPE = timezone(timedelta(hours=8))


def fetch(query: str) -> list:
    req = urllib.request.Request(f"{site_url()}/api/ask-feedback?{query}", headers=auth_headers("check-feedback"))
    return json.load(urllib.request.urlopen(req, timeout=30)).get("items", [])


def show(i: dict) -> None:
    at = i.get("at", "")
    try:
        local = datetime.fromisoformat(at.replace("Z", "+00:00")).astimezone(TPE).strftime("%Y-%m-%d %a %H:%M")
    except ValueError:
        local = i.get("atTaipei", "?")
    print("-" * 60)
    print(f"[{i.get('rating')}] {i.get('id')} 狀態={i.get('status')}／{i.get('confirm')} 台北 {local}（UTC {at}）")
    print(f"帳號={i.get('name', '-')}({i.get('account', '-')}) 股票={i.get('symbol', '-')} 頁面={i.get('page', '-')} 模型={i.get('model', '-')}")
    if i.get("category") or i.get("assignTo"):
        print(f"分類={i.get('category', '-')} 指派給={i.get('assignTo', '-')}")
    print(f"問：{i.get('question', '')[:200]}")
    print(f"答：{i.get('answer', '')[:300]}")
    if i.get("reason"):
        print(f"使用者說：{i['reason']}")
    if i.get("resolveNote"):
        print(f"處理說明：{i['resolveNote']}")
    if i.get("adminNote"):
        print(f"管理員備註：{i['adminNote']}")


since = sys.argv[1] if len(sys.argv) > 1 else None
everything = fetch("limit=3000&view=all")
recent = [i for i in everything if i.get("at", "") > since] if since else everything[:50]
print(f"=== 新回饋 {len(recent)} 筆（新到舊）===")
for i in recent:
    show(i)

pending = [i for i in everything if i.get("status") == "待處理" and i.get("rating") != "up"]
rework = [i for i in pending if i.get("confirm") == "需重改"]
print(f"\n=== 待處理 {len(pending)} 筆（其中管理員退回重改 {len(rework)} 筆；👍 不列）===")
for i in rework + [i for i in pending if i not in rework]:
    show(i)

listed = {i["id"] for i in recent + pending}
moved = [i for i in everything if since and i.get("lastAt", "") > since and i.get("lastRole") in ("agent", "admin") and i["id"] not in listed]
print(f"\n=== 其他回饋的新往來 {len(moved)} 筆（對方留言、確認或退回）===")
for i in moved:
    last = i["thread"][-1]
    print("-" * 60)
    print(f"{i['id']} 狀態={i['status']}／{i['confirm']} {i.get('question', '')[:80]}")
    print(f"{last['at']} {last['by']} {last['action']}：{last['note']}")

print()
board.main([])

# Muse 提案（lib/simPortfolio/proposal.ts）：還沒回測的提案要開發端跑回測寫回
try:
    req = urllib.request.Request(f"{site_url()}/api/sim-portfolio/proposal", headers=auth_headers("check-feedback"))
    prop = json.load(urllib.request.urlopen(req, timeout=30))
    p = prop.get("proposal")
    print("\n=== Muse 提案 ===")
    if not p:
        print("目前沒有提案。")
    else:
        diff = "、".join(f"{d['key']} {d['from']}→{d['to']}" for d in prop.get("proposalDiff", []))
        print(f"{p['id']}（{p['at']}，{p['by'].get('name') or p['by'].get('account')}）：{diff}")
        if not p.get("backtest"):
            print("⚠️ 還沒回測：跑 npx tsx scripts/backtest/simProposal.ts --post（約 1 分鐘，只用本機快取）")
        print(f"採用條件：{prop.get('adopt', {}).get('why', '')}")
except Exception as e:  # noqa: BLE001
    print(f"\n=== Muse 提案：讀取失敗 {e} ===")
