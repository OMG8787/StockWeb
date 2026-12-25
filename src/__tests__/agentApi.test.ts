import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createUser, resetUserPassword, setupFirstAdmin, updateUser } from "@/lib/auth/accounts";
import {
  API_RATE_PER_MIN,
  apiKeyFromHeaders,
  createApiKey,
  decryptApiKey,
  encryptApiKey,
  isApiKeyBlocked,
  listApiKeys,
  resolveApiKey,
  revealApiKey,
  revokeApiKey,
  withinRateLimit,
  type ApiKeyKv,
} from "@/lib/auth/apiKeys";
import { PERM } from "@/lib/auth/permissions";
import { MemoryStore, setStoreForTests } from "@/lib/auth/store";
import { endpointsFor } from "@/lib/agentApi/catalog";
import { agentIssueAction, appendFeedback, listAgentIssues, updateFeedback } from "@/lib/feedbackStore";
import { newsId, parseNewsInput } from "@/lib/agentApi/newsStore";

const info = { device: "test", userAgent: "test", ip: "127.0.0.1" };
const MUSE_PERMS = [PERM.MARKET, PERM.AI_CHAT, PERM.STRATEGY_LAB, PERM.API];

async function seed() {
  const admin = await setupFirstAdmin({ account: "boss", name: "老闆", password: "boss-pass-1", code: "" }, info);
  const { user: muse } = await createUser(admin, { account: "muse", name: "Muse", perms: MUSE_PERMS });
  return { admin, muse };
}

/** 測試用 KV（記憶體） */
function memKv(): ApiKeyKv {
  const m = new Map<string, unknown>();
  return {
    async get<T>(k: string) { return (m.has(k) ? m.get(k) : null) as T | null; },
    async set(k: string, v: unknown, o: { nx?: boolean }) { if (o.nx && m.has(k)) return null; m.set(k, v); return "OK"; },
    async incr(k: string) { const n = Number(m.get(k) ?? 0) + 1; m.set(k, n); return n; },
    async expire() { return 1; },
  };
}

