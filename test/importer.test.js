import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1 } from './fakedb.js';
import { DAILY_ROWS, importStatus, runImport } from '../src/importer.js';
import { inbox, thread } from '../src/messages.js';
import { chunks } from '../scripts/lib/proline.mjs';
import { Engine } from '../src/engine.js';
import { handleAdmin } from '../src/admin.js';

const T = Date.UTC(2026, 11, 19, 4, 0), DAY = 86400e3;
async function setup(chunks, n) {
  const files = new Map(), DB = fakeD1();
  for (const [k, rows] of Object.entries(chunks)) {
    files.set(k, JSON.stringify(rows));
    await DB.prepare('INSERT INTO import_chunks (key,n) VALUES (?,?)').bind(k, n ?? rows.length).run();
  }
  const env = { DB, MEDIA: { get: async (k) => (files.has(k) ? { text: async () => files.get(k) } : null) } };
  return { env, DB, files, count: async () => (await DB.prepare('SELECT COUNT(*) AS n FROM messages').first()).n };
}
const row = (id, o = 'in') => ['U1', o, 'text', `it's ${id}\n"改行"`, null, T - 1000 + id, `proline:c:${id}`];

test('取り込み: 1回に1ファイルずつ入れ、終わったら止まる。流し直しても二重にならない', async () => {
  const { env, DB, count } = await setup({ a: [row(1), row(2, 'out')], b: [row(2), row(3)] });
  assert.equal(await runImport(env, T), 'a'); assert.equal(await count(), 2);
  assert.equal(await runImport(env, T), 'b'); assert.equal(await count(), 3);
  assert.equal(await runImport(env, T), null);
  await DB.prepare("UPDATE import_chunks SET status='pending'").run(); await runImport(env, T); assert.equal(await count(), 3);
  const { list } = await thread(DB, 'U1', { limit: 9 });
  assert.deepEqual(list.map((m) => [m.body, m.direction, m.source, m.read]), [["it's 1\n\"改行\"", 'in', 'proline', 1], ["it's 2\n\"改行\"", 'out', 'proline', 1], ["it's 3\n\"改行\"", 'in', 'proline', 1]]);
});

test('取り込み: 1日の上限で止まり、UTCの日付が変わると再開する', async () => {
  const { env, DB } = await setup({ a: [row(1)], b: [row(2)], c: [row(3)] }, DAILY_ROWS / 8);
  assert.equal(await runImport(env, T), 'a'); assert.equal(await runImport(env, T), 'b'); assert.equal(await runImport(env, T), null);
  const s = await importStatus(DB, T); assert.equal(s.done, 2); assert.equal(s.eta, T + DAY);
  assert.equal(await runImport(env, T + DAY), 'c'); assert.equal((await importStatus(DB, T + DAY)).eta, null);
});

test('取り込み: 読めないファイルは5回で飛ばし、次へ進む', async () => {
  const { env, DB, files } = await setup({ a: [row(1)], b: [row(2)] });
  files.delete('a');
  for (let i = 0; i < 5; i++) assert.equal(await runImport(env, T), null);
  assert.equal(await runImport(env, T), 'b'); assert.equal((await importStatus(DB, T)).errors, 1);
});

test('取り込み: 友だち未登録の人は一覧にも配信にも出ず、登録すると履歴が見える', async () => {
  const { env, DB } = await setup({ a: [row(1)] });
  Object.assign(env, { ADMIN_PASSWORD: 'x' }); await runImport(env, T);
  const engine = new Engine(env, {}, () => T);
  const get = async (p) => (await handleAdmin(new Request(`https://crm.example${p}`, { headers: { authorization: `Basic ${btoa('a:x')}` } }), env, engine, {}));
  assert.equal((await inbox(DB, { limit: 9, offset: 0 })).length, 0); assert.equal((await get('/admin/user/U1')).status, 404);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM users').first()).n, 0);
  const top = await (await get('/admin')).text(); assert.match(top, /履歴の取り込み：完了/); assert.match(top, /1 \/ 1件/);
  await engine.upsertUser('U1', { display_name: '本人' });
  assert.equal((await inbox(DB, { limit: 9, offset: 0 })).length, 1); assert.match(await (await get('/admin/user/U1')).text(), /it&#39;s 1|it's 1/);
});

test('シナリオ送信は外部通信の上限の手前で止まり、残りは次の回に送る', async () => {
  const DB = fakeD1(); const line = { calls: 0, push: async () => { line.calls++; }, linkMenu: async () => { line.calls++; } };
  const engine = new Engine({ DB, __sleep: false, PUBLIC_URL: 'https://x' }, line, () => T);
  for (let i = 0; i < 60; i++) { await engine.upsertUser(`U${i}`, {}); await DB.prepare("INSERT INTO enrollments (user_id,scenario,step,next_at,status,created_at) VALUES (?,'44',0,?,'active',?)").bind(`U${i}`, T - 1000, T).run(); }
  engine.db.count = 0; await engine.processDue(); assert.ok(line.calls >= 8 && line.calls <= 45, String(line.calls)); assert.ok(engine.db.count >= 32 && engine.db.count <= 45, String(engine.db.count));
  const sent = async () => (await DB.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM events WHERE kind='sent'").first()).n;
  const first = await sent(); line.calls = 0; engine.db.count = 0; await engine.processDue(); assert.ok((await sent()) > first);
});

test('取り込み: 分割したファイルは、件数を失わず上限に収まり、そのまま取り込める', async () => {
  const ms = Array.from({ length: 1203 }, (_, i) => ({ user_id: 'U1', direction: 'in', kind: 'text', body: 'あ'.repeat(i % 400), media_url: null, at: T + i, ext_id: `proline:c:${T + i}:0` }));
  const cs = [...chunks(ms)];
  assert.equal(cs.reduce((n, c) => n + c.n, 0), 1203); assert.ok(cs.every((c) => c.n <= 500 && Buffer.byteLength(c.json) <= 400_100));
  const { env, count } = await setup(Object.fromEntries(cs.map((c, i) => [`k${i}`, JSON.parse(c.json)])));
  for (const _ of cs) await runImport(env, T);
  assert.equal(await count(), 1203);
});
