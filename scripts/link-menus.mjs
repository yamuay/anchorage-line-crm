// 本番の友だちのリッチメニューを、読み取る／CRM用に一括で切り替える／元に戻す。画面には件数だけを出す
// 使い方（<token> は { "LINE_SOURCE_ACCESS_TOKEN": "…" } の一時ファイル）:
//   1. 読み取り（GETだけ）: node scripts/link-menus.mjs --read <token> --out import-data/menus
//        できるもの: menus.json（人 → CRMのキー。cutover.mjs の --menus に渡す）、original.json（元に戻すときに使う）
//   2. 切り替え: node scripts/link-menus.mjs --apply <token> --users <users-menu.json> --ids <richmenus.sql> [--yes]
//        users-menu.json は、切り替えの直前に CRM の D1 から書き出す（CRM がもう変えた人を、古いメニューに戻さないため）:
//        node scripts/d1-check.mjs --save import-data/users-menu.json "SELECT user_id,rich_menu FROM users WHERE blocked=0 AND rich_menu IS NOT NULL"
//      切り替えのあとの確認（読むだけ）: D1 をもう一度書き出し、--yes の代わりに --check を付ける。今も友だちの人に違いが残っているか、既定のメニューが違えば失敗で終わる
//   3. 元に戻す: node scripts/link-menus.mjs --rollback <token> --original <Webhook を変える直前に読んだ original.json> [--yes]
//   --yes がなければ件数だけを出して止まる
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_MENU } from '../src/config/richmenus.js';
import { bulkGroups, keyById, menuUsers } from './lib/menus.mjs';
import { productionToken } from './lib/token.mjs';

