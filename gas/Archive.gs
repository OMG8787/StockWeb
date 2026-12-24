// ============================================================
// AI投資雷達「紀錄庫」（Google Apps Script，綁在一份「新的」Google 試算表上）
//
// 用途（2026-12-22 使用者：「存進歷史數據跟回饋資料…API 使用等紀錄也需要，API 沒有刪除功能所以不能刪除紀錄…
//        資料庫要有紀錄資料庫用量、備份等能力」）：
//   Next.js（Vercel）每天把前一天的 API 呼叫紀錄、回饋、歷史數據摘要、資料差異、資料庫用量、每一版的更新紀錄
//   批次寫進這份試算表，永久保存；需要時再讀回來（API 與網站「版本紀錄」頁）。
//
// 設計原則：
//   1. 只增不刪：只提供 append（新增列）、read、status、backup。**沒有 update／delete／clear，
//      程式裡也沒有任何刪列、清空、刪表的呼叫**（src/__tests__/archiveGasScript.test.ts 會檢查）。
//   2. 這份不是主資料庫：主資料庫是 Upstash Redis；試算表很慢（讀寫要數秒），所以只當紀錄庫與備份，
//      不放在任何使用者請求的路徑上（伺服器端只在每日歸檔、版本紀錄、資料庫頁用到）。
//   3. 寫入可以重送：有「去重鍵」的表（Uid 欄）遇到已存在的鍵就略過，歸檔工作重跑不會產生重複列。
//   4. 只接受帶正確 ARCHIVE_SECRET 的請求（setup 時自動產生，貼到 Vercel 的 ARCHIVE_GAS_SECRET）。
//
// 部署步驟見 docs/自動修改發布設定.md。
// ============================================================

const ARCHIVE_PROTOCOL = 1;
const ARCHIVE_CELL_LIMIT = 10000000;          // Google 試算表每個檔案最多 1,000 萬個儲存格（含空白）
const ARCHIVE_BACKUP_MAX_AGE_HOURS = 48;
const ARCHIVE_READ_MAX = 5000;
const ARCHIVE_APPEND_MAX = 2000;              // 一次最多新增幾列
const ARCHIVE_REPLAY_TTL_SEC = 600;
const ARCHIVE_REPLAY_MAX_CHARS = 90000;

// 工作表與欄位；dedupe＝true 的表以 Uid 欄去重（同一個 Uid 只會寫一次）
const ARCHIVE_TABLES = {
    // 每次 API 金鑰呼叫（時間、金鑰末 4 碼、帳號、方法、路徑、查詢摘要、IP、UA）
    ApiLog: { dedupe: true, cols: ['Uid', 'Day', 'At', 'KeyLast4', 'Account', 'UserId', 'Method', 'Path', 'Query', 'Ip', 'Ua'] },
    // 代理與開發者的往來（請求與回應內容）
    CommLog: { dedupe: true, cols: ['Uid', 'Day', 'At', 'Actor', 'Account', 'Name', 'Method', 'Path', 'Query', 'Status', 'Request', 'Response'] },
    // 每一版更新（commit、標題、說明、來源 auto-fix／手動、相關回報 ID、測試結果）
    VersionLog: { dedupe: true, cols: ['Uid', 'Day', 'At', 'Commit', 'Title', 'Body', 'Source', 'IssueIds', 'TestResult', 'Author'] },
    // Feedback 表的每日快照（含 AI 代理回報）
    FeedbackArchive: { dedupe: true, cols: ['Uid', 'Day', 'Id', 'At', 'Rating', 'Category', 'Status', 'Confirm', 'Account', 'Name', 'Symbol', 'Page', 'Model', 'Question', 'Answer', 'Reason', 'ResolveNote', 'AdminNote'] },
    // 評等紀錄、推薦紀錄、AI 模擬組合的每日快照摘要（Summary＝JSON）
    HistoryArchive: { dedupe: true, cols: ['Uid', 'Day', 'Kind', 'Summary'] },
    // 多來源資料差異（agent 比對證交所／Yahoo／網站資料時寫下的）
    DataDiscrepancy: { dedupe: true, cols: ['Uid', 'Day', 'At', 'Symbol', 'Field', 'Sources', 'Note', 'Severity', 'Raw'] },
    // 每日資料庫用量
    DbUsage: { dedupe: true, cols: ['Uid', 'Day', 'At', 'RedisKeys', 'RedisBytes', 'RedisLimitBytes', 'SheetCells', 'SheetPercent', 'Note'] }
};

// ============================================================
// 進入點
// ============================================================
function doGet() {
    return archiveJson_({ success: true, data: 'StockRadar 紀錄庫運作中（只增不刪）', v: ARCHIVE_PROTOCOL });
}

