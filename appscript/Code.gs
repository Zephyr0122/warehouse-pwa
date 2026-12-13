/**
 * Warehouse inventory API (test environment)
 * Spreadsheet schema: 1.1
 *
 * Sheets:
 * - Inventory: 品名,數量,倉庫,地點,位置,序號,備註,警戒值,最後更新時間,分類,序號管理方式
 * - Logs: 時間,類型,品名,變動數量,結餘,異動者,備註,使用地點,序號,倉庫,地點,位置,分類,交易ID
 * - TempScan: 接收時間,掃描內容,狀態,掃描ID
 * - Transactions: 交易ID,建立時間,狀態,異動者,項目數,結果,備註
 * - Meta: key,value (schemaVersion=1.1)
 *
 * Optional Script Properties:
 * - SPREADSHEET_ID: use a spreadsheet other than the bound spreadsheet
 * - API_TOKEN: when set, API requests must include token=<value>
 * - SCAN_TOKEN: when set, external scan posts must include token=<value>
 */

const SCHEMA_VERSION = '1.1';
const SHEET_INVENTORY = 'Inventory';
const SHEET_LOGS = 'Logs';
const SHEET_TEMP = 'TempScan';
const SHEET_TRANSACTIONS = 'Transactions';
const SHEET_META = 'Meta';

const INVENTORY_HEADERS = ['品名', '數量', '倉庫', '地點', '位置', '序號', '備註', '警戒值', '最後更新時間', '分類', '序號管理方式'];
const LOG_HEADERS = ['時間', '類型', '品名', '變動數量', '結餘', '異動者', '備註', '使用地點', '序號', '倉庫', '地點', '位置', '分類', '交易ID'];
const TEMP_HEADERS = ['接收時間', '掃描內容', '狀態', '掃描ID'];
const TRANSACTION_HEADERS = ['交易ID', '建立時間', '狀態', '異動者', '項目數', '結果', '備註'];
const META_HEADERS = ['key', 'value'];

const MAX_BATCH_ITEMS = 100;
const MAX_TEXT_LENGTH = 500;
const TEMP_SCAN_TTL_DAYS = 7;

function doGet(e) {
  return handleRequest(e || {});
}

function doPost(e) {
  const params = parseRequest(e || {});
  if (!params.action) return handleExternalScan(e || {}, params);
  return handleRequest(e || {}, params);
}

function setup() {
  const ss = getSpreadsheet();
  ensureSheet(ss, SHEET_INVENTORY, INVENTORY_HEADERS);
  ensureSheet(ss, SHEET_LOGS, LOG_HEADERS);
  ensureSheet(ss, SHEET_TEMP, TEMP_HEADERS);
  ensureSheet(ss, SHEET_TRANSACTIONS, TRANSACTION_HEADERS);
  const meta = ensureSheet(ss, SHEET_META, META_HEADERS);
  upsertMeta(meta, 'schemaVersion', SCHEMA_VERSION);
  return { status: 'success', schemaVersion: SCHEMA_VERSION };
}

function getSpreadsheet() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error('找不到綁定試算表，請設定 Script Property SPREADSHEET_ID');
  return active;
}

function ensureSheet(ss, name, headers) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  ensureHeaders(sheet, headers);
  return sheet;
}

function ensureHeaders(sheet, headers) {
  const width = Math.max(sheet.getLastColumn(), headers.length);
  const existing = sheet.getLastRow() === 0
    ? []
    : sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  headers.forEach(function(header, index) {
    if (!existing[index]) sheet.getRange(1, index + 1).setValue(header);
  });
}

function upsertMeta(sheet, key, value) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const keys = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (let i = 0; i < keys.length; i++) {
      if (keys[i][0] === key) {
        sheet.getRange(i + 2, 2).setValue(value);
        return;
      }
    }
  }
  sheet.appendRow([key, value]);
}

