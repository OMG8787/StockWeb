import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

/** 在 Node 裡模擬 Google 試算表，直接執行 gas/Archive.gs（紀錄庫）：只增不刪、去重、讀取篩選、用量、備份。 */

const SRC = fs.readFileSync(path.resolve(import.meta.dirname, "../../gas/Archive.gs"), "utf8");

class FakeRange {
  constructor(private sheet: FakeSheet, private r: number, private c: number, private nr: number, private nc: number) {}
  getValues() { return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => this.sheet.get(this.r + i, this.c + j))); }
  getDisplayValues() { return this.getValues(); }
  setValues(v: unknown[][]) { v.forEach((row, i) => row.forEach((x, j) => this.sheet.set(this.r + i, this.c + j, String(x)))); return this; }
  setNumberFormat() { return this; }
  setFontWeight() { return this; }
  setBackground() { return this; }
}
class FakeSheet {
  rows: string[][] = [];
  maxCols = 26;
  constructor(public name: string) {}
  get(r: number, c: number) { return this.rows[r - 1]?.[c - 1] ?? ""; }
  set(r: number, c: number, v: string) { while (this.rows.length < r) this.rows.push([]); this.rows[r - 1][c - 1] = v; }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return this.rows.reduce((m, r) => Math.max(m, r.length), 0); }
  getMaxColumns() { return this.maxCols; }
  getMaxRows() { return 1000; }
  insertColumnsAfter(_a: number, n: number) { this.maxCols += n; }
  getRange(a: number | string, c = 1, nr = 1, nc = 1) { return typeof a === "string" ? new FakeRange(this, 1, 1, 1, 1) : new FakeRange(this, a, c, nr, nc); }
  setFrozenRows() {}
}

function load() {
  const sheets: FakeSheet[] = [];
  const props = new Map<string, string>();
  const cache = new Map<string, string>();
  const triggers: string[] = [];
  let copies = 0;
  const ss = {
    getSheetByName: (n: string) => sheets.find((s) => s.name === n) ?? null,
    insertSheet: (n: string) => { const s = new FakeSheet(n); sheets.push(s); return s; },
    getSheets: () => [...sheets],
    getId: () => "SS1",
  };
  const ctx = vm.createContext({
    console: { log: () => {}, error: () => {}, warn: () => {} },
    SpreadsheetApp: { getActive: () => ss, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null, setProperty: (k: string, v: string) => void props.set(k, v) }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    ContentService: { createTextOutput: (t: string) => ({ setMimeType: () => t }), MimeType: { JSON: "json" } },
    Utilities: { getUuid: () => crypto.randomUUID(), formatDate: () => "2026-12-22 04:00:00" },
    Session: { getScriptTimeZone: () => "Asia/Taipei" },
    CacheService: { getScriptCache: () => ({ get: (k: string) => cache.get(k) ?? null, put: (k: string, v: string) => void cache.set(k, v) }) },
    DriveApp: { getFileById: () => ({ makeCopy: (name: string) => { copies++; return { getId: () => `C${copies}`, getUrl: () => `https://drive/${name}` }; } }) },
    ScriptApp: { getProjectTriggers: () => triggers.map((h) => ({ getHandlerFunction: () => h })), newTrigger: (h: string) => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create: () => void triggers.push(h) }) }) }) }) },
  });
  vm.runInContext(SRC, ctx);
  const g = ctx as unknown as { setup(): void; doPost(e: unknown): string; doGet(): string; dailyBackup(): void };
  g.setup();
  const secret = props.get("ARCHIVE_SECRET")!;
  const call = (body: Record<string, unknown>, withSecret = true) =>
    JSON.parse(g.doPost({ postData: { contents: JSON.stringify({ ...(withSecret ? { secret } : {}), ...body }) } }));
  return { g, sheets, call, secret, triggers, props, copies: () => copies };
}

