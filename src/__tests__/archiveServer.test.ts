import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/data/kv", async () => {
  const { RuntimeKv } = await import("@/lib/data/runtimeKv");
  return { kvEnabled: true, kvBackend: "runtime-cache", redis: new RuntimeKv() };
});

const { encodeSession } = await import("@/lib/auth/sessionCookie");
const { PERM } = await import("@/lib/auth/permissions");
const { MemoryStore, setStoreForTests } = await import("@/lib/auth/store");
const { resetSystemSettingsCache, saveSystemSettings } = await import("@/lib/systemSettings");
const apiLog = await import("@/lib/archive/apiLog");
const gas = await import("@/lib/archive/gasClient");
const { addVersion, normalizeVersion, readVersions } = await import("@/lib/archive/versionLog");
const { queryLogs } = await import("@/lib/archive/logsQuery");
const { runArchive } = await import("@/lib/archive/archiveJob");
const { maybeDispatchAutoFix, AUTO_FIX_LOCK_KEY } = await import("@/lib/autoFix/dispatch");
const { redis } = await import("@/lib/data/kv");
const logsRoute = await import("@/app/api/agent/logs/route");
const systemRoute = await import("@/app/api/agent/system/route");
const archiveRoute = await import("@/app/api/cron/archive/route");
const versionRoute = await import("@/app/api/cron/version-log/route");
const dbRoute = await import("@/app/api/admin/db/route");

const cookieFor = (perms: number[], uid = "U1", acc = "amy") =>
  `sw_session=${encodeSession({ t: "t", sid: "s", uid, acc, name: acc, perms: perms as never, strategy: "", mcp: false, chk: Date.now() })}`;
const req = (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) =>
  new NextRequest(`https://x.test${url}`, { method: init.method ?? "GET", headers: init.headers, body: init.body ? JSON.stringify(init.body) : undefined });

/** 假的紀錄庫：把 append 的列收起來 */
function fakeArchive() {
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  vi.stubEnv("ARCHIVE_GAS_URL", "https://script.google.com/macros/s/x/exec");
  vi.stubEnv("ARCHIVE_GAS_SECRET", "sec");
  vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
    const b = JSON.parse(init.body) as { op: string; table?: string; rows?: Array<Record<string, unknown>>; secret: string };
    if (b.secret !== "sec") return new Response(JSON.stringify({ success: false, message: "驗證失敗" }));
    let data: unknown;
    if (b.op === "append") {
      const t = (tables[b.table!] ??= []);
      let added = 0, skipped = 0;
      for (const r of b.rows!) {
        if (t.some((x) => x.Uid === r.Uid)) skipped++;
        else (t.push(r), added++);
      }
      data = { added, skipped };
    } else if (b.op === "read") data = (tables[b.table!] ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)])));
    else if (b.op === "status") data = { limit: 10_000_000, usedCells: 1000, percent: 0.01, sheets: [], lastBackup: null, backupMaxAgeHours: 48 };
    else if (b.op === "backup") data = { name: "bk", url: "https://d", at: 1, atText: "t" };
    return new Response(JSON.stringify({ success: true, data }));
  });
  return tables;
}

const CS = "cron-secret-at-least-24-chars-long";
const SVC = "service-key-at-least-24-chars-long";