const args = process.argv.slice(2), mode = args[0];
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const die = (m) => { console.error(m); process.exit(1); };
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
if (!['--read', '--apply', '--rollback'].includes(mode) || !args[1]) die('使い方はこのファイルの先頭を見てください');
if (args.includes('--check') && (mode !== '--apply' || args.includes('--yes'))) die('--check は --apply の確認だけに使います。--yes とは一緒に使えません');
const token = await productionToken(args[1]);
async function api(method, path, body) {
  for (let i = 1; ; i++) {
    const r = await fetch(`https://api.line.me/v2/bot/${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if ((r.status === 429 || r.status >= 500) && i < 4) { await new Promise((s) => setTimeout(s, 1000 * 2 ** i)); continue; }
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }
}
const currentMenus = async (ids) => {
  const queue = [...ids], got = {}; let failed = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let id; (id = queue.shift());) {
      const r = await api('GET', `user/${id}/richmenu`);
      if (r.status === 200) got[id] = r.body.richMenuId; else if (r.status === 404) got[id] = null; else failed++;
    }
  }));
  return { got, failed };
};
const tally = (l) => l.reduce((c, k) => { c[k] = (c[k] || 0) + 1; return c; }, {});

const followers = async () => {
  const ids = [];
  for (let start = ''; ;) {
    const r = await api('GET', `followers/ids?limit=1000${start ? `&start=${encodeURIComponent(start)}` : ''}`);
    if (r.status !== 200) die(`友だちのIDを取得できませんでした（${r.status}）`);
    ids.push(...r.body.userIds);
    if (!r.body.next) break;
    start = r.body.next;
  }
  return ids;
};

if (mode === '--read') {
  const out = opt('--out'); if (!out) die('--out を指定してください');
  // 切り戻しの控えを、あとから読んだもので上書きしない
  if (existsSync(join(out, 'original.json'))) die(`${out} には、もう控えがあります。別のフォルダを指定してください`);
  const list = await api('GET', 'richmenu/list'); if (list.status !== 200) die(`メニューの一覧を取得できませんでした（${list.status}）`);
  const def = await api('GET', 'user/all/richmenu');
  if (![200, 404].includes(def.status)) die(`既定のメニューを取得できませんでした（${def.status}）`); // 404 は「既定なし」
  const keys = keyById(list.body.richmenus), got = {};
  // 読んでいる間に友だちになった人と、読めなかった人も読む。最後に一覧を見直して、読めていない人が 0 人になったときだけ控えを作る
  // （読めない人がいる控えで元に戻すと、その人の個別の設定を外してしまう）
  let rest = await followers();
  for (let i = 0; i < 6 && rest.length; i++) {
    Object.assign(got, (await currentMenus(rest)).got);
    rest = (await followers()).filter((u) => !(u in got));
  }
  if (rest.length) die(`メニューを読めない人が ${rest.length} 人いるため、控えを作っていません。もう一度実行してください`);
  const ids = Object.keys(got);
  const menus = {}; for (const [u, id] of Object.entries(got)) if (keys[id]) menus[u] = keys[id];
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'menus.json'), JSON.stringify(menus));
  writeFileSync(join(out, 'original.json'), JSON.stringify({ default: def.status === 200 ? def.body.richMenuId : null, users: got }));
  console.log(JSON.stringify({ 友だち: ids.length, 表示中のメニュー: tally(Object.values(got).map((id) => (id == null ? '個別の設定なし' : keys[id] || 'CRMにないメニュー'))), 既定: def.status === 200 ? keys[def.body.richMenuId] || 'CRMにないメニュー' : 'なし' }, null, 2));
  process.exit(0);
}

let groups, defaultId, missing = {}, unlink = [];
if (mode === '--apply') {
  const idOfKey = Object.fromEntries([...readFileSync(opt('--ids') || die('--ids を指定してください'), 'utf8').matchAll(/VALUES \('(\w+)', '(richmenu-[0-9a-f]+)'\)/g)].map((m) => [m[1], m[2]]));
  const users = menuUsers(json(opt('--users') || die('--users を指定してください'))) || die('--users のファイルが正しくありません。D1 から書き出し直してください');
  ({ missing } = bulkGroups(users, idOfKey));
  defaultId = idOfKey[DEFAULT_MENU];
  if (!defaultId || Object.keys(missing).length) die(`メニューのIDが足りないため中止しました: ${JSON.stringify(missing)}`);
  // もう合っている人は、そのままにする（2 回目に流したとき、変わった人だけを直す）
  const { got } = await currentMenus(Object.keys(users));
  ({ groups } = bulkGroups(Object.fromEntries(Object.entries(users).filter(([u, key]) => got[u] !== idOfKey[key])), idOfKey));
} else {
  const o = json(opt('--original') || die('--original を指定してください'));
  if (!o.users || !('default' in o)) die('--original のファイルが正しくありません');
  ({ groups } = bulkGroups(Object.fromEntries(Object.entries(o.users).filter(([, id]) => id)), new Proxy({}, { get: (_, k) => k })));
  // もともと個別の設定がなかった人と、控えのあとに友だちになって CRM のメニューが付いた人（プロラインが付けたメニューは残す）
  const list = await api('GET', 'richmenu/list'); if (list.status !== 200) die(`メニューの一覧を取得できませんでした（${list.status}）`);
  const crm = new Set(list.body.richmenus.filter((m) => m.name?.startsWith('crm-')).map((m) => m.richMenuId));
  const later = await currentMenus((await followers()).filter((u) => !(u in o.users))); if (later.failed) die('メニューを読めない人がいます。もう一度実行してください');
  unlink = [...Object.keys(o.users).filter((u) => !o.users[u]), ...Object.keys(later.got).filter((u) => crm.has(later.got[u]))];
  defaultId = o.default;
}
const total = groups.reduce((n, g) => n + g[1].length, 0);
console.log(JSON.stringify({ 切り替える人: total, 個別の設定を外す人: unlink.length, リクエスト: groups.length, 既定のメニュー: defaultId ? '変える' : '外す' }));
if (args.includes('--check')) {
  const rest = groups.flatMap((g) => g[1]), friends = rest.length ? new Set(await followers()) : new Set(), left = rest.filter((u) => friends.has(u)).length;
  const def = await api('GET', 'user/all/richmenu'), defOk = def.status === 200 && def.body.richMenuId === defaultId;
  console.log(JSON.stringify({ 違いが残っている人: rest.length, うち今も友だちの人: left, 既定のメニュー: defOk ? '合っている' : '違う' }));
  process.exit(left || !defOk ? 1 : 0);
}
if (!args.includes('--yes')) die('実行するには --yes を付けてください');
let bad = 0;
for (const [richMenuId, userIds] of groups) { const r = await api('POST', 'richmenu/bulk/link', { richMenuId, userIds }); if (r.status !== 202) { bad++; console.error(`一括リンクに失敗 ${r.status}（${userIds.length}人）`); } }
for (let i = 0; i < unlink.length; i += 500) { const r = await api('POST', 'richmenu/bulk/unlink', { userIds: unlink.slice(i, i + 500) }); if (r.status !== 202) { bad++; console.error(`個別設定の解除に失敗 ${r.status}`); } }
if (!defaultId) { const r = await api('DELETE', 'user/all/richmenu'); if (![200, 404].includes(r.status)) { bad++; console.error(`既定のメニューを外せませんでした ${r.status}`); } }
if (defaultId) { const r = await api('POST', `user/all/richmenu/${defaultId}`); if (r.status !== 200) { bad++; console.error(`既定のメニューの変更に失敗 ${r.status}`); } }
// 一括リンクは受付後に順に反映されるため、少し待って全員分を読み直す
await new Promise((s) => setTimeout(s, 15000));
const want = new Map(groups.flatMap(([id, us]) => us.map((u) => [u, id]))), { got, failed } = await currentMenus(want.keys());
const wrong = [...want].filter(([u, id]) => got[u] !== id).map(([u]) => u);
// 外した人と既定のメニューも読み直す
const off = await currentMenus(unlink), still = unlink.filter((u) => off.got[u] !== null);
// ブロックした人には付けられない。友だちの一覧にいない人だけなら、失敗にしない
const friends = wrong.length || still.length ? new Set(await followers()) : new Set(), left = [...wrong, ...still].filter((u) => friends.has(u)).length;
const def = await api('GET', 'user/all/richmenu'), defOk = defaultId ? def.status === 200 && def.body.richMenuId === defaultId : def.status === 404;
console.log(JSON.stringify({ 反映を確認: want.size - wrong.length, 未反映: wrong.length, 外れていない人: still.length, うち今も友だちの人: left, 既定のメニュー: defOk ? '合っている' : '違う', 確認できず: failed + off.failed, 失敗したリクエスト: bad }));
process.exit(bad || left || !defOk ? 1 : 0);
