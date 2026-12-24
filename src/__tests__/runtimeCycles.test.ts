import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 循環依賴閘門（2026-12-24 專案盤點）：只算「執行期的靜態匯入」，純型別匯入與動態 import() 不算
 * （前者編譯後消失、後者是刻意用來斷開載入期循環）。已知的循環列在 KNOWN，新增循環就會失敗；
 * 解掉一組時把它從 KNOWN 拿掉。說明見 docs/PROJECT-ISSUES.md。
 */
const SRC = path.resolve(import.meta.dirname, "..");
const KNOWN = [["lib/auth/store.ts", "lib/data/durableKv.ts", "lib/data/kv.ts"]];

const rel = (f: string) => path.relative(SRC, f).replace(/\\/g, "/");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" || e.name === "__fixtures__" ? [] : sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

function resolveSpec(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  return [base + ".ts", base + ".tsx", path.join(base, "index.ts"), path.join(base, "index.tsx")].find((p) => existsSync(p)) ?? null;
}

export function runtimeSpecs(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/^(?:import|export)\s+(?!type\b)([^;"']*?)\s*from\s*["']([^"']+)["']/gm)) {
    const names = m[1].match(/^\{([\s\S]*)\}$/)?.[1].split(",").map((x) => x.trim()).filter(Boolean);
    if (names && names.length > 0 && names.every((n) => n.startsWith("type "))) continue;
    out.push(m[2]);
  }
  for (const m of code.matchAll(/^import\s*["']([^"']+)["']/gm)) out.push(m[1]);
  return out;
}

function stronglyConnected(graph: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const out: string[][] = [];
  const visit = (v: string) => {
    index.set(v, index.size);
    low.set(v, index.get(v)!);
    stack.push(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (stack.includes(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const group = stack.splice(stack.indexOf(v));
    if (group.length > 1) out.push(group.sort());
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

describe("執行期循環依賴閘門", () => {
  it("純型別匯入與動態 import 不算，一般匯入、副作用匯入、轉匯出都算", () => {
    const code = `import type { A } from "./a";\nimport { type B } from "./b";\nimport { c, type C } from "./c";\nimport {\n  d,\n} from "./d";\nexport * from "./e";\nimport "./f";\nconst x = await import("./g");`;
    expect(runtimeSpecs(code)).toEqual(["./c", "./d", "./e", "./f"]);
  });

  it("沒有新增循環（已知的列在 KNOWN）", () => {
    const files = sources(SRC);
    expect(files.length).toBeGreaterThan(400);
    const graph = new Map(files.map((f) => [rel(f), runtimeSpecs(readFileSync(f, "utf8").replace(/\r\n/g, "\n")).map((s) => resolveSpec(f, s)).filter((x): x is string => !!x).map(rel)]));
    expect(stronglyConnected(graph)).toEqual(KNOWN);
  });
});
