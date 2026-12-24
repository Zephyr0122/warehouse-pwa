export function getCurrentDateTime(date = new Date()) {
  const now = new Date(date);
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function parseTags(tagStr) {
  if (!tagStr) return [];
  return String(tagStr).split(/[,，]/).map((t) => t.trim()).filter(Boolean);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// 模糊搜尋：多關鍵字、子序列容錯、低庫存快篩。
export function fuzzyMatchItem(item, slotCode, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return false;
  if (q === 'low_stock' || q === '低庫存') {
    return parseInt(item.數量 || 0, 10) < parseInt(item.警戒值 || 0, 10);
  }

  const target = `${item.品名 || ''} ${item.序號 || ''} ${item.分類 || ''} ${item.倉庫 || ''} ${item.地點 || ''} ${item.位置 || ''} ${item.備註 || ''} ${slotCode || ''}`.toLowerCase();
  const tokens = q.split(/\s+/).filter(Boolean);

  return tokens.every((token) => {
    if (target.includes(token)) return true;
    if (token.length >= 2) {
      let tIdx = 0;
      for (let i = 0; i < target.length && tIdx < token.length; i++) {
        if (target[i] === token[tIdx]) tIdx++;
      }
      if (tIdx === token.length) return true;
    }
    return false;
  });
}

export const fuzzyMatch = fuzzyMatchItem;

// 倉庫清單：以試算表庫存的倉庫為準；只有層架布局、沒有庫存的倉庫，
// 必須至少有一座未刪除的層架才顯示，避免舊布局殘留出刪不掉的空倉庫分頁。
export function getWarehouseList(inventory = [], rackLayouts = {}) {
  const invWhs = inventory.map((i) => i.倉庫 || '預設倉庫');
  const layoutWhs = Object.keys(rackLayouts)
    .filter((key) => !rackLayouts[key]?.deleted)
    .map((key) => key.split('__')[0])
    .filter(Boolean);
  const list = [...new Set([...invWhs, ...layoutWhs])];
  return list.length > 0 ? list : ['預設倉庫'];
}

// 層架別名映射：改名前的舊地點名稱自動歸入新層架。
// 但若別名本身就是另一座現存層架的名稱（例如把 1 號與 3 號互換名字），
// 試算表的地點要以同名層架為準，別名不得攔截，否則物品會跑到對調的那座。
export function buildAliasMap(rackLayouts = {}, warehouse) {
  const activeLocs = new Set();
  Object.keys(rackLayouts).forEach((key) => {
    const [wh, loc] = key.split('__');
    if (wh === warehouse && loc && !rackLayouts[key]?.deleted) activeLocs.add(loc);
  });
  const aliasToTarget = {};
  Object.keys(rackLayouts).forEach((key) => {
    const [wh, loc] = key.split('__');
    const cfg = rackLayouts[key];
    if (wh !== warehouse || !loc || cfg?.deleted || !Array.isArray(cfg.aliases)) return;
    cfg.aliases.forEach((alias) => {
      if (alias && alias !== loc && !activeLocs.has(alias)) aliasToTarget[alias] = loc;
    });
  });
  return aliasToTarget;
}
