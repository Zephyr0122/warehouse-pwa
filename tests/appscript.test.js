import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

class Range {
  constructor(sheet, row, col, rows = 1, cols = 1) {
    this.sheet = sheet; this.row = row; this.col = col; this.rows = rows; this.cols = cols;
  }
  getValues() {
    return Array.from({ length: this.rows }, (_, r) =>
      Array.from({ length: this.cols }, (_, c) => this.sheet.getCell(this.row + r, this.col + c)));
  }
  getDisplayValues() {
    return this.getValues().map(row => row.map(v => v instanceof Date ? v.toISOString() : String(v ?? '')));
  }
  setValue(value) { this.sheet.setCell(this.row, this.col, value); return this; }
  setValues(values) {
    values.forEach((row, r) => row.forEach((value, c) => this.sheet.setCell(this.row + r, this.col + c, value)));
    return this;
  }
  setNumberFormat() { return this; }
}

class Sheet {
  constructor(name, values = []) { this.name = name; this.values = values.map(r => [...r]); }
  getCell(row, col) { return (this.values[row - 1] || [])[col - 1] ?? ''; }
  setCell(row, col, value) {
    while (this.values.length < row) this.values.push([]);
    while (this.values[row - 1].length < col) this.values[row - 1].push('');
    this.values[row - 1][col - 1] = value;
  }
  getLastRow() {
    let last = this.values.length;
    while (last > 0 && !(this.values[last - 1] || []).some(v => String(v ?? '').trim() !== '')) last--;
    return last;
  }
  getLastColumn() { return Math.max(0, ...this.values.map(r => r.length)); }
  getRange(row, col, rows = 1, cols = 1) { return new Range(this, row, col, rows, cols); }
  getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  appendRow(row) { this.values.push([...row]); }
  deleteRow(row) { this.values.splice(row - 1, 1); }
}

function loadBackend() {
  const sheets = {
    Inventory: new Sheet('Inventory', [
      ['品名','數量','倉庫','地點','位置','序號','備註','警戒值','最後更新時間','分類'],
      ['測試品', '2', '潮州基地', 'A14', '層架', 'S1,S2', '', '1', '2026/01/01', '工具', '建序號'],
      ['耗材', '5', '潮州基地', 'A14', '五層櫃', '', '', '1', '2026/01/01', '耗材', '不建序號'],
    ]),
    Logs: new Sheet('Logs', [['時間','類型','品名','變動數量','結餘','異動者','備註','使用地點','序號','倉庫','地點','位置','分類','交易ID']]),
    TempScan: new Sheet('TempScan', [['接收時間','掃描內容','狀態','掃描ID']]),
    Transactions: new Sheet('Transactions', [['交易ID','建立時間','狀態','異動者','項目數','結果','備註']]),
    Meta: new Sheet('Meta', [['key','value'], ['schemaVersion','1.2']]),
  };
  const spreadsheet = {
    getSheetByName: name => sheets[name] || null,
    insertSheet: name => (sheets[name] = new Sheet(name)),
  };
  const context = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet, openById: () => spreadsheet },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Session: { getScriptTimeZone: () => 'Asia/Taipei' },
    Utilities: {
      formatDate: () => '2026/12/13 20:00:00',
      getUuid: () => 'scan-uuid',
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: () => [1, 2, 3],
      base64EncodeWebSafe: () => 'abc=',
    },
    ContentService: {
      MimeType: { TEXT: 'text', JSON: 'json' },
      createTextOutput: text => ({ text, setMimeType() { return this; } }),
    },
  };
  vm.createContext(context);
  const code = fs.readFileSync(path.join(__dirname, '..', 'appscript', 'Code.gs'), 'utf8');
  vm.runInContext(code, context);
  return { context, sheets };
}