function handleRequest(e, parsedParams) {
  const params = parsedParams || parseRequest(e);
  const action = String(params.action || '');

  try {
    assertApiToken(params);
    const ss = getSpreadsheet();
    const invSheet = ensureSheet(ss, SHEET_INVENTORY, INVENTORY_HEADERS);
    const logSheet = ensureSheet(ss, SHEET_LOGS, LOG_HEADERS);
    const tempSheet = ensureSheet(ss, SHEET_TEMP, TEMP_HEADERS);
    const txSheet = ensureSheet(ss, SHEET_TRANSACTIONS, TRANSACTION_HEADERS);

    if (action === 'getInventory') return outputJSON(getInventory(invSheet));
    if (action === 'getLogs') return outputJSON(getLogs(logSheet, params.limit));
    if (action === 'health') {
      return outputJSON({ status: 'success', schemaVersion: SCHEMA_VERSION, time: new Date().toISOString() });
    }
    if (action === 'getLayouts') return outputJSON(getLayouts(ensureSheet(ss, SHEET_META, META_HEADERS)));
    if (action === 'saveLayouts') {
      return withLock(function() { return outputJSON(saveLayouts(params, ensureSheet(ss, SHEET_META, META_HEADERS))); });
    }
    if (action === 'updatePositions') {
      return withLock(function() { return outputJSON(updatePositions(params, invSheet)); });
    }
    if (action === 'getTempScans') {
      return withLock(function() { return outputJSON(consumeTempScans(tempSheet)); });
    }
    if (action === 'batchUpdate') {
      return withLock(function() { return outputJSON(handleBatchUpdate(params, invSheet, logSheet, txSheet)); });
    }
    return outputJSON({ status: 'error', message: '無效指令' });
  } catch (error) {
    return outputJSON({ status: 'error', message: error && error.message ? error.message : String(error) });
  }
}

function getMetaValue(metaSheet, key) {
  const lastRow = metaSheet.getLastRow();
  if (lastRow <= 1) return '';
  const rows = metaSheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0] === key) return rows[i][1] || '';
  }
  return '';
}

function getLayouts(metaSheet) {
  const raw = getMetaValue(metaSheet, 'layouts');
  if (!raw) return { status: 'success', data: null };
  try {
    return { status: 'success', data: JSON.parse(raw) };
  } catch (err) {
    return { status: 'success', data: null };
  }
}

function saveLayouts(params, metaSheet) {
  const raw = String(params.layouts || '');
  if (!raw || raw.length > 50000) throw new Error('布局資料不正確');
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('布局資料不正確');
  const rackLayouts = parsed.rackLayouts && typeof parsed.rackLayouts === 'object' && !Array.isArray(parsed.rackLayouts) ? parsed.rackLayouts : {};
  const crateLayouts = parsed.crateLayouts && typeof parsed.crateLayouts === 'object' && !Array.isArray(parsed.crateLayouts) ? parsed.crateLayouts : {};
  const data = { rackLayouts: rackLayouts, crateLayouts: crateLayouts, updatedAt: new Date().toISOString() };
  upsertMeta(metaSheet, 'layouts', JSON.stringify(data));
  return { status: 'success', data: data };
}