function doPost(e) {
    let req;
    try {
        req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    } catch (err) {
        return archiveJson_({ success: false, message: '請求格式錯誤' });
    }

    const secret = PropertiesService.getScriptProperties().getProperty('ARCHIVE_SECRET');
    if (!secret || String(req.secret || '') !== secret) return archiveJson_({ success: false, message: '驗證失敗', code: 'AUTH' });

    const op = String(req.op || '');
    const writing = op === 'append' || op === 'backup';
    const reqId = /^[A-Za-z0-9_-]{8,64}$/.test(String(req.reqId || '')) ? String(req.reqId) : '';
    const lock = writing ? LockService.getScriptLock() : null;
    try {
        if (lock) lock.waitLock(20000);
        // Google 回結果的網址只能讀一次：結果遺失後用同一個 reqId 重送，直接拿上次的結果、不重複執行
        if (reqId && writing) {
            const hit = archiveReplayGet_(reqId);
            if (hit) return archiveRaw_(hit);
        }
        let data;
        if (op === 'append') data = archiveAppend_(req);
        else if (op === 'read') data = archiveRead_(req);
        else if (op === 'status') data = archiveStatus_();
        else if (op === 'backup') data = archiveBackup_();
        else throw new Error('未知的操作：' + op + '（紀錄庫只有 append、read、status、backup）');
        const out = JSON.stringify({ success: true, data, v: ARCHIVE_PROTOCOL });
        if (reqId && writing) archiveReplayPut_(reqId, out);
        return archiveRaw_(out);
    } catch (err) {
        console.error(err && err.stack ? err.stack : err);
        return archiveJson_({ success: false, message: '系統錯誤：' + (err && err.message ? err.message : err) });
    } finally {
        if (lock) lock.releaseLock();
    }
}

// ============================================================
// append：新增列（不會改動既有的列）
//   { op:'append', table, rows:[{…}] } → { added, skipped }
// ============================================================
function archiveAppend_(req) {
    const name = String(req.table || '');
    const def = ARCHIVE_TABLES[name];
    if (!def) throw new Error('未知的資料表：' + name);
    const rows = Array.isArray(req.rows) ? req.rows : [];
    if (!rows.length) return { added: 0, skipped: 0 };
    if (rows.length > ARCHIVE_APPEND_MAX) throw new Error('一次最多新增 ' + ARCHIVE_APPEND_MAX + ' 列');

    const sheet = archiveSheet_(name);
    let headers = archiveEnsureCols_(sheet, rows.reduce((all, r) => all.concat(Object.keys(r || {})), []));
    const seen = {};
    if (def.dedupe) {
        const uidCol = headers.indexOf('Uid');
        const last = sheet.getLastRow();
        if (last >= 2 && uidCol >= 0) sheet.getRange(2, uidCol + 1, last - 1, 1).getDisplayValues().forEach(v => { seen[String(v[0])] = true; });
    }
    const out = [];
    let skipped = 0;
    rows.forEach(r => {
        const row = r || {};
        if (def.dedupe) {
            const uid = String(row.Uid == null ? '' : row.Uid);
            if (!uid) throw new Error('這張表的每一列都要有 Uid（去重用）');
            if (seen[uid]) { skipped++; return; }
            seen[uid] = true;
        }
        out.push(headers.map(h => archiveCell_(row[h])));
    });
    if (out.length) {
        const start = sheet.getLastRow() + 1;
        sheet.getRange(start, 1, out.length, headers.length).setNumberFormat('@').setValues(out);
        SpreadsheetApp.flush();
    }
    return { added: out.length, skipped };
}

// 單一儲存格上限 50,000 字元：太長的截掉並標示（不丟資料也不讓整批失敗）
function archiveCell_(v) {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return s.length > 45000 ? s.slice(0, 45000) + '…（超過儲存格上限，已截斷）' : s;
}

// ============================================================
// read：{ op:'read', table, from?, to?, limit?, where?:{欄位:值} } → 新的在前
//   from／to 是 Day 欄（YYYY-MM-DD，含）；where 只支援「欄位等於值」
// ============================================================
function archiveRead_(req) {
    const name = String(req.table || '');
    if (!ARCHIVE_TABLES[name]) throw new Error('未知的資料表：' + name);
    const sheet = SpreadsheetApp.getActive().getSheetByName(name);
    if (!sheet) return [];
    const headers = archiveHeaders_(sheet);
    const last = sheet.getLastRow();
    if (last < 2 || !headers.length) return [];
    const from = String(req.from || ''), to = String(req.to || '');
    const where = req.where && typeof req.where === 'object' ? req.where : {};
    const limit = Math.min(Math.max(Math.floor(Number(req.limit) || 200), 1), ARCHIVE_READ_MAX);
    const dayCol = headers.indexOf('Day');
    const all = sheet.getRange(2, 1, last - 1, headers.length).getDisplayValues();
    const out = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
        const r = all[i];
        const day = dayCol >= 0 ? String(r[dayCol]) : '';
        if (from && day < from) continue;
        if (to && day > to) continue;
        let ok = true;
        Object.keys(where).forEach(k => {
            const c = headers.indexOf(k);
            if (c < 0 || String(r[c]) !== String(where[k])) ok = false;
        });
        if (!ok) continue;
        const obj = {};
        headers.forEach((h, j) => { if (h) obj[h] = r[j]; });
        out.push(obj);
    }
    return out;
}

