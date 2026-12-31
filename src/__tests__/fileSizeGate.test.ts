import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 檔案行數閘門（2026-12-31 拆完 universe／twse／tpex／WatchlistTable／ask／indicatorCatalog／catalog 後加上）：
 * 原始檔（不含測試）超過 MAX_LINES 行就擋，提醒先拆職責或把純資料搬到獨立檔（CLAUDE.md 規則九第 1、6 點）。
 * 真的不該拆的檔才加進 EXCEPTIONS 並寫原因。
 */
const MAX_LINES = 800;
const EXCEPTIONS: Record<string, string> = {};

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe("檔案行數閘門", () => {
  it(`src 原始檔都不超過 ${MAX_LINES} 行`, () => {
    const root = path.resolve(process.cwd(), "src");
    const over = sourceFiles(root)
      .map((f) => ({ f: path.relative(process.cwd(), f).replace(/\\/g, "/"), n: fs.readFileSync(f, "utf8").split("\n").length }))
      .filter((x) => x.n > MAX_LINES && !(x.f in EXCEPTIONS))
      .map((x) => `${x.f}（${x.n} 行）`);
    expect(over, `超過 ${MAX_LINES} 行，請先拆檔（純資料搬獨立檔、職責分開）：`).toEqual([]);
  });
});