function updatePositions(params, invSheet) {
  let items;
  try { items = typeof params.items === 'string' ? JSON.parse(params.items) : params.items; }
  catch (error) { throw new Error('位置更新資料格式錯誤'); }
  if (!Array.isArray(items)) throw new Error('位置更新資料格式錯誤');
  if (!items.length || items.length > 200) throw new Error('位置更新筆數不正確');
  const values = invSheet.getDataRange().getDisplayValues();
  const now = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy/MM/dd HH:mm:ss');
  let updated = 0;
  const missing = [];
  items.forEach(function(item) {
    const name = cleanText(item.name, '品名');
    const warehouse = cleanText(item.warehouse, '倉庫');
    const location = cleanText(item.location, '地點');
    const position = cleanText(item.position, '位置');
    const serial = cleanText(item.serial, '序號');
    const newLocation = cleanText(item.newLocation, '新地點');
    const newPosition = cleanText(item.newPosition, '新位置');
    if (!name || !newLocation || !newPosition) throw new Error('位置更新欄位不完整');
    let found = -1;
    for (let r = 1; r < values.length; r++) {
      const row = values[r];
      if (String(row[0]) === name && String(row[2] || '') === warehouse &&
          String(row[3] || '') === location && String(row[4] || '') === position &&
          String(row[5] || '') === serial) { found = r; break; }
    }
    if (found < 0) { missing.push(name); return; }
    invSheet.getRange(found + 1, 4).setValue(safeCell(newLocation));
    invSheet.getRange(found + 1, 5).setValue(safeCell(newPosition));
    invSheet.getRange(found + 1, 9).setValue(now);
    values[found][3] = newLocation;
    values[found][4] = newPosition;
    updated++;
  });
  return { status: 'success', updated: updated, missing: missing };
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return outputJSON({ status: 'error', message: '系統忙碌中，請稍後再試' });
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function assertApiToken(params) {
  const expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (expected && String(params.token || '') !== expected) throw new Error('未授權');
}

function parseRequest(e) {
  let params = Object.assign({}, (e && e.parameter) || {});
  const content = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
  if (!params.action && content) {
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === 'object') params = Object.assign(params, parsed);
    } catch (err) {
      content.split('&').forEach(function(pair) {
        const eq = pair.indexOf('=');
        if (eq < 0) return;
        const key = decodeURIComponent(pair.slice(0, eq).replace(/\+/g, ' '));
        const value = decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, ' '));
        params[key] = value;
      });
    }
  }
  return params;
}

function rowsToObjects(values) {
  if (!values.length) return [];
  const headers = values[0];
  return values.slice(1)
    .filter(function(row) { return row.some(function(v) { return String(v).trim() !== ''; }); })
    .map(function(row) {
      const obj = {};
      headers.forEach(function(h, i) { obj[h] = row[i] == null ? '' : row[i]; });
      return obj;
    });
}

function getInventory(invSheet) {
  return { status: 'success', schemaVersion: SCHEMA_VERSION, data: rowsToObjects(invSheet.getDataRange().getDisplayValues()) };
}

function getLogs(logSheet, limitInput) {
  const values = logSheet.getDataRange().getValues();
  if (values.length <= 1) return { status: 'success', schemaVersion: SCHEMA_VERSION, data: [] };
  const limit = Math.min(500, Math.max(1, parseInt(limitInput, 10) || 100));
  const headers = values[0];
  const start = Math.max(1, values.length - limit);
  const data = [];
  for (let i = values.length - 1; i >= start; i--) {
    const obj = {};
    headers.forEach(function(h, col) {
      const value = values[i][col];
      obj[h] = h === '時間' && value instanceof Date ? value.toISOString() : String(value == null ? '' : value);
    });
    data.push(obj);
  }
  return { status: 'success', schemaVersion: SCHEMA_VERSION, data: data };
}

function handleExternalScan(e, params) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return textOutput('Busy');
  try {
    const expected = PropertiesService.getScriptProperties().getProperty('SCAN_TOKEN');
    if (expected && String(params.token || '') !== expected) return textOutput('Unauthorized');

    let content = params.barcode || params.code || params.content || params.qr || '';
    const raw = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!content && raw) {
      try {
        const json = JSON.parse(raw);
        content = json.barcode || json.code || json.content || json.qr || '';
      } catch (err) {
        content = raw;
      }
    }
    content = cleanText(content, '掃描內容');
    if (!content) return textOutput('No Content');

    const ss = getSpreadsheet();
    const tempSheet = ensureSheet(ss, SHEET_TEMP, TEMP_HEADERS);
    expireTempScans(tempSheet);

    // Dedupe an identical pending scan received again by a scanner retry.
    const lastRow = tempSheet.getLastRow();
    if (lastRow > 1) {
      const rows = tempSheet.getRange(2, 1, lastRow - 1, 4).getValues();
      const duplicate = rows.some(function(row) {
        return String(row[1] || '').trim() === content && String(row[2] || 'pending') === 'pending';
      });
      if (duplicate) return textOutput('OK');
    }

    tempSheet.appendRow([new Date(), safeCell(content), 'pending', Utilities.getUuid()]);
    return textOutput('OK');
  } catch (error) {
    return textOutput('Error');
  } finally {
    lock.releaseLock();
  }
}

