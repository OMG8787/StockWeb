"""指派任務給 AI 代理（例如請 Muse 驗證某個修正），寫進 AI 代理問題回報看板（/api/agent/issues）。

用法：
  py scripts/agent-task.py <帳號> "<標題>" "<要做什麼、怎麼驗證、驗收標準>" [--symbol 2330] [--page /sim]
代理用 GET /api/agent/issues?mine=assigned&view=open 看到任務，做完用 action=done 回報結果；
結果會出現在 scripts/check-feedback.py 的待處理／已完成清單。
"""
import json, sys, urllib.request, urllib.error
from _site_auth import auth_headers, site_url

sys.stdout.reconfigure(encoding="utf-8")
argv = sys.argv[1:]
opts = {}
for flag in ("--symbol", "--page"):
    if flag in argv:
        i = argv.index(flag)
        opts[flag[2:]] = argv[i + 1]
        del argv[i:i + 2]
if len(argv) < 3:
    raise SystemExit(__doc__)
account, title, detail = argv[0], argv[1], argv[2]
body = json.dumps({"category": "驗證任務", "title": title, "detail": detail, "assignTo": account, **opts}).encode("utf-8")
headers = {**auth_headers("agent-task"), "Content-Type": "application/json"}
req = urllib.request.Request(f"{site_url()}/api/agent/issues", data=body, headers=headers, method="POST")
try:
    print("已指派：", json.load(urllib.request.urlopen(req, timeout=30))["id"])
except urllib.error.HTTPError as e:
    raise SystemExit(f"指派失敗（{e.code}）：{e.read().decode('utf-8', 'replace')}")