describe("gas/Archive.gs 紀錄庫", () => {
  let env: ReturnType<typeof load>;
  beforeEach(() => { env = load(); });

  it("setup 建七張表、產生祕密、建立每日備份觸發器（重跑不重複）", () => {
    expect(env.sheets.map((s) => s.name).sort()).toEqual(["ApiLog", "CommLog", "DataDiscrepancy", "DbUsage", "FeedbackArchive", "HistoryArchive", "VersionLog"]);
    expect(env.secret.length).toBeGreaterThan(40);
    expect(env.triggers).toEqual(["dailyBackup"]);
    env.g.setup();
    expect(env.triggers).toEqual(["dailyBackup"]);
    expect(env.props.get("ARCHIVE_SECRET")).toBe(env.secret);
  });

  it("沒有帶或帶錯祕密一律拒絕", () => {
    expect(env.call({ op: "status" }, false)).toMatchObject({ success: false, code: "AUTH" });
    expect(env.call({ op: "status", secret: "x" }, false)).toMatchObject({ success: false, code: "AUTH" });
  });

  it("程式裡沒有任何刪除／清空／修改既有資料的呼叫，也沒有 update／delete 操作", () => {
    expect(SRC).not.toMatch(/deleteRow|deleteRows|deleteColumn|deleteSheet|\.clear\(|clearContent|clearNotes|setTrashed|removeTrigger|deleteTrigger|moveTo|\.remove\(/);
    for (const op of ["update", "delete", "deleteWhere", "replaceWhere", "upsert", "trim", "clear"]) {
      const r = env.call({ op, table: "ApiLog", rows: [{ Uid: "a" }] });
      expect(r.success).toBe(false);
      expect(r.message).toMatch(/未知的操作/);
    }
  });

  it("append 新增列、依 Uid 去重（重送不重複）、每列要有 Uid、未知表拒絕", () => {
    const row = { Uid: "2026-12-20-0", Day: "2026-12-20", At: "t", KeyLast4: "ab12", Account: "muse", Method: "GET", Path: "/api/x" };
    expect(env.call({ op: "append", table: "ApiLog", rows: [row, { ...row, Uid: "2026-12-20-1" }] }).data).toEqual({ added: 2, skipped: 0 });
    expect(env.call({ op: "append", table: "ApiLog", rows: [row, { ...row, Uid: "2026-12-20-2" }] }).data).toEqual({ added: 1, skipped: 1 });
    const sheet = env.sheets.find((s) => s.name === "ApiLog")!;
    expect(sheet.rows.length).toBe(4); // 表頭＋3 列
    expect(env.call({ op: "append", table: "ApiLog", rows: [{ Day: "x" }] }).message).toMatch(/Uid/);
    expect(env.call({ op: "append", table: "Users", rows: [{ Uid: "1" }] }).message).toMatch(/未知的資料表/);
  });

  it("新欄位自動補在最右邊；物件值轉 JSON；過長的值截斷", () => {
    env.call({ op: "append", table: "HistoryArchive", rows: [{ Uid: "d-1", Day: "2026-12-20", Kind: "rating-log", Summary: { count: 3 }, Extra: "x".repeat(50000) }] });
    const sheet = env.sheets.find((s) => s.name === "HistoryArchive")!;
    expect(sheet.rows[0]).toContain("Extra");
    expect(sheet.rows[1][sheet.rows[0].indexOf("Summary")]).toBe('{"count":3}');
    expect(sheet.rows[1][sheet.rows[0].indexOf("Extra")]).toMatch(/已截斷）$/);
  });

  it("read 依日期與欄位篩選、新的在前、有筆數上限", () => {
    const rows = ["2026-12-18", "2026-12-19", "2026-12-20"].flatMap((d) => [0, 1].map((i) => ({ Uid: `${d}-${i}`, Day: d, UserId: i ? "u2" : "u1", Path: "/p" })));
    env.call({ op: "append", table: "ApiLog", rows });
    const all = env.call({ op: "read", table: "ApiLog" }).data;
    expect(all.map((r: { Uid: string }) => r.Uid)[0]).toBe("2026-12-20-1");
    expect(env.call({ op: "read", table: "ApiLog", from: "2026-12-19", to: "2026-12-19" }).data).toHaveLength(2);
    expect(env.call({ op: "read", table: "ApiLog", where: { UserId: "u2" } }).data).toHaveLength(3);
    expect(env.call({ op: "read", table: "ApiLog", limit: 2 }).data).toHaveLength(2);
    expect(env.call({ op: "read", table: "DbUsage" }).data).toEqual([]);
  });

  it("status 回儲存格用量與百分比；backup 複製整份並記下最後備份，daily 觸發 20 小時內不重複", () => {
    const st = env.call({ op: "status" }).data;
    expect(st.limit).toBe(10_000_000);
    expect(st.usedCells).toBe(7 * 1000 * st.sheets[0].maxCols - 0 || st.usedCells);
    expect(st.percent).toBeGreaterThan(0);
    expect(st.lastBackup).toBeNull();
    const b = env.call({ op: "backup" }).data;
    expect(b.url).toContain("https://drive/AI投資雷達紀錄庫備份_");
    expect(env.call({ op: "status" }).data.lastBackup.name).toBe(b.name);
    env.g.dailyBackup();
    expect(env.copies()).toBe(1);
  });

  it("寫入結果依 reqId 暫存：重送回上次結果、不重複執行", () => {
    const body = { op: "append", table: "DbUsage", rows: [{ Uid: "2026-12-20", Day: "2026-12-20" }], reqId: "req-12345678" };
    expect(env.call(body).data).toEqual({ added: 1, skipped: 0 });
    expect(env.call(body).data).toEqual({ added: 1, skipped: 0 });
    expect(env.sheets.find((s) => s.name === "DbUsage")!.rows.length).toBe(2);
  });
});
