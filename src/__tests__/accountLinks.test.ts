import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { createUser, deleteUser, setupFirstAdmin, updateUser } from "@/lib/auth/accounts";
import { adminLink, linkedAccounts, listLinks, removeLink, requestLink, resolveLinkedOwner, respondLink, setAllowOperate } from "@/lib/auth/accountLinks";
import { isApiKeyBlocked } from "@/lib/auth/apiKeys";
import { PERM } from "@/lib/auth/permissions";
import { encodeSession, SESSION_COOKIE, type SessionPayload } from "@/lib/auth/sessionCookie";
import { getStore, MemoryStore, setStoreForTests, type Row } from "@/lib/auth/store";
import { handle } from "@/lib/strategy/http";
import { POST as postSim } from "@/app/api/strategy/sims/route";
import { judgeConclusion, summarizeSim, whyNotHeld } from "@/lib/strategy/accountCompare";
import type { SimView, StrategyView } from "@/lib/strategy/store";

const info = { device: "t", userAgent: "t", ip: "" };
let boss: SessionPayload;
let amy: SessionPayload;
let bob: SessionPayload;
const as = (userId: string, acc: string): SessionPayload => ({ ...boss, uid: userId, acc, name: acc, perms: [PERM.STRATEGY_LAB] });

beforeEach(async () => {
  setStoreForTests(new MemoryStore());
  boss = await setupFirstAdmin({ account: "boss", name: "老闆", password: "boss-pass-1", code: "" }, info);
  amy = as((await createUser(boss, { account: "amy", name: "Amy", perms: [PERM.STRATEGY_LAB] })).user.userId, "amy");
  bob = as((await createUser(boss, { account: "bob", name: "Bob", perms: [PERM.STRATEGY_LAB] })).user.userId, "bob");
});
afterEach(() => setStoreForTests(null));

const link = async () => {
  const l = await requestLink(amy, "BOB");
  await respondLink(bob, l.id, true);
  return l.id;
};

describe("帳號連結", () => {
  it("要對方同意才看得到；申請的人不能自己同意", async () => {
    const l = await requestLink(amy, "bob");
    await expect(resolveLinkedOwner(amy.uid, "bob", false)).rejects.toThrow("沒有跟");
    await expect(respondLink(amy, l.id, true)).rejects.toThrow("要由對方確認");
    await expect(respondLink(boss, l.id, true)).rejects.toThrow("找不到");
    await respondLink(bob, l.id, true);
    expect(await resolveLinkedOwner(amy.uid, "Bob", false)).toEqual({ userId: bob.uid, account: "bob" });
    expect(await resolveLinkedOwner(bob.uid, "amy", false)).toEqual({ userId: amy.uid, account: "amy" });
  });
  it("拒絕就刪掉申請；雙方互相申請等於同意；不能連自己或不存在的帳號", async () => {
    await respondLink(bob, (await requestLink(amy, "bob")).id, false);
    expect(await listLinks(amy.uid)).toEqual([]);
    await requestLink(amy, "bob");
    expect((await requestLink(bob, "amy")).status).toBe("已連結");
    await expect(requestLink(amy, "amy")).rejects.toThrow("自己");
    await expect(requestLink(amy, "nobody")).rejects.toThrow("查無");
  });
  it("代操作預設關閉，只有帳號主人能開自己那一邊", async () => {
    const id = await link();
    await expect(resolveLinkedOwner(amy.uid, "bob", true)).rejects.toThrow("沒有開放代操作");
    await setAllowOperate(amy, id, true);
    await expect(resolveLinkedOwner(amy.uid, "bob", true)).rejects.toThrow("沒有開放代操作");
    expect(await resolveLinkedOwner(bob.uid, "amy", true)).toMatchObject({ account: "amy" });
    await setAllowOperate(amy, id, false);
    await expect(resolveLinkedOwner(bob.uid, "amy", true)).rejects.toThrow("沒有開放代操作");
  });
  it("管理員可以直接綁定，一般帳號不行；綁定後仍是唯讀", async () => {
    await expect(adminLink(amy, "amy", "bob")).rejects.toThrow("只有管理員");
    await adminLink(boss, "amy", "bob");
    expect((await linkedAccounts(amy.uid))[0]).toMatchObject({ account: "bob", canOperate: false });
  });
  it("一般管理員不能替最高管理員綁定", async () => {
    const sub = as((await createUser(boss, { account: "sub", name: "Sub", perms: [PERM.ADMIN] })).user.userId, "sub");
    await expect(adminLink(sub, "sub", "boss")).rejects.toThrow("最高管理員");
  });
  it("解除、停用、刪除帳號後立刻看不到，解除不刪資料", async () => {
    await getStore().batch([{ op: "append", table: "Sims", row: { ID: "SM1", UserId: bob.uid, Name: "倉" } }]);
    await removeLink(bob, await link());
    await expect(resolveLinkedOwner(amy.uid, "bob", false)).rejects.toThrow();
    expect(((await getStore().batch([{ op: "read", table: "Sims" }])) as Row[][])[0]).toHaveLength(1);
    await link();
    await updateUser(boss, bob.uid, { isActive: false });
    await expect(resolveLinkedOwner(amy.uid, "bob", false)).rejects.toThrow();
    await deleteUser(boss, bob.uid);
    expect(await listLinks(amy.uid)).toEqual([]);
  });
  it("API 金鑰不能管理連結", () => expect(isApiKeyBlocked("/api/auth/links")).toBe(true));
});

