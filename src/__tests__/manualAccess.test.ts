import { describe, expect, it } from "vitest";
import { MANUAL } from "@/lib/help/manual";
import { canSeeManualSection } from "@/lib/help/manualAccess";
import { PERM } from "@/lib/auth/permissions";

const ids = (perms: number[] | undefined) => MANUAL.filter((s) => canSeeManualSection(s, perms)).map((s) => s.id);

describe("操作手冊章節依權限（2026-12-25）", () => {
  it("不給權限＝全部", () => expect(ids(undefined).length).toBe(MANUAL.length));
  it("只有基本行情：看不到全球市場、策略、API；通用章節照常", () => {
    const v = ids([PERM.MARKET]);
    expect(v).toContain("terms");
    expect(v).toContain("limits");
    expect(v).toContain("highlights-search"); // 連結含 /search
    expect(v).not.toContain("global-markets");
    expect(v).not.toContain("backtest");
    expect(v).not.toContain("api");
    expect(v).not.toContain("linked-accounts");
  });
  it("有全球市場、API 串接就看得到對應章節", () => {
    const v = ids([PERM.MARKET, PERM.GLOBAL, PERM.API]);
    expect(v).toContain("global-markets");
    expect(v).toContain("api");
  });
});
