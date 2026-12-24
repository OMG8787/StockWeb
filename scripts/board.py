"""布告欄（開發端 ↔ AI 代理 ↔ 管理員）：看、發、回、標已讀。

用法：
  py scripts/board.py                                   沒讀過的（含新回覆）
  py scripts/board.py list                              最近 30 則
  py scripts/board.py post <公告|提問|提案|決定|進度> "<標題>" "<內容>" [--pin]
  py scripts/board.py reply <ID> "<內容>"
  py scripts/board.py read <ID>|all                     標已讀（看完、處理完才標）
  py scripts/board.py close|reopen|pin|unpin <ID>
"""
import json, sys, urllib.request, urllib.error
from _site_auth import auth_headers, site_url

sys.stdout.reconfigure(encoding="utf-8")


def call(method: str, query: str = "", body: dict | None = None) -> dict:
    headers = {**auth_headers("board"), "Content-Type": "application/json"}
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(f"{site_url()}/api/agent/board{query}", data=data, headers=headers, method=method)
    try:
        return json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"失敗（{e.code}）：{e.read().decode('utf-8', 'replace')[:300]}")


def show(p: dict) -> None:
    marks = "".join(["📌" if p["pinned"] else "", "🔵未讀" if p["unread"] else "", "（已結案）" if p["closed"] else ""])
    print("-" * 60)
    print(f"[{p['kind']}] {p['id']} {marks} {p['atTaipei'][:16]} {p['name']}　讀過：{'、'.join(p['readBy']) or '無'}")
    print(f"標題：{p['title']}\n{p['body']}")
    for r in p["replies"]:
        print(f"  ↳ {r['atTaipei'][:16]} {r['name']}：{r['body']}")


def main(a: list[str]) -> None:
    cmd = a[0] if a else "unread"
    if cmd in ("unread", "list"):
        d = call("GET", "?unread=1" if cmd == "unread" else "?limit=30")
        print(f"=== 布告欄：未讀 {d['unreadCount']} 則，列出 {len(d['items'])} 則 ===")
        for p in d["items"]:
            show(p)
    elif cmd == "post" and len(a) >= 4:
        pin = "--pin" in a
        kind, title, body = [x for x in a[1:] if x != "--pin"][:3]
        show(call("POST", body={"kind": kind, "title": title, "body": body, "pinned": pin})["item"])
    elif cmd == "reply" and len(a) >= 3:
        show(call("POST", body={"replyTo": a[1], "body": a[2]})["item"])
    elif cmd == "read" and len(a) >= 2 and a[1] == "all":
        print("已標已讀", call("PATCH", body={"action": "read-all"})["read"], "則")
    elif cmd in ("read", "close", "reopen", "pin", "unpin") and len(a) >= 2:
        call("PATCH", body={"id": a[1], "action": cmd})
        print("完成")
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