function expireTempScans(tempSheet) {
  const lastRow = tempSheet.getLastRow();
  if (lastRow <= 1) return;
  const cutoff = Date.now() - TEMP_SCAN_TTL_DAYS * 24 * 60 * 60 * 1000;
  const rows = tempSheet.getRange(2, 1, lastRow - 1, 4).getValues();
  rows.forEach(function(row, index) {
    const received = row[0] instanceof Date ? row[0].getTime() : new Date(row[0]).getTime();
    if (String(row[2] || 'pending') === 'pending' && received && received < cutoff) {
      tempSheet.getRange(index + 2, 3).setValue('expired');
    }
  });
}

function consumeTempScans(tempSheet) {
  expireTempScans(tempSheet);
  const lastRow = tempSheet.getLastRow();
  if (lastRow <= 1) return { status: 'success', data: [], scanIds: [] };
  const rows = tempSheet.getRange(2, 1, lastRow - 1, 4).getValues();
  const pending = [];
  rows.forEach(function(row, index) {
    const content = String(row[1] || '').trim();
    const status = String(row[2] || 'pending');
    if (status === 'pending' && content) {
      pending.push({ rowNumber: index + 2, content: content, scanId: String(row[3] || '') });
    }
  });
  // 匯入完成後直接刪除暫存列，避免 TempScan 累積已處理的序號。
  pending.slice().sort(function(a, b) { return b.rowNumber - a.rowNumber; })
    .forEach(function(row) { tempSheet.deleteRow(row.rowNumber); });
  return {
    status: 'success',
    data: pending.map(function(row) { return row.content; }),
    scanIds: pending.map(function(row) { return row.scanId; })
  };
}

function handleBatchUpdate(params, invSheet, logSheet, txSheet) {
  if (!params.batchData) throw new Error('缺少數據');
  let batchData;
  try {
    batchData = typeof params.batchData === 'string' ? JSON.parse(params.batchData) : params.batchData;
  } catch (error) {
    throw new Error('batchData 格式錯誤');
  }
  if (!Array.isArray(batchData) || batchData.length === 0) throw new Error('沒有可處理的資料');
  if (batchData.length > MAX_BATCH_ITEMS) throw new Error('批次項目過多，上限 ' + MAX_BATCH_ITEMS + ' 筆');

  const modifier = cleanText(params.modifier || '未填寫', '異動者') || '未填寫';
  const timestamp = parseTransactionDate(params.customDate);
  const transactionId = cleanText(params.transactionId || '', '交易ID') || buildFallbackTransactionId(params, batchData);

  const existing = findTransaction(txSheet, transactionId) || findTransactionInLogs(logSheet, transactionId);
  if (existing) {
    return { status: 'success', duplicate: true, transactionId: transactionId, message: '交易已處理，略過重複提交' };
  }

  const values = invSheet.getDataRange().getDisplayValues();
  const state = buildInventoryState(values);
  const logRows = [];

  // Plan the whole batch against evolving in-memory state before writing.
  batchData.forEach(function(item, index) {
    const tx = normalizeTransactionItem(item, index);
    const result = planTransactionItem(tx, state);
    logRows.push(Object.assign({}, result, {
      timestamp: timestamp,
      modifier: modifier,
      transactionId: transactionId
    }));
  });

  applyInventoryState(invSheet, state, timestamp);
  appendLogRows(logSheet, logRows);
  txSheet.appendRow([
    safeCell(transactionId), timestamp, 'success', safeCell(modifier),
    logRows.length, '成功', ''
  ]);

  return {
    status: 'success',
    duplicate: false,
    transactionId: transactionId,
    message: '成功',
    successCount: logRows.length
  };
}

