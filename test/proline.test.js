import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { thread, describe } from '../src/messages.js';
import { convertAll, directionOf, inserts, lineIdOf, matchByName, MAX_SQL, parseJst, sourceUrl, toSql } from '../scripts/lib/proline.mjs';

const uid = (n) => `U${String(n).padStart(32, '0')}`;
const pic = (n) => `https://autolinejp.s3.amazonaws.com/x/image_${uid(n)}.jpg`;
const msg = (id, o = {}) => ({ id, message_type: 'text', content: `本文${id}`, reply_to: 1, created_at: '2025/01/02 03:04:05', ...o });
const data = {
  contacts: [
    { id: 'a', displayName: "O'Neil", displayName_edited: '', is_follow: true, profile_url: pic(1), tags: [{ name: '大橋' }, { name: 'メンバー' }, { name: 'アクティブ' }, { name: 'スタッフ' }] },
    { id: 'b', displayName: 'B', displayName_edited: '編集名', is_follow: false, profile_url: pic(2), tags: [{ name: '大橋' }, { name: '博多' }, { name: 'メンバー' }] },
    { id: 'c', displayName: 'C', is_follow: true, profile_url: 'https://example.com/none.png', tags: [{ name: '荒江' }] },
    { id: 'a2', displayName: 'A再登録', is_follow: true, profile_url: pic(1), tags: [] },
  ],
  rooms: {
    a: [msg('m2', { created_at: '2025/01/02 03:04:06', message_template_id: 't', reply_to: undefined }), msg('m1', { content: "it's\n改行" }),
      msg('m3', { message_type: 'image', content: '', file_url: 'https://autolinejp.s3.amazonaws.com/x/photo.jpg', created_at: '2025/01/03 00:00:00' }),
      msg('m4', { message_type: 'stamp', content: '', stamp_package_id: '1', stamp_id: '52002734', created_at: '2025/01/04 00:00:00' }),
      msg('m5', { message_type: 'template', content: '', message_object: '{"type":"template","altText":"切れ', created_at: '2025/01/05 00:00:00' }),
      msg('bad', { created_at: '' })],
    a2: [msg('m6', { created_at: '2025/02/01 00:00:00' })], c: [msg('m7')],
  },
};

test('プロライン: IDの抽出・日時・向き', () => {
  assert.equal(lineIdOf(pic(1)), uid(1)); assert.equal(lineIdOf('https://x/none.png'), null);
  assert.equal(parseJst('2025/01/02 03:04:05'), Date.UTC(2025, 0, 1, 18, 4, 5)); assert.equal(parseJst(''), null);
  assert.deepEqual([{ reply_to: 1 }, { reply_to: 0, is_server_error: false }, { message_template_id: 'x' }, {}].map(directionOf), ['in', 'out', 'out', 'out']);
  const cdn = (sig) => `https://d2a8kcw5kcby7.cloudfront.net/x/video_1.mp4?Signature=${sig}`;
  assert.equal(sourceUrl(cdn('a')), 'https://autolinejp.s3.amazonaws.com/x/video_1.mp4'); assert.equal(sourceUrl(cdn('a')), sourceUrl(cdn('b')));
});

test('プロライン: 店舗・会員・メニューを決め、決められない人は確認に回す', () => {
  const r = convertAll(data);
  const [a, b] = r.users;
  assert.deepEqual([a.store, a.member, a.rich_menu, a.blocked], ['ohashi', 1, 'store_ohashi', 0]);
  assert.deepEqual([b.display_name, b.store, b.rich_menu, b.blocked], ['編集名', null, null, 1]);
  assert.deepEqual(r.tags.filter((t) => t[0] === uid(2)).map((t) => t[1]), ['メンバー']);
  assert.deepEqual(r.dropped, { スタッフ: 1 });
  assert.equal(r.users.length, 2); assert.equal(r.duplicates.length, 1); assert.equal(r.review.length, 1);
  assert.deepEqual(r.unresolved.map((u) => u.id), ['c']); assert.equal(r.badMessages, 1); assert.equal(r.media.size, 1);
});

