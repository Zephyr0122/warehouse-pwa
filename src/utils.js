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