function buildInventoryState(values) {
  const rowsByNumber = {};
  const identityIndex = {};
  const serialIndex = {};
  const newRows = [];

  for (let i = 1; i < values.length; i++) {
    const raw = values[i];
    if (!raw.some(function(v) { return String(v).trim() !== ''; })) continue;
    const row = {
      rowNumber: i + 1,
      isNew: false,
      dirty: false,
      name: String(raw[0] || '').trim(),
      qty: parseInt(raw[1], 10) || 0,
      warehouse: String(raw[2] || '').trim(),
      location: String(raw[3] || '').trim(),
      position: String(raw[4] || '').trim(),
      serials: parseSerialCell(raw[5]),
      note: String(raw[6] || ''),
      minStock: Number(raw[7] || 0),
      category: String(raw[9] || ''),
      serialMode: String(raw[10] || '')
    };
    rowsByNumber[row.rowNumber] = row;
    identityIndex[identityKey(row.name, row.warehouse, row.location, row.position)] = row;
    row.serials.forEach(function(serial) {
      if (serialIndex[serial]) throw new Error('資料異常：序號 ' + serial + ' 重複存在');
      serialIndex[serial] = row;
    });
  }
  return { rowsByNumber: rowsByNumber, identityIndex: identityIndex, serialIndex: serialIndex, newRows: newRows };
}

function identityKey(name, warehouse, location, position) {
  return [name, warehouse, location, position].join('\u0001');
}

function normalizeTransactionItem(item, index) {
  item = item || {};
  const type = String(item.type || '').trim().toUpperCase();
  const serials = uniqueNonEmpty(String(item.barcode || '').split(/[\n,]+/).map(function(s) { return s.trim(); }));
  const qty = Number(item.qty);
  const hasMinStock = Object.prototype.hasOwnProperty.call(item, 'minStock') && item.minStock !== '' && item.minStock != null;
  const minStock = hasMinStock ? Number(item.minStock) : null;
  const tx = {
    index: index,
    type: type,
    serials: serials,
    barcodeInput: serials.join(','),
    qty: qty,
    name: cleanText(item.name || '', '品名'),
    warehouse: cleanText(item.warehouse || '', '倉庫'),
    location: cleanText(item.location || '', '地點'),
    position: cleanText(item.position || '', '位置'),
    note: cleanText(item.note || '', '備註'),
    category: cleanText(item.category || '', '分類'),
    minStock: minStock,
    serialMode: cleanText(item.serialMode || '', '序號管理方式')
  };

  if (['IN', 'OUT', 'SET'].indexOf(type) < 0) throw new Error('第 ' + (index + 1) + ' 筆：無效異動類型');
  if (!Number.isInteger(qty) || qty < 0 || (type !== 'SET' && qty === 0)) {
    throw new Error('第 ' + (index + 1) + ' 筆：數量必須為' + (type === 'SET' ? '非負整數' : '正整數'));
  }
  if (!tx.name && serials.length === 0) throw new Error('第 ' + (index + 1) + ' 筆：請提供品名或序號');
  if (minStock !== null && (!Number.isInteger(minStock) || minStock < 0)) {
    throw new Error('第 ' + (index + 1) + ' 筆：警戒值必須為非負整數');
  }
  if (serials.length > 0 && qty !== serials.length && !(type === 'SET' && qty === 0 && serials.length === 0)) {
    throw new Error('第 ' + (index + 1) + ' 筆：序號數量 ' + serials.length + ' 與數量 ' + qty + ' 不一致');
  }
  if (tx.serialMode && ['建序號', '不建序號'].indexOf(tx.serialMode) < 0) {
    throw new Error('第 ' + (index + 1) + ' 筆：序號管理方式無效');
  }
  return tx;
}

