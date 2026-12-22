import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/data/kv", async () => {
  const { RuntimeKv } = await import("@/lib/data/runtimeKv");
  return { kvEnabled: true, redis: new RuntimeKv() };
});

const { DEFAULT_SYSTEM_SETTINGS, getSystemSettings, resetSystemSettingsCache, saveSystemSettings } = await import("@/lib/systemSettings");

describe("系統開關", () => {
  beforeEach(() => resetSystemSettingsCache());

  it("沒存過＝預設（API 開、自動修改關）", async () => {
    expect(DEFAULT_SYSTEM_SETTINGS.apiKeysEnabled).toBe(true);
    expect(DEFAULT_SYSTEM_SETTINGS.autoFixEnabled).toBe(false);
    expect((await getSystemSettings(0)).apiKeysEnabled).toBe(true);
  });

  it("只改送來的欄位、記下誰改的；之後讀到新值", async () => {
    const r = await saveSystemSettings({ apiKeysEnabled: false }, "老闆", "2026-12-22 16:30:00");
    expect(r).toMatchObject({ apiKeysEnabled: false, autoFixEnabled: false, updatedBy: "老闆" });
    resetSystemSettingsCache();
    expect((await getSystemSettings(0)).apiKeysEnabled).toBe(false);
    const r2 = await saveSystemSettings({ autoFixEnabled: true, apiKeysEnabled: "yes" as unknown as boolean }, "老闆", "2026-12-22 16:31:00");
    expect(r2).toMatchObject({ apiKeysEnabled: false, autoFixEnabled: true }); // 非布林值不採用
  });
});