describe("API 金鑰", () => {
  beforeEach(() => setStoreForTests(new MemoryStore()));
  afterEach(() => setStoreForTests(null));

  it("管理員替 Muse 產生金鑰 → 金鑰換成 Muse 的身分；停用後無效", async () => {
    const { admin, muse } = await seed();
    const { key, item } = await createApiKey(admin, { name: "Muse 自動操作", scope: "rw", userId: muse.userId });
    expect(key.startsWith("swk_")).toBe(true);
    expect(item.account).toBe("muse");
    const id = await resolveApiKey(key, null);
    expect(id?.session.acc).toBe("muse");
    expect(id?.session.perms).toEqual(MUSE_PERMS);
    expect(id?.session.mcp).toBe(false); // 臨時密碼不影響金鑰
    expect(await resolveApiKey(key + "x", null)).toBeNull();
    await revokeApiKey(admin, item.id);
    expect(await resolveApiKey(key, null)).toBeNull();
  });

  it("沒有「API 串接」權限的帳號不能產生；權限被拿掉後金鑰立即失效；重設密碼刪除金鑰", async () => {
    const { admin, muse } = await seed();
    const { user: amy } = await createUser(admin, { account: "amy", name: "Amy", perms: [PERM.MARKET] });
    await expect(createApiKey(admin, { userId: amy.userId })).rejects.toThrow("API 串接");
    const { key } = await createApiKey(admin, { userId: muse.userId });
    await updateUser(admin, muse.userId, { perms: [PERM.MARKET] });
    expect(await resolveApiKey(key, null)).toBeNull();
    await updateUser(admin, muse.userId, { perms: MUSE_PERMS });
    expect(await resolveApiKey(key, null)).not.toBeNull();
    await resetUserPassword(admin, muse.userId);
    expect(await resolveApiKey(key, null)).toBeNull();
    expect(await listApiKeys(admin)).toHaveLength(0);
  });

  it("一般帳號不能替別人產生，只看得到自己的金鑰", async () => {
    const { admin, muse } = await seed();
    await createApiKey(admin, { name: "admin 自己的" });
    const museSession = (await resolveApiKey((await createApiKey(admin, { userId: muse.userId })).key, null))!.session;
    await expect(createApiKey(museSession, { userId: admin.uid })).rejects.toThrow("只有管理員");
    const mine = await listApiKeys(museSession);
    expect(mine.every((k) => k.account === "muse")).toBe(true);
  });

  it("標頭解析、禁止路徑、速度限制、KV 暫存", async () => {
    expect(apiKeyFromHeaders(new Headers({ authorization: "Bearer swk_" + "a".repeat(40) }))).toMatch(/^swk_/);
    expect(apiKeyFromHeaders(new Headers({ "x-api-key": "swk_" + "b".repeat(40) }))).toMatch(/^swk_/);
    expect(apiKeyFromHeaders(new Headers({ authorization: "Bearer service-key-xxxxxxxxxxxxxxxxxxxxxx" }))).toBeNull();
    expect(isApiKeyBlocked("/api/admin/users")).toBe(true);
    expect(isApiKeyBlocked("/api/auth/password")).toBe(true);
    expect(isApiKeyBlocked("/api/auth/api-keys")).toBe(true);
    expect(isApiKeyBlocked("/admin")).toBe(true);
    expect(isApiKeyBlocked("/api/strategy/sims")).toBe(false);
    expect(isApiKeyBlocked("/api/agent")).toBe(false);
    const kv = memKv();
    for (let i = 0; i < API_RATE_PER_MIN; i++) expect(await withinRateLimit(kv, "U1", 0)).toBe(true);
    expect(await withinRateLimit(kv, "U1", 0)).toBe(false);
    expect(await withinRateLimit(kv, "U1", 60_000)).toBe(true);

    const { admin, muse } = await seed();
    const { key, item } = await createApiKey(admin, { userId: muse.userId });
    expect(await resolveApiKey(key, kv)).not.toBeNull();
    await revokeApiKey(admin, item.id);
    expect(await resolveApiKey(key, kv)).not.toBeNull(); // 暫存期間內仍有效（最慢 60 秒生效，文件有寫）
    expect(await resolveApiKey(key, null)).toBeNull();
  });

  it("金鑰可以再顯示：本人／管理員可看、別人不行、停用後不行、舊金鑰（沒有加密全文）提示重開；清單不回傳全文", async () => {
    const { admin, muse } = await seed();
    const { key, item } = await createApiKey(admin, { name: "Muse", userId: muse.userId });
    expect(item.revealable).toBe(true);
    expect((await revealApiKey(admin, item.id)).key).toBe(key);
    const museSession = (await resolveApiKey(key, null))!.session;
    expect((await revealApiKey(museSession, item.id)).key).toBe(key);
    const own = await createApiKey(admin, { name: "admin 自己的" });
    await expect(revealApiKey(museSession, own.item.id)).rejects.toThrow("只能查看自己的金鑰");
    expect(JSON.stringify(await listApiKeys(admin))).not.toContain(key);
    await revokeApiKey(admin, item.id);
    await expect(revealApiKey(admin, item.id)).rejects.toThrow("已停用");
    expect((await listApiKeys(admin)).find((k) => k.id === item.id)?.revealable).toBe(false);
    // 加解密：同一把每次密文不同、竄改後解不開
    const a = encryptApiKey(key), b = encryptApiKey(key);
    expect(a).not.toBe(b);
    expect(decryptApiKey(a)).toBe(key);
    expect(decryptApiKey(a.slice(0, -2) + (a.endsWith("A") ? "BB" : "AA"))).toBeNull();
    expect(decryptApiKey("壞掉的")).toBeNull();
  });

  it("API 目錄的 allowed 跟權限、金鑰範圍一致", () => {
    const rw = endpointsFor(MUSE_PERMS, "rw");
    const find = (list: ReturnType<typeof endpointsFor>, m: string, p: string) => list.find((e) => e.method === m && e.path === p)!;
    expect(find(rw, "POST", "/api/strategy/sims/{id}/trade").allowed).toBe(true);
    expect(find(rw, "POST", "/api/agent/news").allowed).toBe(true);
    expect(find(rw, "GET", "/api/action-brief")).toBeUndefined(); // 沒給「今日建議」＝不列
    const ro = endpointsFor(MUSE_PERMS, "read");
    expect(find(ro, "POST", "/api/strategy/sims/{id}/trade").why).toContain("只能讀取");
    // 權限不夠的 API 直接不列（2026-12-25「有權限的人才能看到自己可以使用的功能」）
    expect(endpointsFor([PERM.MARKET, PERM.AI_CHAT], "rw").some((e) => e.method === "POST" && e.path === "/api/agent/news")).toBe(false);
    expect(endpointsFor([PERM.MARKET], "rw").some((e) => e.path.startsWith("/api/global/"))).toBe(false);
    expect(endpointsFor([PERM.MARKET, PERM.GLOBAL], "rw").some((e) => e.path === "/api/global/macro-sector")).toBe(true);
    // 目錄裡每個 API 都不在金鑰禁止路徑裡
    expect(rw.every((e) => !e.why?.includes("不能呼叫"))).toBe(true);
  });
});