test('プロライン: SQLを2回流しても同じ結果で、トークに時系列で出る', async () => {
  const db = fakeD1();
  const sql = [...toSql(convertAll(data, { idMap: { c: uid(3) }, extra: [{ user_id: uid(9), display_name: '導入前' }, { user_id: uid(1), display_name: '重複' }] }), 1)];
  for (let i = 0; i < 2; i++) for (const s of sql) db.raw.exec(s);
  const n = async (t) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n;
  assert.deepEqual([await n('users'), await n('messages'), await n('enrollments')], [4, 7, 0]);
  const { list } = await thread(db, uid(1), { limit: 50 });
  assert.deepEqual(list.map((m) => m.ext_id.split(':')[1]), ['a', 'a', 'a', 'a', 'a', 'a2']);
  assert.equal(list[0].body, "it's\n改行"); assert.match(list[2].media_url, /^\/admin\/chat-media\/p-[0-9a-f]{32}$/);
  assert.equal(describe(list[4]), '[カード・ボタン]');
  assert.ok(list.every((m) => m.read === 1 && m.source === 'proline'));
  assert.equal((await db.prepare('SELECT display_name FROM users WHERE user_id=?').bind(uid(1)).first()).display_name, "O'Neil");
});

test('プロライン: SQLの1文は上限を超えない', () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ user_id: `U${i}`, tag: 'あ'.repeat(1000) }));
  const s = [...inserts('user_tags', ['user_id', 'tag'], rows)];
  assert.ok(s.length > 1 && s.every((x) => Buffer.byteLength(x) <= MAX_SQL + 10));
  assert.equal(s.join('').match(/'U\d+'/g).length, 300);
});

test('プロライン: 名前の照合は、両側で1人ずつのときだけ', () => {
  const u = (id, displayName, is_follow = true) => ({ id, displayName, is_follow });
  const c = (user_id, display_name) => ({ user_id, display_name });
  const r = matchByName([u('1', 'A'), u('2', 'B'), u('3', 'B'), u('4', 'C'), u('5', 'D', false)], [c('UA', 'A'), c('UB', 'B'), c('UC1', 'C'), c('UC2', 'C'), c('UD', 'D'), c('UE', 'E')]);
  assert.deepEqual(r.idMap, { 1: 'UA' });
  assert.deepEqual(r.ambiguous.map((x) => x.name), ['B', 'C']);
  assert.deepEqual(r.extra.map((x) => x.user_id), ['UD', 'UE']);
});

test('プロライン: 取り直してIDが変わり、新着が増えても、履歴の識別キーは変わらない', () => {
  const room = [msg('3', { created_at: '2025/01/02 00:00:09' }), msg('2b'), msg('2a'), msg('1', { created_at: '2025/01/01 00:00:00' })];
  const run = (list) => new Map(convertAll({ contacts: [data.contacts[0]], rooms: { a: list } }).messages.map((m) => [m.body, m.ext_id]));
  const x = run(room), y = run([msg('new', { created_at: '2025/01/09 00:00:00' }), ...room].map((m, i) => ({ ...m, id: 900 + i })));
  assert.equal(new Set(x.values()).size, 4);
  for (const [k, v] of x) assert.equal(y.get(k), v);
});

test('プロライン: リッチ画像とカードの中身を補足から復元し、IDが合わない補足は使わない', () => {
  const m = (id, o) => msg(id, { message_type: 'imagemap', content: undefined, reply_to: undefined, message_object: '[object Object]', ...o });
  const im = (altText) => JSON.stringify({ type: 'imagemap', altText, baseUrl: `https://d2a8kcw5kcby7.cloudfront.net/x/${encodeURIComponent(altText)}.png?Signature=1` });
  const d = { contacts: [data.contacts[0]], rooms: { a: [m('1'), m('2', { message_template_id: 7 }), m('3')] } };
  const r = convertAll(d, { objects: { templates: { 7: im('型') }, rooms: { a: { 0: { id: '1', mo: im('個別') }, 2: { id: '別', mo: im('誤') } } } } });
  assert.deepEqual(r.messages.map((x) => x.media_url?.slice(0, 22) ?? null), ['/admin/chat-media/p-xx', '/admin/chat-media/p-xx', null].map((v, i) => v && r.messages[i].media_url.slice(0, 22)));
  assert.ok(r.messages[0].media_url.startsWith('/admin/chat-media/p-') && r.messages[0].media_url !== r.messages[1].media_url);
  assert.equal(r.media.size, 2); assert.equal(r.objectMismatch, 1); assert.ok(!('src' in r.messages[0]));
  const card = convertAll({ contacts: [data.contacts[0]], rooms: { a: [m('1', { message_type: 'template', message_template_id: 8 })] } }, { objects: { templates: { 8: JSON.stringify({ template: { columns: [{ body: { contents: [{ text: '質問' }] }, footer: { contents: [{ action: { label: 'はい' } }] } }] } }) } } });
  assert.equal(describe(card.messages[0]), '質問\n［はい］');
});
