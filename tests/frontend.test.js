import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAliasMap, escapeHtml, fuzzyMatchItem, getCurrentDateTime, getWarehouseList, parseTags } from '../src/utils.js';
import { getInventory, newTransactionId, postBatchUpdate } from '../src/api.js';

test('parseTags splits Chinese and ASCII commas', () => {
  assert.deepEqual(parseTags('轉播站，光傳輸, 工具'), ['轉播站', '光傳輸', '工具']);
  assert.deepEqual(parseTags(''), []);
});

test('escapeHtml escapes dynamic label content', () => {
  assert.equal(escapeHtml('<img src=x onerror="1">'), '&lt;img src=x onerror=&quot;1&quot;&gt;');
});

test('fuzzyMatchItem supports tokens, subsequence and low stock', () => {
  const item = { 品名: '光纖跳線', 數量: '1', 警戒值: '2', 分類: '光傳輸', 地點: 'A29', 位置: '層架' };
  assert.equal(fuzzyMatchItem(item, 'A29-層架', '光纖 光傳輸'), true);
  assert.equal(fuzzyMatchItem(item, 'A29-層架', '光線'), true);
  assert.equal(fuzzyMatchItem(item, 'A29-層架', '低庫存'), true);
  assert.equal(fuzzyMatchItem(item, 'A29-層架', '電池'), false);
});

test('getCurrentDateTime returns local datetime-local format', () => {
  assert.match(getCurrentDateTime(new Date('2026-12-12T12:00:00Z')), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
});

test('newTransactionId uses crypto.randomUUID when available', () => {
  assert.equal(newTransactionId({ randomUUID: () => 'uuid-1' }), 'uuid-1');
  assert.match(newTransactionId({}), /^tx-/);
});

test('api helpers build Apps Script requests', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return { json: async () => ({ status: 'success', data: [] }) };
  };
  await getInventory(fetchImpl);
  assert.match(calls[0].url, /action=getInventory$/);

  await postBatchUpdate({ modifier: '王文德', customDate: '2026-12-12T20:00', batchData: [{ type: 'IN', qty: 1 }] }, fetchImpl);
  const body = new URLSearchParams(calls[1].options.body);
  assert.equal(body.get('action'), 'batchUpdate');
  assert.ok(body.get('transactionId'));
  assert.deepEqual(JSON.parse(body.get('batchData')), [{ type: 'IN', qty: 1 }]);
});

test('postBatchUpdate throws backend errors', async () => {
  const fetchImpl = async () => ({ json: async () => ({ status: 'error', message: '庫存不足' }) });
  await assert.rejects(
    () => postBatchUpdate({ modifier: '', customDate: '', batchData: [] }, fetchImpl),
    /庫存不足/,
  );
});

test('React hooks used in components are imported', async () => {
  const { readFile } = await import('node:fs/promises');
  const files = ['src/App.jsx', 'src/components/Warehouse3DViewer.jsx', 'src/components/Scanner.jsx', 'src/components/TagEditor.jsx'];
  const hooks = ['useState', 'useEffect', 'useMemo', 'useRef', 'useCallback'];
  for (const file of files) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    const importLine = source.split('\n').find(line => line.includes("from 'react'")) || '';
    for (const hook of hooks) {
      if (new RegExp(`\\b${hook}\\s*\\(`).test(source)) assert.match(importLine, new RegExp(`\\b${hook}\\b`), `${file} missing ${hook} import`);
    }
  }
});

test('utility helpers used in components are imported', async () => {
  const { readFile } = await import('node:fs/promises');
  const files = ['src/App.jsx', 'src/components/Warehouse3DViewer.jsx', 'src/components/TagEditor.jsx'];
  const helpers = ['parseTags', 'fuzzyMatchItem', 'escapeHtml', 'getCurrentDateTime'];
  for (const file of files) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    const importLine = source.split('\n').find(line => line.includes("utils.js")) || '';
    for (const helper of helpers) {
      if (new RegExp(`\\b${helper}\\s*\\(`).test(source)) assert.match(importLine, new RegExp(`\\b${helper}\\b`), `${file} missing ${helper} import`);
    }
  }
});

test('getWarehouseList hides layout-only warehouses whose racks are all deleted', () => {
  const inventory = [{ 倉庫: '左營倉庫' }, { 倉庫: '大寮倉庫' }];
  const rackLayouts = {
    '左營倉__A14': { deleted: true },
    '大寮倉__1': { deleted: false },
    '潮州基地__A14': { deleted: true },
  };
  assert.deepEqual(getWarehouseList(inventory, rackLayouts), ['左營倉庫', '大寮倉庫', '大寮倉']);
  assert.deepEqual(getWarehouseList([], {}), ['預設倉庫']);
});

test('buildAliasMap does not let swapped rack names intercept each other', () => {
  const rackLayouts = {
    '左營倉庫__1': { deleted: false, aliases: ['3'] },
    '左營倉庫__3': { deleted: false, aliases: ['一般層架區', '1', '13'] },
    '左營倉庫__13': { deleted: true, aliases: ['1'] },
  };
  assert.deepEqual(buildAliasMap(rackLayouts, '左營倉庫'), { '一般層架區': '3', '13': '3' });
});
