import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "@/lib/navItems";
import { PERM, PERMISSION_LIST, ROUTE_RULES, UNLISTED_NEED, routeAccess } from "@/lib/auth/permissions";

/**
 * 2026-12-25 權限拆分的保護網：每個頁面與 API 都要在 permissions.ts 登記需要哪個權限。
 * 沒登記的路徑只有最高管理員能用——新增功能忘了登記，這個測試會列出來（不會默默開放給所有人）。
 */
function routes(dir: string, file: string, base = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      const seg = name.startsWith("(") ? "" : "/" + name.replace(/^\[\.*([^\]]+)\]$/, "x");
      out.push(...routes(full, file, base + seg));
    } else if (name === file) out.push(base || "/");
  }
  return out;
}

const APP = join(process.cwd(), "src", "app");

describe("每個頁面與 API 都有登記權限", () => {
  it("頁面", () => {
    const pages = routes(APP, "page.tsx").filter((p) => !p.startsWith("/api"));
    const unlisted = pages.filter((p) => {
      const a = routeAccess(p);
      return a.kind === "user" && a.need === UNLISTED_NEED;
    });
    expect(unlisted).toEqual([]);
  });

  it("API（排程 /api/cron 是公開的、用排程密鑰驗證）", () => {
    const apis = routes(join(APP, "api"), "route.ts").map((p) => "/api" + p);
    const unlisted = apis.filter((p) => {
      const a = routeAccess(p);
      return a.kind === "user" && a.need === UNLISTED_NEED;
    });
    expect(unlisted).toEqual([]);
  });

  it("導覽列每一頁都對應到一個非管理員也能被授予的權限", () => {
    for (const item of NAV_ITEMS) {
      for (const href of [item.href, ...(item.children?.map((c) => c.href) ?? [])]) {
        const a = routeAccess(href);
        expect(a.kind === "user" && a.need.every((c) => c !== PERM.SUPER_ADMIN), href).toBe(true);
      }
    }
  });

  it("規則裡用到的權限都在權限清單上（管理頁才勾得到）", () => {
    const known = new Set(PERMISSION_LIST.map((p) => p.code));
    for (const r of ROUTE_RULES) for (const c of r.need) expect(known.has(c), String(c)).toBe(true);
  });
});