function planTransactionItem(tx, state) {
  const serialOwners = uniqueRows(tx.serials.map(function(serial) { return state.serialIndex[serial] || null; }));
  if (serialOwners.length > 1) throw new Error('第 ' + (tx.index + 1) + ' 筆：輸入序號分屬不同庫位，請分開處理');

  let row = serialOwners.length === 1 ? serialOwners[0] : null;
  if (!row && tx.name) row = state.identityIndex[identityKey(tx.name, tx.warehouse, tx.location, tx.position)] || null;
  if (!row && tx.type === 'OUT') throw new Error('第 ' + (tx.index + 1) + ' 筆：無此庫存');

  if (tx.type === 'IN' || tx.type === 'SET') {
    tx.serials.forEach(function(serial) {
      const owner = state.serialIndex[serial];
      if (owner && owner !== row) throw new Error('第 ' + (tx.index + 1) + ' 筆：序號 ' + serial + ' 已存在於其他庫位');
      if (tx.type === 'IN' && owner === row && row.serials.indexOf(serial) >= 0) {
        throw new Error('第 ' + (tx.index + 1) + ' 筆：序號 ' + serial + ' 已存在，不可重複入庫');
      }
    });
  }

  if (!row) {
    row = {
      rowNumber: null,
      isNew: true,
      dirty: true,
      name: tx.name,
      qty: 0,
      warehouse: tx.warehouse,
      location: tx.location,
      position: tx.position,
      serials: [],
      note: '',
      minStock: tx.minStock == null ? 1 : tx.minStock,
      category: '',
      serialMode: tx.serialMode || (tx.serials.length ? '建序號' : '不建序號')
    };
    state.newRows.push(row);
    state.identityIndex[identityKey(row.name, row.warehouse, row.location, row.position)] = row;
  }

  const beforeQty = row.qty;
  let change;
  let usageLocation = '';

  if (tx.type === 'IN') {
    change = tx.qty;
    row.qty += tx.qty;
    tx.serials.forEach(function(serial) {
      if (row.serials.indexOf(serial) < 0) row.serials.push(serial);
      state.serialIndex[serial] = row;
    });
    if (tx.note) row.note = tx.note;
    if (tx.category) row.category = tx.category;
  } else if (tx.type === 'OUT') {
    if (tx.qty > row.qty) throw new Error('第 ' + (tx.index + 1) + ' 筆：庫存不足，目前 ' + row.qty + '，欲出庫 ' + tx.qty);
    if (tx.serials.length) {
      const missing = tx.serials.filter(function(serial) { return row.serials.indexOf(serial) < 0; });
      if (missing.length) throw new Error('第 ' + (tx.index + 1) + ' 筆：找不到序號 ' + missing.join(', '));
      row.serials = row.serials.filter(function(serial) { return tx.serials.indexOf(serial) < 0; });
      tx.serials.forEach(function(serial) { delete state.serialIndex[serial]; });
    }
    change = -tx.qty;
    row.qty -= tx.qty;
    usageLocation = tx.note;
  } else { // SET, including stocktake to zero
    const removed = row.serials.filter(function(serial) { return tx.serials.indexOf(serial) < 0; });
    removed.forEach(function(serial) { delete state.serialIndex[serial]; });
    row.serials = tx.serials.slice();
    tx.serials.forEach(function(serial) { state.serialIndex[serial] = row; });
    change = tx.qty - beforeQty;
    row.qty = tx.qty;
    if (tx.note) row.note = tx.note;
    if (tx.category) row.category = tx.category;
  }

  if (tx.minStock !== null) row.minStock = tx.minStock;
  if (tx.serialMode) row.serialMode = tx.serialMode;
  else if (row.serials.length) row.serialMode = '建序號';
  row.dirty = true;

  return {
    type: tx.type,
    name: row.name || tx.name,
    change: change,
    balance: row.qty,
    note: tx.type === 'OUT' ? row.note : (tx.note || row.note),
    usageLocation: usageLocation,
    barcodeInput: tx.barcodeInput,
    warehouse: row.warehouse,
    location: row.location,
    position: row.position,
    category: row.category
  };
}

