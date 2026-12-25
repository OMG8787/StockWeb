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

describe("手冊內文逐行依權限過濾", async () => {
  const { visibleBody, visibleManual } = await import("@/lib/help/manualAccess");
  const { PERM } = await import("@/lib/auth/permissions");
  it("沒權限的行拿掉、有權限的行去掉標記", () => {
    const body = "開頭\n[[/news]]- 新聞\n[[/highlights]]- 焦點";
    expect(visibleBody(body, [PERM.HIGHLIGHTS])).toBe("開頭\n- 焦點");
    expect(visibleBody(body, undefined)).toBe("開頭\n- 新聞\n- 焦點");
  });
  it("只有基本行情的帳號：網站導覽不提今日建議、模擬倉，且全手冊沒有殘留標記", () => {
    const m = visibleManual([PERM.MARKET]);
    const overview = m.find((s) => s.id === "overview")!;
    expect(overview.body).not.toContain("今日建議");
    expect(overview.body).not.toContain("模擬倉");
    expect(m.every((s) => !s.body.includes("[["))).toBe(true);
    expect(visibleManual(undefined).every((s) => !s.body.includes("[["))).toBe(true);
  });
});
