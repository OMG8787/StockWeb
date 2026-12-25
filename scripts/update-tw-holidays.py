"""從證交所「市場開休市日期」產生 src/lib/twHolidayData.ts（台股休市日的唯一資料來源）。

用法：py scripts/update-tw-holidays.py 2026 2027
- 來源：https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json&date=YYYY0101
- 證交所通常在前一年年中公布隔年的表；每年 12 月前要跑一次把隔年加進來
  （twHolidays.test.ts 會在資料只到今年、而今天已過 11/1 時失敗提醒）。
- 名稱含「開始交易」「最後交易」的是交易日（例如國曆新年開始交易日），不算休市；
  「市場無交易，僅辦理結算交割作業」算休市。週六日本來就休市，只留平日。
- 颱風臨時休市不在這份表裡（證交所當天才公告）。
"""
import datetime
import json
import sys
import time
import urllib.request

URL = "https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json&date={year}0101"
OUT = "src/lib/twHolidayData.ts"


def fetch(year: int) -> dict[str, str]:
    req = urllib.request.Request(URL.format(year=year), headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as res:
        data = json.load(res)
    if data.get("stat") != "ok" or not str(data.get("title", "")).startswith(str(year - 1911)):
        raise SystemExit(f"{year} 年的表抓不到或年份不符：{data.get('title')}")
    out: dict[str, str] = {}
    for date, name, *_ in data["data"]:
        if "開始交易" in name or "最後交易" in name:
            continue
        if datetime.date.fromisoformat(date).weekday() >= 5:
            continue
        out[date] = "結算交割日（無交易）" if name.startswith("市場無交易") else name
    return out


def main() -> None:
    years = [int(y) for y in sys.argv[1:]] or [datetime.date.today().year, datetime.date.today().year + 1]
    rows: dict[str, str] = {}
    for i, y in enumerate(years):
        if i:
            time.sleep(3)  # 證交所對連續請求會限流
        rows.update(fetch(y))
    today = datetime.date.today().isoformat()
    lines = [
        "/**",
        " * 台股休市日（平日才列；週六日本來就休市）。純資料，邏輯在 marketStatus.ts。",
        f" * 來源：證交所「市場開休市日期」，{today} 由 scripts/update-tw-holidays.py 產生，不要手改。",
        " * 颱風臨時休市不在表內。",
        " */",
        f"export const TW_HOLIDAY_YEARS: readonly number[] = {json.dumps(years)};",
        "",
        "export const TW_MARKET_HOLIDAYS: Readonly<Record<string, string>> = {",
    ]
    lines += [f'  "{d}": {json.dumps(n, ensure_ascii=False)},' for d, n in sorted(rows.items())]
    lines += ["};", ""]
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines))
    print(f"寫入 {OUT}：{len(rows)} 天（{years}）")


if __name__ == "__main__":
    main()