// ============================================================
// status：每個工作表的列數、儲存格用量、上次備份
// ============================================================
function archiveLastBackup_() {
    try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('LAST_BACKUP') || 'null'); } catch (e) { return null; }
}

function archiveStatus_() {
    const sheets = SpreadsheetApp.getActive().getSheets().map(sh => {
        const maxRows = sh.getMaxRows(), maxCols = sh.getMaxColumns();
        return { name: sh.getName(), rows: Math.max(0, sh.getLastRow() - 1), maxRows, maxCols, cells: maxRows * maxCols };
    }).sort((a, b) => b.cells - a.cells);
    const used = sheets.reduce((t, s) => t + s.cells, 0);
    const b = archiveLastBackup_();
    return {
        limit: ARCHIVE_CELL_LIMIT,
        usedCells: used,
        percent: Math.round(used / ARCHIVE_CELL_LIMIT * 10000) / 100,
        sheets,
        lastBackup: b ? { name: b.name, url: b.url, at: b.at, atText: b.atText } : null,
        backupMaxAgeHours: ARCHIVE_BACKUP_MAX_AGE_HOURS
    };
}

// ============================================================
// backup：把整份試算表完整複製一份到雲端硬碟（舊的備份不會被刪，要清理請自己到雲端硬碟處理）
// ============================================================
function archiveBackup_() {
    const ss = SpreadsheetApp.getActive();
    const name = 'AI投資雷達紀錄庫備份_' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd-HHmm');
    const copy = DriveApp.getFileById(ss.getId()).makeCopy(name);
    const info = { id: copy.getId(), url: copy.getUrl(), name, at: Date.now(), atText: Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss') };
    PropertiesService.getScriptProperties().setProperty('LAST_BACKUP', JSON.stringify(info));
    return { name: info.name, url: info.url, at: info.at, atText: info.atText };
}

// 時間觸發器每天呼叫：上次備份不到 20 小時就略過
function dailyBackup() {
    const b = archiveLastBackup_();
    if (b && Date.now() - b.at < 20 * 3600 * 1000) return;
    archiveBackup_();
}

// ============================================================
// 初始化：在編輯器選擇 setup 執行一次（可重複執行）
// ============================================================
function setup() {
    Object.keys(ARCHIVE_TABLES).forEach(name => {
        const sheet = archiveSheet_(name);
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, sheet.getLastColumn()).setFontWeight('bold').setBackground('#e8eaed');
    });

    const props = PropertiesService.getScriptProperties();
    let secret = props.getProperty('ARCHIVE_SECRET');
    if (!secret) {
        secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
        props.setProperty('ARCHIVE_SECRET', secret);
    }

    // 每天凌晨備份一次（已經建過就不重複建）
    const has = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'dailyBackup');
    if (!has) ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(4).create();

    console.log('初始化完成。ARCHIVE_SECRET（設定到 Vercel 的 ARCHIVE_GAS_SECRET）：' + secret);
}

// ============================================================
// 試算表工具
// ============================================================
function archiveSheet_(name) {
    const ss = SpreadsheetApp.getActive();
    let sheet = ss.getSheetByName(name);
    if (!sheet) {
        sheet = ss.insertSheet(name);
        // 全部以純文字儲存，避免代號、日期被轉成數字
        sheet.getRange('A:Z').setNumberFormat('@');
    }
    archiveEnsureCols_(sheet, ARCHIVE_TABLES[name].cols);
    return sheet;
}

function archiveHeaders_(sheet) {
    const lastCol = sheet.getLastColumn();
    if (!lastCol) return [];
    return sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
}

// 補上缺少的欄位（加在最右邊），回傳最新表頭
function archiveEnsureCols_(sheet, cols) {
    const headers = archiveHeaders_(sheet);
    const missing = cols.filter((c, i) => c && headers.indexOf(c) < 0 && cols.indexOf(c) === i);
    if (missing.length) {
        const start = headers.length + 1;
        if (sheet.getMaxColumns() < start + missing.length - 1)
            sheet.insertColumnsAfter(sheet.getMaxColumns(), start + missing.length - 1 - sheet.getMaxColumns());
        sheet.getRange(1, start, 1, missing.length).setValues([missing]).setNumberFormat('@');
    }
    return headers.concat(missing);
}

function archiveReplayGet_(reqId) {
    try { return CacheService.getScriptCache().get('a:' + reqId); } catch (err) { return null; }
}
function archiveReplayPut_(reqId, text) {
    if (text.length > ARCHIVE_REPLAY_MAX_CHARS) return;
    try { CacheService.getScriptCache().put('a:' + reqId, text, ARCHIVE_REPLAY_TTL_SEC); } catch (err) { /* 暫存失敗不影響這次寫入 */ }
}

function archiveRaw_(text) {
    return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON);
}

function archiveJson_(obj) {
    return archiveRaw_(JSON.stringify(obj));
}