describe("紀錄庫伺服器端", () => {
  beforeEach(async () => {
    setStoreForTests(new MemoryStore());
    resetSystemSettingsCache();
    await saveSystemSettings({ autoFixEnabled: false, apiKeysEnabled: true }, "測試", "t");
    await redis!.del(AUTO_FIX_LOCK_KEY);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); setStoreForTests(null); });

  it("沒設定紀錄庫時安靜略過", async () => {
    expect(gas.archiveConfigured()).toBe(false);
    expect(await gas.archiveAppend("ApiLog", [{ Uid: "a" }])).toBeNull();
    expect((await runArchive()).configured).toBe(false);
  });

  it("API 呼叫紀錄：查詢字串遮掉祕密參數、寫進 Redis 當天清單", async () => {
    const e = apiLog.buildApiLogEntry({ keyLast4: "ab12", account: "muse", userId: "U9", method: "GET", path: "/api/x", search: "?symbol=2330&token=abc", ip: "1.2.3.4", ua: "ua", now: new Date("2026-12-20T02:00:00Z") });
    expect(e.query).toBe("symbol=2330&token=••••");
    expect(e.day).toBe("2026-12-20");
    await apiLog.recordApiCall(e);
    await apiLog.recordApiCall({ ...e, userId: "U8" });
    expect(await apiLog.readApiLogDay("2026-12-20")).toHaveLength(2);
  });

  it("版本紀錄：驗證格式、同 commit 只記一次、寫進紀錄庫", async () => {
    const tables = fakeArchive();
    expect(normalizeVersion({ commit: "zzz", title: "x" })).toBeNull();
    const v = normalizeVersion({ commit: "ABCDEF1234", title: "[auto-fix] 修正價格", body: "內文", issueIds: ["FB1", "FB2"], testResult: "tsc、vitest 通過" })!;
    expect(v).toMatchObject({ commit: "abcdef1234", source: "auto-fix", issueIds: "FB1,FB2" });
    expect(await addVersion(v)).toEqual({ added: true, archived: true });
    expect(await addVersion(v)).toMatchObject({ added: false });
    expect((await readVersions()).filter((x) => x.commit === "abcdef1234")).toHaveLength(1);
    expect(tables.VersionLog).toHaveLength(1);
  });

  it("/api/cron/version-log 要 CRON_SECRET 或服務金鑰；都沒設定就拒絕", async () => {
    const body = { commit: "1234567", title: "手動更新" };
    vi.stubEnv("CRON_SECRET", "");
    vi.stubEnv("SERVICE_API_KEY", "");
    expect((await versionRoute.POST(req("/api/cron/version-log", { method: "POST", body }))).status).toBe(503);
    vi.stubEnv("SERVICE_API_KEY", SVC);
    const viaKey = await versionRoute.POST(req("/api/cron/version-log", { method: "POST", headers: { authorization: `Bearer ${SVC}` }, body: { commit: "7654321", title: "服務金鑰" } }));
    expect(viaKey.status).toBe(200);
    vi.stubEnv("CRON_SECRET", CS);
    expect((await versionRoute.POST(req("/api/cron/version-log", { method: "POST", body }))).status).toBe(401);
    const ok = await versionRoute.POST(req("/api/cron/version-log", { method: "POST", headers: { authorization: `Bearer ${CS}` }, body }));
    expect(ok.status).toBe(200);
    expect((await versionRoute.POST(req("/api/cron/version-log", { method: "POST", headers: { authorization: `Bearer ${CS}` }, body: { commit: "no" } }))).status).toBe(400);
  });

  it("/api/agent/logs：參數檢查；一般帳號只看自己的 API 紀錄，管理員與服務金鑰看全部；用量只有管理員", async () => {
    const e = apiLog.buildApiLogEntry({ keyLast4: "ab12", account: "muse", userId: "U1", method: "GET", path: "/api/a", search: "", ip: "", ua: "", now: new Date("2026-12-21T02:00:00Z") });
    await apiLog.recordApiCall(e);
    await apiLog.recordApiCall({ ...e, userId: "U2", account: "other" });
    const get = async (qs: string, cookie?: string) => {
      const res = await logsRoute.GET(req(`/api/agent/logs?from=2026-12-21&to=2026-12-21&${qs}`, { headers: cookie ? { cookie } : {} }));
      return { status: res.status, body: await res.json() };
    };
    expect((await get("kind=nope")).status).toBe(400);
    expect((await logsRoute.GET(req("/api/agent/logs?kind=api&from=2026-13"))).status).toBe(400);
    expect((await get("kind=api", cookieFor([PERM.API]))).body.count).toBe(1);
    expect((await get("kind=api", cookieFor([PERM.ADMIN]))).body.count).toBe(2);
    expect((await get("kind=api")).body.count).toBe(2); // 無登入身分＝服務金鑰（proxy 已驗證）
    expect((await get("kind=usage", cookieFor([PERM.API]))).body.count).toBe(0);
  });

  it("queryLogs 超過 Redis 保留期的 API 紀錄改讀紀錄庫", async () => {
    const tables = fakeArchive();
    tables.ApiLog = [{ Uid: "old-0", Day: "2020-01-01", Path: "/old" }];
    const r = await queryLogs("api", { from: "2020-01-01", to: "2020-01-02", limit: 10 }, { all: true });
    expect(r.source).toContain("archive");
    expect(r.items).toHaveLength(1);
  });

  it("每日歸檔：寫進紀錄庫、重跑不重複、今天不歸檔", async () => {
    const tables = fakeArchive();
    const e = apiLog.buildApiLogEntry({ keyLast4: "ab12", account: "muse", userId: "U1", method: "GET", path: "/api/a", search: "", ip: "", ua: "", now: new Date("2026-12-19T02:00:00Z") });
    await apiLog.recordApiCall(e);
    await redis!.rpush("data:discrepancy:v1:2026-12-19", JSON.stringify({ symbol: "2330", field: "收盤價", sources: { twse: 1045, yahoo: 1050 }, note: "差 5 元" }));
    const now = new Date("2026-12-21T05:00:00Z");
    const r = await runArchive({ now, days: ["2026-12-19", "2026-12-21"] });
    expect(r.results.map((x) => x.day)).toEqual(["2026-12-19"]);
    expect(r.results[0].counts.ApiLog).toEqual({ added: 1, skipped: 0 });
    expect(tables.DataDiscrepancy[0]).toMatchObject({ Symbol: "2330", Field: "收盤價" });
    const again = await runArchive({ now, days: ["2026-12-19"] });
    expect(again.results[0].counts.ApiLog).toEqual({ added: 0, skipped: 1 });
  });

  it("/api/cron/archive 要 CRON_SECRET 或服務金鑰；太短的不算；未設定紀錄庫回說明", async () => {
    vi.stubEnv("CRON_SECRET", "cs");
    vi.stubEnv("SERVICE_API_KEY", "");
    expect((await archiveRoute.GET(req("/api/cron/archive", { headers: { authorization: "Bearer cs" } }))).status).toBe(503);
    vi.stubEnv("SERVICE_API_KEY", SVC);
    expect((await archiveRoute.GET(req("/api/cron/archive"))).status).toBe(401);
    const ok = await archiveRoute.GET(req("/api/cron/archive", { headers: { authorization: `Bearer ${SVC}` } }));
    expect(await ok.json()).toMatchObject({ ok: true, configured: false });
  });

  it("/api/admin/db 只有系統管理員；POST 備份", async () => {
    fakeArchive();
    const get = (cookie?: string) => dbRoute.GET(req("/api/admin/db", { headers: cookie ? { cookie } : {} }));
    expect((await get()).status).toBe(403);
    expect((await get(cookieFor([PERM.API]))).status).toBe(403);
    const ok = await (await get(cookieFor([PERM.ADMIN]))).json();
    expect(ok.archive).toMatchObject({ configured: true, status: { usedCells: 1000 } });
    expect(ok.redis.limitBytes).toBe(250 * 1024 * 1024);
    expect((await dbRoute.POST(req("/api/admin/db", { method: "POST", headers: { cookie: cookieFor([PERM.API]) } }))).status).toBe(403);
    const b = await dbRoute.POST(req("/api/admin/db", { method: "POST", headers: { cookie: cookieFor([PERM.ADMIN]) } }));
    expect((await b.json()).backup.name).toBe("bk");
  });

  it("/api/agent/system 回開關狀態", async () => {
    await saveSystemSettings({ autoFixEnabled: true }, "老闆", "t");
    const j = await (await systemRoute.GET(req("/api/agent/system"))).json();
    expect(j).toMatchObject({ apiKeysEnabled: true, autoFixEnabled: true });
    expect(j).not.toHaveProperty("updatedBy");
  });

  it("自動修改觸發：開關關閉不觸發；打開後 20 分鐘內只觸發一次；失敗釋放鎖", async () => {
    expect(await maybeDispatchAutoFix()).toBe("disabled");
    await saveSystemSettings({ autoFixEnabled: true }, "老闆", "t");
    expect(await maybeDispatchAutoFix()).toBe("not-configured");
    vi.stubEnv("GITHUB_DISPATCH_TOKEN", "tok");
    vi.stubEnv("GITHUB_REPO", "OMG8787/StockWeb");
    const calls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => { calls.push({ url, body: init.body }); return new Response(null, { status: 204 }); });
    expect(await maybeDispatchAutoFix()).toBe("dispatched");
    expect(await maybeDispatchAutoFix()).toBe("locked");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.github.com/repos/OMG8787/StockWeb/dispatches");
    expect(JSON.parse(calls[0].body)).toEqual({ event_type: "agent-issue" });
    await redis!.del(AUTO_FIX_LOCK_KEY);
    vi.stubGlobal("fetch", async () => new Response("no", { status: 403 }));
    expect(await maybeDispatchAutoFix()).toBe("failed");
    expect(await redis!.get(AUTO_FIX_LOCK_KEY)).toBeNull();
  });
});