test('batch is sequential, writes schema 1.2 logs, and is idempotent', () => {
  const { context, sheets } = loadBackend();
  const params = {
    transactionId: 'tx-1',
    modifier: '王文德',
    customDate: '2026-12-12T19:58:00+08:00',
    batchData: JSON.stringify([
      { type: 'IN', name: '耗材', qty: 3, warehouse: '潮州基地', location: 'A14', position: '五層櫃', category: '耗材', minStock: 2 },
      { type: 'OUT', name: '耗材', qty: 6, warehouse: '潮州基地', location: 'A14', position: '五層櫃', note: '維修使用' },
      { type: 'SET', name: '測試品', qty: 0, warehouse: '潮州基地', location: 'A14', position: '層架', barcode: '' },
    ]),
  };
  const result = context.handleBatchUpdate(params, sheets.Inventory, sheets.Logs, sheets.Transactions);
  assert.equal(result.status, 'success');
  assert.equal(sheets.Inventory.values[2][1], 2); // 5 + 3 - 6
  assert.equal(sheets.Inventory.values[2][7], 2); // minStock updated
  assert.equal(sheets.Inventory.values[1][1], 0); // SET to zero
  assert.equal(sheets.Logs.values.length, 4);
  assert.equal(sheets.Logs.values[1][12], '耗材');
  assert.equal(sheets.Logs.values[1][13], 'tx-1');
  assert.equal(sheets.Transactions.values[1][0], 'tx-1');

  const duplicate = context.handleBatchUpdate(params, sheets.Inventory, sheets.Logs, sheets.Transactions);
  assert.equal(duplicate.duplicate, true);
  assert.equal(sheets.Inventory.values[2][1], 2);
  assert.equal(sheets.Logs.values.length, 4);
});

test('duplicate serial inbound is rejected before writing', () => {
  const { context, sheets } = loadBackend();
  assert.throws(() => context.handleBatchUpdate({
    transactionId: 'tx-2', modifier: '王文德',
    batchData: JSON.stringify([
      { type: 'IN', name: '測試品', qty: 1, warehouse: '潮州基地', location: 'A14', position: '層架', barcode: 'S1' },
    ]),
  }, sheets.Inventory, sheets.Logs, sheets.Transactions), /不可重複入庫/);
  assert.equal(sheets.Logs.values.length, 1);
});

test('external scan dedupes pending content and import deletes temp rows', () => {
  const { context, sheets } = loadBackend();
  const event = { parameter: {}, postData: { contents: 'ABC123' } };
  assert.equal(context.handleExternalScan(event, {}).text, 'OK');
  assert.equal(context.handleExternalScan(event, {}).text, 'OK');
  assert.equal(sheets.TempScan.values.length, 2);
  const consumed = context.consumeTempScans(sheets.TempScan);
  assert.deepEqual([...consumed.data], ['ABC123']);
  assert.equal(sheets.TempScan.values.length, 1); // header only, imported row deleted
});

test('formula-like text is escaped', () => {
  const { context } = loadBackend();
  assert.equal(context.safeCell('=IMPORTXML("x")'), "'=IMPORTXML(\"x\")");
  assert.equal(context.safeCell('正常品名'), '正常品名');
});

test('layouts save and load through Meta sheet', () => {
  const { context, sheets } = loadBackend();
  assert.equal(context.getLayouts(sheets.Meta).data, null);
  const saved = context.saveLayouts({
    layouts: JSON.stringify({ rackLayouts: { '潮州基地__A14': { x: 1, z: 2, rotation: 90, levels: 4, cols: 3 } }, crateLayouts: { '潮州基地': { centerX: 7, centerZ: 8.9, scale: 0.72 } }, wallLayouts: { '潮州基地': [{ id: 'wall-1', name: '隔間牆 1', x: 4, z: 3, length: 4, height: 2.4, rotation: 0 }] } }),
  }, sheets.Meta);
  assert.equal(saved.status, 'success');
  const loaded = context.getLayouts(sheets.Meta);
  assert.equal(loaded.data.rackLayouts['潮州基地__A14'].x, 1);
  assert.equal(loaded.data.crateLayouts['潮州基地'].scale, 0.72);
  assert.equal(loaded.data.wallLayouts['潮州基地'][0].length, 4);
});

test('updatePositions moves item to explicit slot', () => {
  const { context, sheets } = loadBackend();
  const res = context.updatePositions({ items: JSON.stringify([
    { name: '測試品', warehouse: '潮州基地', location: 'A14', position: '層架', serial: 'S1,S2', newLocation: 'A14', newPosition: '第2層-左' },
    { name: '不存在', warehouse: '潮州基地', location: 'A14', position: '層架', serial: '', newLocation: 'A14', newPosition: '第1層-中' },
  ]) }, sheets.Inventory);
  assert.equal(res.updated, 1);
  assert.deepEqual([...res.missing], ['不存在']);
  const row = sheets.Inventory.values.find(r => r[0] === '測試品');
  assert.equal(row[4], '第2層-左');
});
