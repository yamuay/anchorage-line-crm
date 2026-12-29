// リッチメニューの見分け方と、一括リンクの組み立て（通信しない）
import { RICH_MENUS } from '../../src/config/richmenus.js';
const texts = (m) => m.areas.map((a) => a.action.text || '').join(' ');
// プロラインが作ったメニューのうち、CRMのキーに当たるもの
export const candidates = (list, match) => list.filter((m) => !m.name?.startsWith('crm-') && m.chatBarText === match.chatBarText && (!match.hasText || texts(m).includes(match.hasText)));
// richMenuId → CRMのキー
export function keyById(list) {
  const r = {};
  for (const [key, def] of Object.entries(RICH_MENUS)) for (const m of candidates(list, def.match)) r[m.richMenuId] ??= key;
  return r;
}
// [[richMenuId, [userId…500人まで]], …]
export function bulkGroups(menuOfUser, idOfKey, size = 500) {
  const by = new Map(), missing = {};
  for (const [user, key] of Object.entries(menuOfUser)) {
    const id = idOfKey[key];
    if (!id) { missing[key] = (missing[key] || 0) + 1; continue; }
    if (!by.has(id)) by.set(id, []);
    by.get(id).push(user);
  }
  return { groups: [...by].flatMap(([id, users]) => Array.from({ length: Math.ceil(users.length / size) }, (_, i) => [id, users.slice(i * size, (i + 1) * size)])), missing };
}

// wrangler の --json の結果（[{ results: [{ user_id, rich_menu }] }]）を { 人: メニュー } にする。形が違えば null
export const menuUsers = (d) => (Array.isArray(d?.[0]?.results) && d[0].results.length && d[0].results.every((r) => r.user_id && r.rich_menu) ? Object.fromEntries(d[0].results.map((r) => [r.user_id, r.rich_menu])) : null);
