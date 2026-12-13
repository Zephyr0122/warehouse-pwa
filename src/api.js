import { API_URL } from './config.js';

export function newTransactionId(cryptoImpl = globalThis.crypto) {
  return cryptoImpl?.randomUUID
    ? cryptoImpl.randomUUID()
    : `tx-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

async function getJson(action, fetchImpl = fetch) {
  const separator = API_URL.includes('?') ? '&' : '?';
  const res = await fetchImpl(`${API_URL}${separator}action=${encodeURIComponent(action)}`);
  return res.json();
}

export function getInventory(fetchImpl) {
  return getJson('getInventory', fetchImpl);
}

export function getLogs(fetchImpl) {
  return getJson('getLogs', fetchImpl);
}

export function getTempScans(fetchImpl) {
  return getJson('getTempScans', fetchImpl);
}

export async function postBatchUpdate({ modifier, customDate, batchData }, fetchImpl = fetch) {
  const formData = new URLSearchParams();
  formData.append('action', 'batchUpdate');
  formData.append('transactionId', newTransactionId());
  formData.append('modifier', modifier || '');
  formData.append('customDate', customDate || '');
  formData.append('batchData', JSON.stringify(batchData));

  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formData.toString(),
  });
  const json = await res.json();
  if (json.status !== 'success') throw new Error(json.message || '後端處理失敗');
  return json;
}

export function getLayouts(fetchImpl) {
  return getJson('getLayouts', fetchImpl);
}

export async function saveLayouts(layouts, fetchImpl = fetch) {
  const formData = new URLSearchParams();
  formData.append('action', 'saveLayouts');
  formData.append('layouts', JSON.stringify(layouts));
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formData.toString(),
  });
  const json = await res.json();
  if (json.status !== 'success') throw new Error(json.message || '布局同步失敗');
  return json;
}

export async function updatePositions(items, fetchImpl = fetch) {
  const formData = new URLSearchParams();
  formData.append('action', 'updatePositions');
  formData.append('items', JSON.stringify(items));
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formData.toString(),
  });
  const json = await res.json();
  if (json.status !== 'success') throw new Error(json.message || '位置更新失敗');
  return json;
}