function applyInventoryState(invSheet, state, timestamp) {
  Object.keys(state.rowsByNumber).forEach(function(key) {
    const row = state.rowsByNumber[key];
    if (!row.dirty) return;
    invSheet.getRange(row.rowNumber, 2).setValue(row.qty);
    invSheet.getRange(row.rowNumber, 6).setNumberFormat('@').setValue(row.serials.join(','));
    invSheet.getRange(row.rowNumber, 7).setValue(safeCell(row.note));
    invSheet.getRange(row.rowNumber, 8).setValue(row.minStock);
    invSheet.getRange(row.rowNumber, 9).setValue(timestamp);
    invSheet.getRange(row.rowNumber, 10).setValue(safeCell(row.category));
    invSheet.getRange(row.rowNumber, 11).setValue(safeCell(row.serialMode));
  });

  state.newRows.forEach(function(row) {
    invSheet.appendRow([
      safeCell(row.name), row.qty, safeCell(row.warehouse), safeCell(row.location),
      safeCell(row.position), row.serials.join(','), safeCell(row.note), row.minStock,
      timestamp, safeCell(row.category), safeCell(row.serialMode)
    ]);
    invSheet.getRange(invSheet.getLastRow(), 6).setNumberFormat('@');
  });
}

function appendLogRows(logSheet, results) {
  if (!results.length) return;
  const startRow = logSheet.getLastRow() + 1;
  const values = results.map(function(r) {
    return [
      r.timestamp, r.type, safeCell(r.name), r.change, r.balance, safeCell(r.modifier),
      safeCell(r.note), safeCell(r.usageLocation), r.barcodeInput, safeCell(r.warehouse),
      safeCell(r.location), safeCell(r.position), safeCell(r.category), safeCell(r.transactionId)
    ];
  });
  logSheet.getRange(startRow, 1, values.length, LOG_HEADERS.length).setValues(values);
  logSheet.getRange(startRow, 9, values.length, 1).setNumberFormat('@');
  logSheet.getRange(startRow, 14, values.length, 1).setNumberFormat('@');
}

function findTransaction(txSheet, transactionId) {
  if (txSheet.getLastRow() <= 1) return null;
  const ids = txSheet.getRange(2, 1, txSheet.getLastRow() - 1, 1).getDisplayValues();
  return ids.some(function(row) { return row[0] === transactionId; }) ? { transactionId: transactionId } : null;
}

function findTransactionInLogs(logSheet, transactionId) {
  if (logSheet.getLastRow() <= 1) return null;
  const ids = logSheet.getRange(2, 14, logSheet.getLastRow() - 1, 1).getDisplayValues();
  return ids.some(function(row) { return row[0] === transactionId; }) ? { transactionId: transactionId } : null;
}

function buildFallbackTransactionId(params, batchData) {
  const raw = [params.modifier || '', params.customDate || '', JSON.stringify(batchData)].join('|');
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return 'fallback-' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}

function parseTransactionDate(value) {
  if (!value) return new Date();
  const date = new Date(value);
  if (isNaN(date.getTime())) throw new Error('customDate 日期格式錯誤');
  return date;
}

function parseSerialCell(value) {
  return uniqueNonEmpty(String(value || '').split(',').map(function(s) { return s.trim(); })
    .filter(function(s) { return s !== '(不建)'; }));
}

function uniqueNonEmpty(values) {
  const seen = {};
  const result = [];
  values.forEach(function(value) {
    const text = String(value == null ? '' : value).trim();
    if (text && !seen[text]) {
      seen[text] = true;
      result.push(text);
    }
  });
  return result;
}

function uniqueRows(rows) {
  const result = [];
  rows.forEach(function(row) {
    if (row && result.indexOf(row) < 0) result.push(row);
  });
  return result;
}

function cleanText(value, fieldName) {
  const text = String(value == null ? '' : value).trim();
  if (text.length > MAX_TEXT_LENGTH) throw new Error(fieldName + ' 長度超過 ' + MAX_TEXT_LENGTH + ' 字元');
  return text;
}

/** Prevent spreadsheet formula injection in user-controlled text cells. */
function safeCell(value) {
  const text = String(value == null ? '' : value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function textOutput(text) {
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.TEXT);
}

function outputJSON(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