describe("?account= 參數", () => {
  const call = async (path: string, method = "GET") => {
    const req = new NextRequest(`http://x${path}`, { method, headers: { cookie: `${SESSION_COOKIE}=${encodeSession(amy)}` } });
    const res = await handle(req, async (o) => ({ who: o.account }));
    return [res.status, (await res.json()).who];
  };
  it("只有模擬倉、策略、指標可以讀對方的；其他 API 直接擋", async () => {
    expect((await call("/api/strategy/sims?account=bob"))[0]).toBe(403);
    await link();
    expect(await call("/api/strategy/sims?account=bob")).toEqual([200, "bob"]);
    expect(await call("/api/strategy/sims/SM1?account=bob")).toEqual([200, "bob"]);
    expect(await call("/api/strategy/strategies?account=bob")).toEqual([200, "bob"]);
    expect(await call("/api/strategy/sims")).toEqual([200, "amy"]);
    expect((await call("/api/strategy/alerts?account=bob"))[0]).toBe(400);
  });
  it("寫入：沒開放擋下；開放後只能動模擬倉，不能刪除、不能改策略", async () => {
    const id = await link();
    expect((await call("/api/strategy/sims/SM1/trade?account=bob", "POST"))[0]).toBe(403);
    await setAllowOperate(bob, id, true);
    expect(await call("/api/strategy/sims/SM1/trade?account=bob", "POST")).toEqual([200, "bob"]);
    expect((await call("/api/strategy/sims?account=bob&id=SM1", "DELETE"))[0]).toBe(403);
    expect((await call("/api/strategy/strategies?account=bob", "POST"))[0]).toBe(403);
  });
});

describe("代操作不能新建模擬倉", () => {
  it("沒帶 id（新建）擋下；自己新建不受影響", async () => {
    const id = await link();
    await setAllowOperate(bob, id, true);
    const post = (q: string) =>
      postSim(new NextRequest(`http://x/api/strategy/sims${q}`, { method: "POST", body: JSON.stringify({ name: "倉", autoTrade: false, sources: [], initialCash: 1_000_000 }), headers: { cookie: `${SESSION_COOKIE}=${encodeSession(amy)}` } }));
    const res = await post("?account=bob");
    expect([res.status, (await res.json()).error]).toEqual([403, expect.stringContaining("不能替對方新建")]);
    const own = await post("");
    expect([own.status, (await own.json()).error]).toEqual([200, undefined]);
  });
});