describe("AI 代理問題回報看板", () => {
  beforeEach(() => setStoreForTests(new MemoryStore()));
  afterEach(() => setStoreForTests(null));

  it("回報 → 開發者標已完成 → 回報者退回 → 再完成 → 回報者確認；別人不能動", async () => {
    const muse = { uid: "U-muse", account: "muse", name: "Muse" };
    const id = await appendFeedback({ rating: "agent", category: "資料錯誤", question: "2330 收盤價不對", answer: "【預期】1045", account: "muse", name: "Muse", at: new Date().toISOString() }, muse.uid);
    await expect(agentIssueAction(id, muse, "confirm", "")).rejects.toThrow("還沒處理完");
    await updateFeedback(id, { status: "已完成", resolveNote: "改用收盤價欄位（abc123）" }, null);
    let it1 = await agentIssueAction(id, muse, "rework", "首頁還是錯");
    expect(it1.status).toBe("待處理");
    expect(it1.confirm).toBe("需重改");
    expect(it1.adminNote).toContain("首頁還是錯");
    await updateFeedback(id, { status: "已完成", resolveNote: "首頁也改了" }, null);
    it1 = await agentIssueAction(id, muse, "confirm", "驗證通過");
    expect(it1.confirm).toBe("已確認");
    await expect(agentIssueAction(id, { uid: "U-x", account: "amy", name: "Amy" }, "comment", "hi")).rejects.toThrow("只能處理");
    // Muse 換帳號後（另一個有 API 串接權限的代理帳號）可以驗證／補充舊帳號的回報，但不能代標完成
    const museNew = { uid: "U-muse2", account: "musenew", name: "MuseNew", isAgent: true };
    expect((await agentIssueAction(id, museNew, "comment", "換帳號後複驗")).adminNote).toContain("換帳號後複驗");
    await expect(agentIssueAction(id, museNew, "done", "x")).rejects.toThrow("只能處理");
  });

  it("開發者指派任務給 Muse → Muse 看得到並標完成", async () => {
    const muse = { uid: "U-muse", account: "muse", name: "Muse" };
    const id = await appendFeedback({ rating: "agent", category: "驗證任務", question: "請驗證 2330 成交量", answer: "", assignTo: "muse", account: "claude", name: "Claude（開發者）", at: new Date().toISOString() });
    const mine = await listAgentIssues(muse, { limit: 10, mine: "assigned", view: "open" });
    expect(mine.map((x) => x.id)).toEqual([id]);
    const done = await agentIssueAction(id, muse, "done", "成交量正確");
    expect(done.status).toBe("已完成");
    expect(done.resolveNote).toContain("成交量正確");
  });
});

describe("新聞輸入", () => {
  it("驗證格式、同網址同編號", () => {
    const n = parseNewsInput({ title: "t", url: "https://a.com/x?utm=1", publishedAt: "2026-12-22T09:00:00+08:00", symbols: ["2330", "2330"], sentiment: "positive" }, 0);
    expect(n.symbols).toEqual(["2330"]);
    expect(newsId(n)).toBe(newsId({ ...n, url: "https://a.com/x" }));
    expect(() => parseNewsInput({ title: "t", publishedAt: "昨天" }, 1)).toThrow("第 2 筆");
    expect(() => parseNewsInput({ title: "t", publishedAt: "2026-12-22T09:00:00Z", sentiment: "good" }, 0)).toThrow("sentiment");
  });
});
