import { describe, expect, it } from "vitest";
import { aiDataAccess } from "@/lib/ai/aiPermissions";
import { PERM, parsePerms } from "@/lib/auth/permissions";

describe("AI 參考資料依帳號權限", () => {
  it("不給權限（評測、排程）＝全部附", () => {
    const a = aiDataAccess(undefined);
    expect([a.market, a.global, a.marketHeat, a.news, a.action]).toEqual([true, true, true, true, true]);
    expect(a.deniedNote).toBe("");
  });
  it("只有基本行情＋AI 問答：總經、新聞、今日建議都不附，並告訴 AI 要照實說明", () => {
    const a = aiDataAccess([PERM.MARKET, PERM.AI_CHAT]);
    expect(a.market).toBe(true);
    expect([a.global, a.marketHeat, a.news, a.action]).toEqual([false, false, false, false]);
    expect(a.deniedNote).toContain("「全球市場」");
    expect(a.deniedNote).toContain("不可自己推測或編造");
  });
  it("舊帳號（拆分前的行情瀏覽＋今日建議）功能不變", () => {
    const a = aiDataAccess(parsePerms("30,31,32"));
    expect([a.market, a.global, a.marketHeat, a.news, a.action]).toEqual([true, true, true, true, true]);
  });
  it("最高管理員不受限制", () => {
    expect(aiDataAccess([PERM.SUPER_ADMIN]).deniedNote).toBe("");
  });
});