describe("合併判斷", () => {
  const sim = (o: Partial<SimView> = {}) => ({ id: "S", name: "倉A", strategyId: "ST", initialCash: 100, cash: 100, equity: 110, returnPct: 10, autoTrade: true, positions: [], lastRunNote: "", ...o }) as unknown as SimView;
  const st = { id: "ST", config: { maxPositions: 1, positionPct: 20 } } as unknown as StrategyView;
  const trade = (side: "buy" | "sell", pnl: number | null) => ({ id: side, day: "2026-12-20", at: "", side, market: "TW" as const, symbol: "2330", name: "", shares: 1, price: 1, fee: 0, pnl, source: "auto" as const, reason: "停損" });
  it("沒有持有的原因照事實判斷", () => {
    const buy = { current: "buy" as const, summary: "" };
    expect(whyNotHeld(sim(), st, { current: null, summary: "條件未成立" }, undefined, "2330")).toContain("沒有買進訊號：條件未成立");
    expect(whyNotHeld(sim({ positions: [{}] as never }), st, buy, undefined, "2330")).toContain("持股已達上限 1 檔");
    expect(whyNotHeld(sim({ cash: 5 }), st, buy, undefined, "2330")).toContain("現金不夠");
    expect(whyNotHeld(sim({ autoTrade: false }), st, buy, undefined, "2330")).toContain("自動交易關著");
    expect(whyNotHeld(sim(), null, undefined, undefined, "2330")).toContain("只手動下單");
    expect(whyNotHeld(sim(), st, undefined, undefined, "2330")).toContain("抓不到");
    expect(whyNotHeld(sim(), st, { current: null, summary: "x" }, { trades: [trade("sell", -1)], nav: [] }, "2330")).toContain("2026-12-20 已賣出（停損）");
  });
  it("結論帶上持有的人、本站評等與大盤暫停", () => {
    const v = [{ account: "amy", held: true, reasons: [] }, { account: "bob", held: false, reasons: [] }];
    const r = { label: "建議買進", holding: "續抱", reason: "" };
    expect(judgeConclusion(v, r, null)).toBe("只有 amy 持有。已持有：續抱；還沒持有：建議買進");
    expect(judgeConclusion(v, r, "大盤轉弱")).toContain("大盤轉弱，先不要新增");
    expect(judgeConclusion(v, null, null)).toContain("暫時算不出來");
  });
  it("績效：回撤從初始資金算起、勝率只算賣出、0050 同期", () => {
    const nav = [90, 120, 110].map((equity, i) => ({ day: `2026-12-2${i + 1}`, equity, cash: 0, indexClose: null }));
    const bench = [100, 101, 102].map((c, i) => ({ time: `2026-12-2${i + 1}`, open: c, high: c, low: c, close: c, volume: 0 }));
    expect(summarizeSim(sim(), { trades: [trade("sell", 5), trade("sell", -1), trade("buy", null)], nav }, bench, "策略")).toMatchObject({ maxDrawdownPct: -10, sells: 2, winRate: 50, bench0050Pct: 2, excessVs0050Pct: 20.22 });
    // 總值用即時價；抓不到的以成本計
    const held = sim({ positions: [{ market: "TW", symbol: "2330", shares: 1, avgCost: 10 }, { market: "TW", symbol: "2317", shares: 1, avgCost: 5 }] as never });
    expect(summarizeSim(held, { trades: [], nav: [] }, bench, "策略", new Map([["TW:2330", 25]]))).toMatchObject({ equity: 130, returnPct: 30 });
    expect(summarizeSim(sim(), { trades: [], nav: [] }, bench, "策略")).toMatchObject({ maxDrawdownPct: null, winRate: null, excessVs0050Pct: null });
  });
});
