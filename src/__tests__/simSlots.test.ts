import { describe, expect, it } from "vitest";
import { currentCheckSlot } from "@/lib/strategy/simSlots";

const tpe = (day: string, hm: string) => new Date(`${day}T${hm}:00+08:00`);

describe("模擬倉盤中檢查時點", () => {
  it("10:00、11:30、13:00 各自一個窗口，窗口外與週末不執行", () => {
    const D = "2026-10-14"; // 週三
    expect(currentCheckSlot(tpe(D, "09:59"))).toBeNull();
    expect(currentCheckSlot(tpe(D, "10:00"))?.id).toBe("1000");
    expect(currentCheckSlot(tpe(D, "11:29"))?.id).toBe("1000");
    expect(currentCheckSlot(tpe(D, "11:30"))?.id).toBe("1130");
    expect(currentCheckSlot(tpe(D, "12:59"))?.id).toBe("1130");
    expect(currentCheckSlot(tpe(D, "13:00"))?.id).toBe("1300");
    expect(currentCheckSlot(tpe(D, "13:25"))?.id).toBe("1300");
    expect(currentCheckSlot(tpe(D, "13:26"))).toBeNull(); // 13:25 後是收盤集合競價，不再下單（2026-12-29）
    expect(currentCheckSlot(tpe(D, "13:30"))).toBeNull();
    expect(currentCheckSlot(tpe("2026-10-17", "10:30"))).toBeNull(); // 週六
  });
});

import { mergeContinuousSummary, planSimCheck, type SimCheck } from "@/lib/strategy/simSlots";

describe("盤中型模擬倉時程（2026-12-29：08:30 起推薦、盤中隨時交易、三個時點加強關注）", () => {
  const D = "2026-12-29"; // 週二
  const c = (slot: SimCheck["slot"], at: string, extra: Partial<SimCheck> = {}): SimCheck => ({ day: D, slot, at, scanned: 20, buys: 0, sells: 0, trades: [], note: "", ...extra });
  it("08:30 盤前檢查一天一次；08:29 與 13:26 以後不檢查", () => {
    expect(planSimCheck([], D, tpe(D, "08:29"))).toBeNull();
    expect(planSimCheck([], D, tpe(D, "08:30"))).toEqual({ kind: "preopen" });
    expect(planSimCheck([c("0830", "08:31")], D, tpe(D, "08:40"))).toBeNull();
    expect(planSimCheck([], D, tpe(D, "13:26"))).toBeNull();
  });
  it("09:00 起連續檢查，距上次檢查滿 30 分鐘才再檢查（手動也算）", () => {
    // 09:00～09:04 開盤集合競價結果還沒反映到報價，自動檢查等到 09:05（FB8ae9fd）
    expect(planSimCheck([c("0830", "08:31")], D, tpe(D, "09:00"))).toBeNull();
    expect(planSimCheck([c("0830", "08:31")], D, tpe(D, "09:04"))).toBeNull();
    expect(planSimCheck([c("0830", "08:31")], D, tpe(D, "09:05"))).toEqual({ kind: "continuous" });
    expect(planSimCheck([c("summary", "09:05")], D, tpe(D, "09:10"))).toBeNull();
    expect(planSimCheck([c("summary", "09:05")], D, tpe(D, "09:34"))).toBeNull();
    expect(planSimCheck([c("summary", "09:05")], D, tpe(D, "09:35"))).toEqual({ kind: "continuous" });
    expect(planSimCheck([c("manual", "09:12")], D, tpe(D, "09:15"))).toBeNull();
  });
  it("重點時點：今天沒做過就一定做；前 2 分鐘內剛檢查過就沿用、不重複決策", () => {
    expect(planSimCheck([c("summary", "09:58")], D, tpe(D, "10:00"))).toMatchObject({ kind: "key", slot: { id: "1000" }, reuseFrom: null });
    expect(planSimCheck([c("manual", "12:59")], D, tpe(D, "13:00"))).toMatchObject({ kind: "key", slot: { id: "1300" }, reuseFrom: "12:59" });
    expect(planSimCheck([c("1000", "10:00")], D, tpe(D, "10:05"))).toBeNull(); // 做過了，連續檢查也還沒滿 30 分鐘
    expect(planSimCheck([c("1000", "10:00")], D, tpe(D, "10:20"))).toBeNull();
    expect(planSimCheck([c("1000", "10:00")], D, tpe(D, "10:30"))).toEqual({ kind: "continuous" });
  });
  it("沒交易的連續檢查合併成每日一筆摘要（次數、首末時間），有交易或異常的另列", () => {
    let log: SimCheck[] = [c("0830", "08:31")];
    log = mergeContinuousSummary(log, D, "09:00", 20, false);
    log = mergeContinuousSummary(log, D, "09:10", 19, false);
    log = mergeContinuousSummary([...log, c("cont", "09:20", { buys: 1 })], D, "09:20", 20, true);
    const sums = log.filter((x) => x.slot === "summary");
    expect(sums).toHaveLength(1);
    expect(log.at(-1)).toMatchObject({ slot: "summary", count: 3, firstAt: "09:00", at: "09:20" });
    expect(sums[0].note).toContain("已檢查 3 次（09:00～09:20）");
    expect(sums[0].note).toContain("有交易或異常另列 1 次");
    expect(log.filter((x) => x.slot === "cont")).toHaveLength(1);
  });
});
